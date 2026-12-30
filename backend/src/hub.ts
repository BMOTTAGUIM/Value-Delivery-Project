import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

export const categories = ['ebitda', 'cash', 'value_protection'] as const;
export const methods = ['baseline', 'mpat', 'budget', 'adjustment', 'payment_term', 'other'] as const;
export const states = ['active', 'on_hold', 'closed', 'cancelled'] as const;
export const roles = ['Buyer', 'BI', 'Finance', 'Zycus', 'Admin', 'Reader'] as const;
export type Role = typeof roles[number];
export type Actor = { id: string; roles: readonly string[]; local: boolean };
export type Queryable = Pick<Pool, 'query'>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const id = z.uuid();
export const period = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Informe a competência no formato AAAA-MM.');
export const amount = z.string().trim().regex(/^-?\d{1,12}(\.\d{1,6})?$/, 'Informe um valor decimal válido.');
export const fx = z.string().trim().regex(/^\d{1,8}(\.\d{1,8})?$/);
export const zycusCode = z.string().trim().toUpperCase().regex(/^AAPRJ\d{1,32}$/, 'Informe um código AAPRJ válido.');
export const text = (max: number) => z.string().trim().min(1).max(max);
export const nullableText = (max: number) => z.string().trim().max(max).nullable().optional().transform(value => value || null);
export const fingerprint = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export const initiativeInput = z.object({
  title: text(250), buyer: text(180), area: text(160),
  category: z.enum(categories), status: z.enum(states).default('active'),
  zycusCode: zycusCode.nullable().optional().transform(value => value ?? null),
  description: nullableText(4000)
});

export function actor(request: FastifyRequest, ...allowed: Role[]): Actor {
  const user = request.hubActor;
  if (!user || (allowed.length && !user.roles.includes('Admin') && !allowed.some(role => user.roles.includes(role)))) {
    throw new HttpError(403, 'Seu perfil não permite esta operação.');
  }
  return user;
}

export function db(pool: Pool | null): Pool {
  if (!pool) throw new HttpError(503, 'Banco de dados indisponível. Configure a conexão e aplique as migrações.');
  return pool;
}

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function audit(client: Queryable, initiativeId: string, event: string, user: Actor, data: unknown) {
  return client.query('INSERT INTO vd_audit(initiative_id, event, actor, data) VALUES ($1,$2,$3,$4)',
    [initiativeId, event, user.id, JSON.stringify(data)]);
}

declare module 'fastify' {
  interface FastifyRequest {
    hubActor?: Actor;
  }
}
