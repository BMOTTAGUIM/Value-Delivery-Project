import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import ExcelJS from 'exceljs';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { actor, amount, audit, db, HttpError, id, text, transaction, zycusCode } from './hub.js';
import { sendWorkbook, sheet } from './workbooks.js';

const attemptInput = z.object({
  initiativeId: id, operation: z.enum(['create','update']), channel: z.enum(['manual','file','connector']),
  closingId: id.optional(), savingId: id.optional(), externalRef: text(180).optional()
}).refine(input => Boolean(input.closingId) === Boolean(input.savingId), 'Informe o fechamento e o resultado juntos.')
  .refine(input => input.operation === 'create' || Boolean(input.savingId), 'Uma atualização exige um resultado publicado.')
  .refine(input => input.channel !== 'connector' || Boolean(input.externalRef), 'Informe a chave de correlação do conector.');

const eventInput = z.object({
  state: z.enum(['submitted','accepted','rejected','verified']), stage: text(100).optional(), approval: text(100).optional(),
  zycusCode: zycusCode.optional(), currency: z.enum(['BRL','USD']).optional(), amount: amount.optional(), note: text(2000),
  externalRef: text(180).optional()
}).refine(event => Boolean(event.currency) === Boolean(event.amount !== undefined), 'Informe a moeda junto ao valor.');

export function zycusRoutes(server: FastifyInstance, pool: Pool | null) {
  server.get('/api/zycus/attempts', async () => (await db(pool).query(`
    SELECT a.id,a.initiative_id AS "initiativeId",a.operation,a.channel,a.external_ref AS "externalRef",
      a.created_at AS "createdAt",i.title,i.zycus_code AS "zycusCode",i.number::text AS "initiativeNumber",
      s.period,c.version AS "closingVersion",e.state,e.stage,e.approval,e.note,e.currency,e.amount,
      CASE WHEN e.state NOT IN ('accepted','verified') OR e.amount IS NULL OR s.id IS NULL THEN NULL
        WHEN e.amount=CASE e.currency WHEN 'BRL' THEN s.brl ELSE s.usd END THEN 'matched' ELSE 'different' END AS reconciliation
    FROM vd_zycus_attempts a JOIN vd_initiatives i ON i.id=a.initiative_id
    LEFT JOIN vd_savings s ON s.id=a.saving_id LEFT JOIN vd_closings c ON c.id=a.closing_id
    LEFT JOIN LATERAL (SELECT * FROM vd_zycus_events WHERE attempt_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) e ON true
    ORDER BY a.created_at DESC LIMIT 150`)).rows);

  server.post('/api/zycus/attempts', async (request, reply) => {
    const user = actor(request, 'Zycus');
    const params = attemptInput.parse(request.body);
    const record = await transaction(db(pool), async client => {
      const existing = params.externalRef ? (await client.query('SELECT * FROM vd_zycus_attempts WHERE channel=$1 AND external_ref=$2',
        [params.channel,params.externalRef])).rows[0] : null;
      if (existing) {
        if (existing.initiative_id !== params.initiativeId || existing.operation !== params.operation ||
          existing.saving_id !== (params.savingId ?? null) || existing.closing_id !== (params.closingId ?? null)) {
          throw new HttpError(409, 'A chave de correlação já foi usada em outra tentativa.');
        }
        return { id: existing.id, repeated: true };
      }
      const initiative = (await client.query('SELECT id,zycus_code FROM vd_initiatives WHERE id=$1', [params.initiativeId])).rows[0];
      if (!initiative) throw new HttpError(404, 'Iniciativa não encontrada.');
      if (params.operation === 'update' && !initiative.zycus_code) throw new HttpError(400, 'Vincule o código Zycus antes de registrar uma atualização.');
      if (params.savingId && !(await client.query(`SELECT 1 FROM vd_closing_items ci JOIN vd_savings s ON s.id=ci.saving_id
        WHERE ci.closing_id=$1 AND ci.saving_id=$2 AND s.initiative_id=$3`,
      [params.closingId,params.savingId,params.initiativeId])).rowCount) {
        throw new HttpError(400, 'O resultado publicado não pertence à iniciativa e ao fechamento selecionados.');
      }
      const inserted = await client.query(`INSERT INTO vd_zycus_attempts(initiative_id,closing_id,saving_id,operation,channel,external_ref,actor)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (channel,external_ref) DO NOTHING RETURNING id`,
      [params.initiativeId,params.closingId ?? null,params.savingId ?? null,params.operation,params.channel,params.externalRef ?? null,user.id]);
      if (!inserted.rowCount) {
        const concurrent = (await client.query('SELECT * FROM vd_zycus_attempts WHERE channel=$1 AND external_ref=$2',
          [params.channel,params.externalRef])).rows[0];
        if (concurrent?.initiative_id !== params.initiativeId || concurrent.operation !== params.operation ||
          concurrent.saving_id !== (params.savingId ?? null) || concurrent.closing_id !== (params.closingId ?? null)) {
          throw new HttpError(409, 'A chave de correlação já foi usada em outra tentativa.');
        }
        return { id: concurrent.id, repeated: true };
      }
      await audit(client, params.initiativeId, 'zycus_attempt_created', user, { id: inserted.rows[0].id, ...params });
      return { id: inserted.rows[0].id };
    });
    return reply.code(record.repeated ? 200 : 201).send(record);
  });

  server.post('/api/zycus/attempts/:id/events', async (request, reply) => {
    const user = actor(request, 'Zycus');
    const attemptId = id.parse((request.params as { id: unknown }).id);
    const event = eventInput.parse(request.body);
    const value = event.amount === undefined ? null : new Decimal(event.amount).toFixed(2);
    if (value !== null && !new Decimal(value).eq(event.amount!)) throw new HttpError(400, 'O valor do retorno deve ter precisão de centavos.');
    const recorded = await transaction(db(pool), async client => {
      const attempt = (await client.query('SELECT * FROM vd_zycus_attempts WHERE id=$1 FOR UPDATE', [attemptId])).rows[0];
      if (!attempt) throw new HttpError(404, 'Tentativa não encontrada.');
      if (attempt.channel === 'connector' && !event.externalRef) throw new HttpError(400, 'Informe a chave de correlação do evento.');
      if (event.externalRef) {
        const duplicate = (await client.query('SELECT * FROM vd_zycus_events WHERE attempt_id=$1 AND external_ref=$2',
          [attemptId,event.externalRef])).rows[0];
        if (duplicate) {
          if (duplicate.state !== event.state || duplicate.stage !== (event.stage ?? null) ||
            duplicate.approval !== (event.approval ?? null) || duplicate.zycus_code !== (event.zycusCode ?? null) ||
            duplicate.currency !== (event.currency ?? null) || duplicate.amount !== value || duplicate.note !== event.note) {
            throw new HttpError(409, 'A chave de correlação já foi usada com outro conteúdo.');
          }
          return { id: duplicate.id, repeated: true };
        }
      }
      const latest = (await client.query('SELECT state FROM vd_zycus_events WHERE attempt_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',
        [attemptId])).rows[0]?.state;
      if (latest === 'rejected' || (event.state === 'submitted' && latest) ||
        (event.state === 'rejected' && latest && latest !== 'submitted') ||
        (event.state === 'accepted' && latest === 'verified')) {
        throw new HttpError(409, 'Registre uma nova tentativa para revisar este envio.');
      }
      const linked = (await client.query('SELECT zycus_code FROM vd_initiatives WHERE id=$1 FOR UPDATE', [attempt.initiative_id])).rows[0];
      if (event.zycusCode && linked.zycus_code && event.zycusCode !== linked.zycus_code) {
        throw new HttpError(409, 'O código recebido diverge do código vinculado à iniciativa.');
      }
      if (['accepted','verified'].includes(event.state) && attempt.operation === 'create' && !event.zycusCode && !linked.zycus_code) {
        throw new HttpError(400, 'Confirme o código Zycus recebido para esta criação.');
      }
      if (event.zycusCode && !linked.zycus_code && ['accepted','verified'].includes(event.state)) {
        await client.query('UPDATE vd_initiatives SET zycus_code=$2,version=version+1,updated_at=now() WHERE id=$1',
          [attempt.initiative_id,event.zycusCode]);
      }
      const result = await client.query(`INSERT INTO vd_zycus_events(attempt_id,external_ref,state,stage,approval,zycus_code,currency,amount,note,actor)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [attemptId,event.externalRef ?? null,event.state,event.stage ?? null,
        event.approval ?? null,event.zycusCode ?? null,event.currency ?? null,value,event.note,user.id]);
      await audit(client, attempt.initiative_id, 'zycus_event_recorded', user, { attemptId, id: result.rows[0].id, ...event });
      return { id: result.rows[0].id };
    });
    return reply.code(recorded.repeated ? 200 : 201).send(recorded);
  });

  async function handoff(closingId: string) {
    const database = db(pool);
    const closing = (await database.query('SELECT id,period,version FROM vd_closings WHERE id=$1', [closingId])).rows[0];
    if (!closing) throw new HttpError(404, 'Fechamento não encontrado.');
    const data = await database.query(`SELECT i.row_data->>'initiativeId' AS "initiativeId",
      i.row_data->>'initiativeNumber' AS "initiativeNumber",i.saving_id AS "savingId",i.row_data->>'title' AS title,
      p.zycus_code AS "zycusCode",i.row_data->>'period' AS period,i.row_data->>'category' AS category,
      i.row_data->>'nature' AS nature,i.row_data->>'brl' AS brl,i.row_data->>'usd' AS usd
      FROM vd_closing_items i JOIN vd_initiatives p ON p.id=(i.row_data->>'initiativeId')::uuid
      WHERE i.closing_id=$1 AND i.row_data->>'period'=$2 ORDER BY i.row_data->>'title',i.saving_id`, [closingId,closing.period]);
    return { layout: 'vdh-zycus-handoff-v1', closing, rows: data.rows };
  }

  server.get('/api/zycus/handoff/:id', request => {
    actor(request, 'Zycus', 'Finance');
    return handoff(id.parse((request.params as { id: unknown }).id));
  });
  server.get('/api/zycus/handoff/:id/workbook', async (request, reply) => {
    actor(request, 'Zycus', 'Finance');
    const data = await handoff(id.parse((request.params as { id: unknown }).id));
    const workbook = new ExcelJS.Workbook();
    const tab = sheet(workbook, 'Preparação Zycus', ['ID Hub','Código Zycus','Iniciativa','Competência','Categoria','Natureza',
      'BRL','USD','ID Resultado','ID Fechamento'], [16,18,55,15,20,16,19,19,38,38]);
    for (const row of data.rows) tab.addRow(['VD-' + row.initiativeNumber,row.zycusCode,row.title,row.period,row.category,row.nature,
      Number(row.brl),Number(row.usd),row.savingId,data.closing.id]);
    tab.getColumn(7).numFmt = '#,##0.00';
    tab.getColumn(8).numFmt = '#,##0.00';
    sheet(workbook, 'Instruções', ['Finalidade','Orientação'], [28,100]).addRows([
      ['Layout', data.layout], ['Uso', 'Arquivo interno de preparação. Use o template do Zycus autorizado para executar a carga.'],
      ['Conferência', 'Valide a operação, a fase, os códigos e a seleção entre realizado e projeção antes de enviar.']
    ]);
    return sendWorkbook(reply, `preparacao-zycus-${data.closing.period}-v${data.closing.version}.xlsx`, workbook);
  });
}
