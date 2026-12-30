import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { actor, audit, categories, db, HttpError, id, initiativeInput, states, transaction, type Actor, type Queryable } from './hub.js';

export const initiativeFields = `id, number::text AS number, title, buyer, area, category, status,
  zycus_code AS "zycusCode", description, version, created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function createInitiative(client: Queryable, input: z.output<typeof initiativeInput>, user: Actor, source?: unknown) {
  const result = await client.query(`INSERT INTO vd_initiatives(title,buyer,area,category,status,zycus_code,description)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${initiativeFields}`,
  [input.title, input.buyer, input.area, input.category, input.status, input.zycusCode, input.description]);
  const initiative = result.rows[0];
  await audit(client, initiative.id, 'initiative_created', user, { initiative, source });
  return initiative;
}

export async function updateInitiative(
  client: Queryable, initiativeId: string, version: number, input: z.output<typeof initiativeInput>, user: Actor, source?: unknown
) {
  const previous = await client.query(`SELECT ${initiativeFields} FROM vd_initiatives WHERE id=$1 FOR UPDATE`, [initiativeId]);
  if (!previous.rowCount) throw new HttpError(404, 'Iniciativa não encontrada.');
  if (previous.rows[0].version !== version) throw new HttpError(409, 'A iniciativa foi atualizada. Recarregue os dados.');
  const result = await client.query(`UPDATE vd_initiatives SET title=$2,buyer=$3,area=$4,category=$5,status=$6,zycus_code=$7,
    description=$8,updated_at=now(),version=version+1 WHERE id=$1 RETURNING ${initiativeFields}`,
  [initiativeId, input.title, input.buyer, input.area, input.category, input.status, input.zycusCode, input.description]);
  await audit(client, initiativeId, 'initiative_updated', user, { before: previous.rows[0], after: result.rows[0], source });
  return result.rows[0];
}

const listFilters = z.object({
  q: z.string().trim().max(120).default(''),
  status: z.enum(states).optional(), category: z.enum(categories).optional(),
  view: z.enum(['all', 'active', 'linked', 'completed']).default('all'),
  sort: z.enum(['newest', 'updated', 'title']).default('newest'),
  page: z.coerce.number().int().min(1).max(100000).default(1)
});

const accents = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const plain = 'aaaaaeeeeiiiiooooouuuucn';
const searchable = (expression: string) =>
  `translate(lower(${expression}),'${accents}${accents.toUpperCase()}','${plain.repeat(2)}')`;
const views = {
  all: 'TRUE',
  active: "status='active'",
  linked: 'zycus_code IS NOT NULL',
  completed: "status IN ('closed','cancelled')"
};
const sorting = {
  newest: 'vd_initiatives.number DESC',
  updated: 'updated_at DESC, vd_initiatives.number DESC',
  title: searchable('title') + ', vd_initiatives.number DESC'
};

export function initiativeRoutes(server: FastifyInstance, pool: Pool | null) {
  server.get('/api/initiatives', async request => {
    const { q, status, category, view, sort, page } = listFilters.parse(request.query);
    const database = db(pool);
    const where = `WHERE ($1 = '' OR strpos(${searchable("concat_ws(' ',title,buyer,area,zycus_code,'VD-'||number)")},$1) > 0)
      AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR category=$3)`;
    const args = [q.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(), status ?? null, category ?? null];
    const [list, counts] = await Promise.all([
      database.query(`SELECT ${initiativeFields} FROM vd_initiatives ${where} AND (${views[view]})
        ORDER BY ${sorting[sort]} LIMIT 20 OFFSET $4`, [...args, (page - 1) * 20]),
      database.query(`SELECT count(*)::int AS "scopeTotal",count(*) FILTER (WHERE ${views[view]})::int AS total,
        count(*) FILTER (WHERE ${views.active})::int AS active,count(*) FILTER (WHERE ${views.linked})::int AS linked,
        count(*) FILTER (WHERE ${views.completed})::int AS completed FROM vd_initiatives ${where}`, args)
    ]);
    return { records: list.rows, ...counts.rows[0], page, pageSize: 20 };
  });

  server.post('/api/initiatives', async (request, reply) => {
    const user = actor(request, 'Buyer');
    const input = initiativeInput.parse(request.body);
    const initiative = await transaction(db(pool), client => createInitiative(client, input, user));
    return reply.code(201).send(initiative);
  });

  server.patch('/api/initiatives/:id', async request => {
    const user = actor(request, 'Buyer');
    const initiativeId = id.parse((request.params as { id: unknown }).id);
    const input = initiativeInput.extend({ version: z.number().int().positive() }).parse(request.body);
    return transaction(db(pool), client => updateInitiative(client, initiativeId, input.version, input, user));
  });

  server.get('/api/initiatives/:id', async request => {
    const initiativeId = id.parse((request.params as { id: unknown }).id);
    const database = db(pool);
    const initiative = await database.query(`SELECT ${initiativeFields} FROM vd_initiatives WHERE id=$1`, [initiativeId]);
    if (!initiative.rowCount) throw new HttpError(404, 'Iniciativa não encontrada.');
    const [history, negotiations, savings, zycus] = await Promise.all([
      database.query(`SELECT id::text, event, actor, data, created_at AS "createdAt"
        FROM vd_audit WHERE initiative_id=$1 ORDER BY id DESC LIMIT 100`, [initiativeId]),
      database.query(`SELECT n.id, n.reference, n.method, n.supplier, n.material,n.contract,n.purchase_order AS "purchaseOrder",
        n.order_item AS "orderItem",n.currency,n.baseline,n.mpat,n.budget,n.negotiated,n.expected_rate AS "expectedRate",
        n.negotiated_rate AS "negotiatedRate",n.payment_days AS "paymentDays",b.filename,n.sheet,n.row_number AS "rowNumber"
        FROM vd_negotiations n JOIN vd_imports b ON b.id=n.batch_id WHERE n.initiative_id=$1 ORDER BY b.created_at DESC,n.row_number`, [initiativeId]),
      database.query(`SELECT s.id,s.period,s.category,s.method,s.nature,s.status,s.brl,s.usd,s.fx,s.evidence,s.inputs,
        s.fx_source AS "fxSource",s.actor,s.reviewer,s.review_note AS "reviewNote",s.supersedes,s.created_at AS "createdAt",
        s.negotiation_id AS "negotiationId",s.spend_batch_id AS "spendBatchId",s.spend_row_number AS "spendRowNumber",
        b.filename AS "spendFile",m.snapshot->>'methodologyRef' AS "methodologyRef",
        COALESCE(links.rows,ARRAY[]::integer[]) AS "spendRowNumbers"
        FROM vd_savings s LEFT JOIN vd_imports b ON b.id=s.spend_batch_id LEFT JOIN vd_saving_memories m ON m.saving_id=s.id
        LEFT JOIN LATERAL (SELECT array_agg(row_number ORDER BY row_number) AS rows FROM vd_saving_spend_links
          WHERE saving_id=s.id) links ON true
        WHERE s.initiative_id=$1 ORDER BY s.period DESC,s.created_at DESC`, [initiativeId]),
      database.query(`SELECT a.id,a.operation,a.channel,a.external_ref AS "externalRef",a.saving_id AS "savingId",
        a.closing_id AS "closingId",a.created_at AS "createdAt",s.period,s.brl,s.usd,c.version AS "closingVersion",
        COALESCE(events.items,'[]') AS events FROM vd_zycus_attempts a
        LEFT JOIN vd_savings s ON s.id=a.saving_id LEFT JOIN vd_closings c ON c.id=a.closing_id
        LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id',e.id,'state',e.state,'stage',e.stage,
          'approval',e.approval,'zycusCode',e.zycus_code,'currency',e.currency,'amount',e.amount::text,
          'note',e.note,'actor',e.actor,'createdAt',e.created_at) ORDER BY e.created_at DESC,e.id) AS items
          FROM vd_zycus_events e WHERE e.attempt_id=a.id) events ON true
        WHERE a.initiative_id=$1 ORDER BY a.created_at DESC`, [initiativeId])
    ]);
    return { ...initiative.rows[0], history: history.rows, negotiations: negotiations.rows, savings: savings.rows, zycus: zycus.rows };
  });
}
