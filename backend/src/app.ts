import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createReadStream, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import { actor, HttpError, roles } from './hub.js';
import { initiativeRoutes } from './initiatives.js';
import { importRoutes } from './imports.js';
import { closingRoutes } from './closings.js';
import { zycusRoutes } from './zycus.js';

type AppOptions = {
  pool: Pool | null;
  storage: string;
  staticRoot?: string;
  logger?: boolean;
  identity?: { issuer: string; audience: string; jwks: URL; origin: string };
};

export function buildApp(options: AppOptions) {
  const { pool, identity } = options;
  const server = Fastify({ logger: options.logger ?? false, bodyLimit: 2_000_000 });
  const keys = identity ? createRemoteJWKSet(identity.jwks) : null;
  server.register(multipart, { limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 0, parts: 1 } });
  server.addHook('onRequest', async (_, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
  });
  server.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ message: error.message });
    if (error instanceof ZodError) {
      return reply.code(400).send({ message: 'Confira os dados informados.', issues: error.issues.map(issue => ({
        field: issue.path.join('.'), message: issue.message
      })) });
    }
    const code = (error as { code?: string }).code;
    if (code === '23505') return reply.code(409).send({ message: 'Já existe um registro com essa referência.' });
    if (code === '23503') return reply.code(400).send({ message: 'Uma das referências informadas não foi encontrada.' });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ message: status === 413 ? 'O arquivo excede o limite de 16 MB.' : 'Solicitação inválida.' });
    }
    request.log.error({ code, errorType: (error as Error).name }, 'Falha na operação');
    return reply.code(500).send({ message: 'Não foi possível concluir a operação.' });
  });

  server.register((api, _, done) => {
    api.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        (request.headers['sec-fetch-site'] === 'cross-site' ||
          (identity && request.headers.origin && request.headers.origin !== identity.origin))) {
        throw new HttpError(403, 'Origem da solicitação não autorizada.');
      }
      if (!identity || !keys) {
        request.hubActor = { id: 'desenvolvimento-local', roles: ['Admin'], local: true };
        return;
      }
      const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) throw new HttpError(401, 'Sessão corporativa necessária.');
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: identity.issuer, audience: identity.audience, requiredClaims: ['exp', 'sub']
        });
        if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 180) {
          throw new HttpError(401, 'Identidade corporativa inválida.');
        }
        const allowed = Array.isArray(payload.roles) ? roles.filter(role => (payload.roles as unknown[]).includes('VD.' + role)) : [];
        if (!allowed.length) throw new HttpError(403, 'Conta sem perfil no Value Delivery Hub.');
        request.hubActor = { id: payload.sub, roles: allowed, local: false };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(401, 'Sessão corporativa inválida ou expirada.');
      }
    });
    api.get('/api/session', async request => actor(request));
    initiativeRoutes(api, pool);
    importRoutes(api, pool, options.storage);
    closingRoutes(api, pool);
    zycusRoutes(api, pool);
    done();
  });

  server.get('/health', async (_, reply) => {
    if (!pool) return reply.code(503).send({ status: 'unavailable', database: 'not-configured' });
    try {
      const check = await pool.query("SELECT to_regclass('vd_initiatives') IS NOT NULL AS ready");
      if (check.rows[0].ready) return { status: 'ok', database: 'ready' };
    } catch (error) {
      server.log.warn({ code: (error as { code?: string }).code }, 'Banco indisponível');
    }
    return reply.code(503).send({ status: 'unavailable', database: 'not-ready' });
  });
  if (options.staticRoot && existsSync(options.staticRoot)) {
    const root = options.staticRoot;
    server.get('/', async (_, reply) => reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache')
      .header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
      .send(createReadStream(join(root, 'index.html'))));
    const assets = realpathSync(join(root, 'assets'));
    const assetTypes: Record<string, string> = {
      js: 'text/javascript; charset=utf-8',
      css: 'text/css; charset=utf-8',
      svg: 'image/svg+xml'
    };
    for (const entry of readdirSync(assets, { withFileTypes: true })) {
      const match = /^[a-zA-Z0-9_-]+\.(js|css|svg)$/.exec(entry.name);
      if (!match) continue;
      const file = join(assets, entry.name);
      if (!entry.isFile()) {
        // OneDrive placeholders can appear as links while still resolving to themselves.
        if (!entry.isSymbolicLink() || !statSync(file, { throwIfNoEntry: false })?.isFile() || realpathSync(file) !== file) continue;
      }
      server.get('/assets/' + entry.name, async (_, reply) => reply
        .type(assetTypes[match[1]])
        .header('Cache-Control', 'public, max-age=31536000, immutable').send(createReadStream(file)));
    }
  }
  server.addHook('onClose', async () => { await pool?.end(); });
  return server;
}
