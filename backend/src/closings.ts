import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import ExcelJS from 'exceljs';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { actor, audit, categories, db, fingerprint, HttpError, id, period, text, transaction } from './hub.js';
import { evaluateSaving, getSavingSources, savingInput, type CalculationMemory } from './calculation-memory.js';
import { sendWorkbook, sheet } from './workbooks.js';

export { calculateSaving } from './calculation-memory.js';

export function closingRoutes(server: FastifyInstance, pool: Pool | null) {
  server.post('/api/savings', async (request, reply) => {
    const user = actor(request, 'Buyer', 'Finance');
    const input = savingInput.parse(request.body);
    const { result: calculated, trace } = evaluateSaving(input);
    const saving = await transaction(db(pool), async client => {
      const sources = await getSavingSources(client, input);
      const firstSpend = sources.spend[0];
      if (input.supersedes && !(await client.query(`SELECT 1 FROM vd_savings WHERE id=$1 AND initiative_id=$2 AND period=$3
        AND category=$4 AND nature=$5 AND status='approved'`,
      [input.supersedes,input.initiativeId,input.period,input.category,input.nature])).rowCount) {
        throw new HttpError(400, 'A revisão exige um resultado aprovado da mesma iniciativa, categoria, competência e natureza.');
      }
      const result = await client.query(`INSERT INTO vd_savings(initiative_id,period,category,method,nature,brl,usd,fx,fx_source,
        evidence,inputs,negotiation_id,spend_batch_id,spend_row_number,supersedes,actor)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id,status,brl,usd`,
      [input.initiativeId,input.period,input.category,input.method,input.nature,calculated.brl,calculated.usd,input.fx,input.fxSource,
        input.evidence,JSON.stringify({ ...input.calculation, engine: trace.engine, rounding: trace.rounding }),
        input.negotiationId ?? null,firstSpend?.batchId ?? null,firstSpend?.rowNumber ?? null,input.supersedes ?? null,user.id]);
      const saved = result.rows[0];
      const memory: CalculationMemory = { version: 1, previousResultId: input.supersedes ?? null, ...trace, ...sources };
      await client.query('INSERT INTO vd_saving_memories(saving_id,snapshot) VALUES ($1,$2)', [saved.id,JSON.stringify(memory)]);
      if (firstSpend) {
        await client.query(`INSERT INTO vd_saving_spend_links(saving_id,batch_id,row_number)
          SELECT $1::uuid,$2::uuid,selected.line FROM unnest($3::integer[]) AS selected(line)`,
        [saved.id,firstSpend.batchId,sources.spend.map(row => row.rowNumber)]);
      }
      await audit(client, input.initiativeId, 'saving_created', user, { id: saved.id, period: input.period, ...calculated });
      return saved;
    });
    return reply.code(201).send(saving);
  });

  server.post('/api/savings/:id/review', async request => {
    const user = actor(request, 'Finance');
    const savingId = id.parse((request.params as { id: unknown }).id);
    const review = z.object({ decision: z.enum(['approved','rejected']), note: text(2000), overlapConfirmed: z.boolean().default(false) }).parse(request.body);
    return transaction(db(pool), async client => {
      const result = await client.query('SELECT * FROM vd_savings WHERE id=$1 FOR UPDATE', [savingId]);
      const saving = result.rows[0];
      if (!saving) throw new HttpError(404, 'Resultado não encontrado.');
      if (saving.status !== 'draft') throw new HttpError(409, 'Este resultado já foi revisado.');
      if (!user.local && saving.actor === user.id) throw new HttpError(403, 'A revisão deve ser feita por outra pessoa.');
      if (review.decision === 'approved' && saving.spend_batch_id) {
        await client.query(`SELECT 1 FROM vd_spend_lines sp JOIN vd_saving_spend_links own
          ON (own.batch_id,own.row_number)=(sp.batch_id,sp.row_number) WHERE own.saving_id=$1
          ORDER BY sp.batch_id,sp.row_number FOR UPDATE OF sp`, [savingId]);
        const overlap = await client.query(`SELECT 1 FROM vd_saving_spend_links own
          JOIN vd_saving_spend_links other ON (other.batch_id,other.row_number)=(own.batch_id,own.row_number)
          JOIN vd_savings s ON s.id=other.saving_id WHERE own.saving_id=$1 AND s.status='approved' AND s.category=$2
          AND s.nature=$3 AND s.id IS DISTINCT FROM $4
          AND NOT EXISTS (SELECT 1 FROM vd_savings revision WHERE revision.supersedes=s.id AND revision.status='approved') LIMIT 1`,
        [savingId,saving.category,saving.nature,saving.supersedes]);
        if (overlap.rowCount && !review.overlapConfirmed) {
          throw new HttpError(409, 'Este SPEND já sustenta outro resultado aprovado. Revise a alocação e confirme a sobreposição com justificativa.');
        }
      }
      await client.query('UPDATE vd_savings SET status=$2,reviewer=$3,review_note=$4,reviewed_at=now() WHERE id=$1',
        [savingId,review.decision,user.id,review.note]);
      await audit(client, saving.initiative_id, 'saving_reviewed', user, { id: savingId, ...review });
      return { status: review.decision };
    });
  });

  server.get('/api/savings/:id/memory', async request => {
    const savingId = id.parse((request.params as { id: unknown }).id);
    const database = db(pool);
    const result = await database.query(`SELECT s.id,s.initiative_id AS "initiativeId",s.period,s.category,s.method,s.nature,s.status,
      s.brl,s.usd,s.fx,s.fx_source AS "fxSource",s.evidence,s.inputs,s.supersedes,s.actor,s.reviewer,
      s.review_note AS "reviewNote",s.reviewed_at AS "reviewedAt",s.created_at AS "createdAt",m.snapshot AS memory,
      s.negotiation_id AS "negotiationId",s.spend_batch_id AS "spendBatchId",s.spend_row_number AS "spendRowNumber",
      b.filename AS "spendFile" FROM vd_savings s LEFT JOIN vd_saving_memories m ON m.saving_id=s.id
      LEFT JOIN vd_imports b ON b.id=s.spend_batch_id WHERE s.id=$1`, [savingId]);
    if (!result.rowCount) throw new HttpError(404, 'Resultado não encontrado.');
    const publications = await database.query(`SELECT c.id,c.period,c.version FROM vd_closing_items i
      JOIN vd_closings c ON c.id=i.closing_id WHERE i.saving_id=$1 ORDER BY c.period DESC,c.version DESC`, [savingId]);
    return { ...result.rows[0], publications: publications.rows };
  });

  server.get('/api/closings', async () => (await db(pool).query(`SELECT c.id,c.period,c.version,c.actor,c.created_at AS "createdAt",
    count(i.saving_id)::int AS "rowCount" FROM vd_closings c LEFT JOIN vd_closing_items i ON i.closing_id=c.id
    GROUP BY c.id ORDER BY c.period DESC,c.version DESC LIMIT 100`)).rows);

  server.post('/api/closings', async (request, reply) => {
    const user = actor(request, 'Finance');
    const params = z.object({ period }).parse(request.body);
    const closing = await transaction(db(pool), async client => {
      await client.query('SELECT pg_advisory_xact_lock(547300, $1)', [Number(params.period.replace('-', ''))]);
      const result = await client.query(`SELECT s.id,s.period,s.category,s.method,s.nature,s.brl,s.usd,s.fx,s.fx_source AS "fxSource",
        s.evidence,s.inputs,s.review_note AS "reviewNote",s.reviewer,s.reviewed_at AS "reviewedAt",
        i.id AS "initiativeId",i.number::text AS "initiativeNumber",i.title,i.buyer,i.area,i.zycus_code AS "zycusCode",
        s.negotiation_id AS "negotiationId",s.spend_batch_id AS "spendBatchId",s.spend_row_number AS "spendRowNumber",
        b.filename AS "spendFile",sp.document AS "spendDocument",COALESCE(sp.contract,n.contract) AS contract,
        COALESCE(sp.purchase_order,n.purchase_order) AS "purchaseOrder",COALESCE(sp.order_item,n.order_item) AS "orderItem",
        sp.amount AS "spendAmount",sp.currency AS "spendCurrency",m.snapshot AS memory
        FROM vd_savings s JOIN vd_initiatives i ON i.id=s.initiative_id
        LEFT JOIN vd_saving_memories m ON m.saving_id=s.id
        LEFT JOIN vd_negotiations n ON n.id=s.negotiation_id
        LEFT JOIN vd_spend_lines sp ON sp.batch_id=s.spend_batch_id AND sp.row_number=s.spend_row_number
        LEFT JOIN vd_imports b ON b.id=s.spend_batch_id
        WHERE s.period BETWEEN $1 AND $2 AND s.status='approved'
        AND NOT EXISTS (SELECT 1 FROM vd_savings revision WHERE revision.supersedes=s.id AND revision.status='approved')
        ORDER BY i.number,s.period,s.category,s.nature,s.id`, [params.period.slice(0,4) + '-01',params.period]);
      if (!result.rowCount) throw new HttpError(409, 'Não há resultados aprovados até essa competência.');
      const rows = result.rows.map(({ memory, ...previousFields }) => memory ? { ...previousFields, memory } : previousFields);
      const digest = fingerprint(JSON.stringify(rows));
      const previous = await client.query('SELECT id,period,version FROM vd_closings WHERE period=$1 AND fingerprint=$2', [params.period,digest]);
      if (previous.rowCount) return { ...previous.rows[0], repeated: true };
      const created = (await client.query(`INSERT INTO vd_closings(period,version,fingerprint,actor)
        SELECT $1,COALESCE(max(version),0)+1,$2,$3 FROM vd_closings WHERE period=$1 RETURNING id,period,version`,
      [params.period,digest,user.id])).rows[0];
      for (let offset = 0; offset < rows.length; offset += 1000) {
        await client.query(`INSERT INTO vd_closing_items(closing_id,saving_id,row_data)
          SELECT $1,(row_data->>'id')::uuid,row_data FROM jsonb_array_elements($2::jsonb) row_data`,
        [created.id,JSON.stringify(rows.slice(offset, offset + 1000))]);
      }
      for (const initiativeId of new Set<string>(result.rows.map(row => row.initiativeId))) {
        await audit(client, initiativeId, 'closing_published', user, created);
      }
      return created;
    });
    return reply.code(closing.repeated ? 200 : 201).send(closing);
  });

  server.get('/api/closings/:id/results', async request => {
    const closingId = id.parse((request.params as { id: unknown }).id);
    const options = z.object({ initiative: id.optional() }).parse(request.query);
    const result = await db(pool).query(`SELECT row_data FROM vd_closing_items WHERE closing_id=$1
      AND ($2::text IS NULL OR row_data->>'initiativeId'=$2) ORDER BY row_data->>'period',saving_id LIMIT 1000`, [closingId,options.initiative ?? null]);
    return result.rows.map(row => row.row_data);
  });

  server.get('/api/closings/:id/benefits.xlsx', async (request, reply) => {
    const closingId = id.parse((request.params as { id: unknown }).id);
    const database = db(pool);
    const closing = (await database.query('SELECT period,version,created_at FROM vd_closings WHERE id=$1', [closingId])).rows[0];
    if (!closing) throw new HttpError(404, 'Fechamento não encontrado.');
    const result = await database.query(`SELECT row_data FROM vd_closing_items WHERE closing_id=$1
      ORDER BY (row_data->>'initiativeNumber')::bigint,row_data->>'period',saving_id`, [closingId]);
    const book = buildBenefits(closing, result.rows.map(row => row.row_data));
    return sendWorkbook(reply, `benefits-${closing.period}-v${closing.version}.xlsx`, book);
  });
}

const monthLabels = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const categoryLabels = { ebitda: 'EBITDA', cash: 'Cash', value_protection: 'Value Protection' };
type Frozen = { id: string; initiativeId: string; initiativeNumber: string; title: string; buyer: string; area: string; zycusCode: string | null;
  category: keyof typeof categoryLabels; nature: 'actual' | 'forecast'; period: string; brl: string; usd: string; method: string; fx: string;
  fxSource: string; evidence: string; inputs: unknown; reviewer: string; reviewNote: string; negotiationId: string | null; spendBatchId: string | null;
  spendRowNumber: number | null; spendFile: string | null; spendDocument: string | null; contract: string | null;
  purchaseOrder: string | null; orderItem: string | null; spendAmount: string | null; spendCurrency: string | null; memory?: CalculationMemory };

function buildBenefits(closing: { period: string; version: number; created_at: Date }, rows: Frozen[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.created = closing.created_at;
  workbook.modified = closing.created_at;
  workbook.calcProperties.fullCalcOnLoad = true;
  const summary = sheet(workbook, 'Resumo', ['Categoria','Realizado BRL','Realizado USD','Projeção BRL','Projeção USD'], [26,20,20,20,20]);
  const base = sheet(workbook, 'Base', ['ID Hub','Zycus','Iniciativa','Comprador','Área','Categoria','Natureza',
    ...monthLabels.map(m => m + ' BRL'), 'Acumulado BRL', ...monthLabels.map(m => m + ' USD'), 'Acumulado USD'],
  [16,18,48,24,24,19,17]);
  const hasMemory = rows.some(row => row.memory);
  const trace = sheet(workbook, 'Memória de cálculo', ['Resultado', 'ID Hub','Zycus','Competência','Categoria','Natureza','Método','BRL','USD','BRL por USD',
    'Fonte do câmbio','Negociação','Lote SPEND','Linha SPEND','Arquivo SPEND','Documento SPEND','Contrato','PO','Item','Valor SPEND','Moeda SPEND',
    'Evidência','Premissas','Revisor','Nota da revisão', ...(hasMemory ?
      ['Referência da metodologia','Motor','Expressão','Arredondamento','Versão da iniciativa','Resultado anterior',
        'Arquivo negociação','Aba negociação','Linha negociação','SHA-256 negociação'] : [])],
  [38,16,18,16]);
  const steps = hasMemory ? sheet(workbook,'Etapas do cálculo',
    ['Resultado','Competência','Etapa','Valor decimal','Unidade'],[38,16,50,44,14]) : undefined;
  const spendTrace = hasMemory ? sheet(workbook,'Fontes SPEND',['Resultado','Competência','Lote','Origem','Arquivo','Aba','Linha','Documento',
    'Fornecedor','Material','Contrato','PO','Item','Valor de origem','Moeda','SHA-256'],[38,16,38,25,32]) : undefined;
  const reference = sheet(workbook, 'Publicação', ['Campo','Valor'], [30,52]);
  reference.addRows([['Competência de corte',closing.period],['Versão',closing.version],['Publicação',closing.created_at]]);

  const groups = new Map<string, { row: Frozen; brl: Decimal[]; usd: Decimal[] }>();
  for (const row of rows) {
    const key = JSON.stringify([row.initiativeId,row.category,row.nature]);
    const group = groups.get(key) ?? { row, brl: monthLabels.map(() => new Decimal(0)), usd: monthLabels.map(() => new Decimal(0)) };
    const month = Number(row.period.slice(-2)) - 1;
    group.brl[month] = group.brl[month].plus(row.brl);
    group.usd[month] = group.usd[month].plus(row.usd);
    groups.set(key, group);
    trace.addRow([row.id,'VD-' + row.initiativeNumber,row.zycusCode,row.period,categoryLabels[row.category],
      row.nature === 'actual' ? 'Realizado' : 'Projeção',row.method,Number(row.brl),Number(row.usd),Number(row.fx),
      row.fxSource,row.negotiationId,row.spendBatchId,row.spendRowNumber,row.spendFile,row.spendDocument,row.contract,
      row.purchaseOrder,row.orderItem,row.spendAmount === null ? null : Number(row.spendAmount),row.spendCurrency,
      row.evidence,JSON.stringify(row.inputs),row.reviewer,row.reviewNote,...(hasMemory ? [
        row.memory?.methodologyRef,row.memory?.engine,row.memory?.formula,row.memory?.rounding,row.memory?.initiative.version,
        row.memory?.previousResultId,row.memory?.negotiation?.filename,row.memory?.negotiation?.sheet,row.memory?.negotiation?.rowNumber,
        row.memory?.negotiation?.sha256] : [])]);
    row.memory?.steps.forEach(step => steps?.addRow([row.id,row.period,step.label,step.value,step.unit]));
    if (row.memory) {
      for (const sp of row.memory.spend) spendTrace?.addRow([row.id,row.period,sp.batchId,sp.source,sp.filename,sp.sheet,sp.rowNumber,
        sp.document,sp.supplier,sp.material,sp.contract,sp.purchaseOrder,sp.orderItem,sp.amount,sp.currency,sp.sha256]);
    } else if (row.spendBatchId) {
      spendTrace?.addRow([row.id,row.period,row.spendBatchId,null,row.spendFile,null,row.spendRowNumber,row.spendDocument,null,null,
        row.contract,row.purchaseOrder,row.orderItem,row.spendAmount,row.spendCurrency]);
    }
  }
  const totals = new Map<string, Decimal>();
  for (const { row, brl, usd } of groups.values()) {
    const excelRow = base.rowCount + 1;
    const sumBRL = Decimal.sum(...brl);
    const sumUSD = Decimal.sum(...usd);
    const key = row.category + ':' + row.nature;
    totals.set(key + ':brl', (totals.get(key + ':brl') ?? new Decimal(0)).plus(sumBRL));
    totals.set(key + ':usd', (totals.get(key + ':usd') ?? new Decimal(0)).plus(sumUSD));
    base.addRow(['VD-' + row.initiativeNumber,row.zycusCode,row.title,row.buyer,row.area,categoryLabels[row.category],
      row.nature === 'actual' ? 'Realizado' : 'Projeção',...brl.map(v => v.toNumber()),
      { formula: `SUM(H${excelRow}:S${excelRow})`, result: sumBRL.toNumber() },...usd.map(v => v.toNumber()),
      { formula: `SUM(U${excelRow}:AF${excelRow})`, result: sumUSD.toNumber() }]);
  }
  const end = Math.max(2, base.rowCount);
  for (const category of categories) {
    const index = summary.rowCount + 1;
    const cell = (nature: 'actual' | 'forecast', currency: 'brl' | 'usd') => {
      const group = nature === 'actual' ? 'Realizado' : 'Projeção';
      const column = currency === 'brl' ? 'T' : 'AG';
      return { formula: `SUMIFS(Base!${column}2:${column}${end},Base!F2:F${end},A${index},Base!G2:G${end},"${group}")`,
        result: (totals.get(category + ':' + nature + ':' + currency) ?? new Decimal(0)).toNumber() };
    };
    summary.addRow([categoryLabels[category],cell('actual','brl'),cell('actual','usd'),cell('forecast','brl'),cell('forecast','usd')]);
  }
  summary.addRow(['Total', ...['B','C','D','E'].map((column, idx) => ({
    formula: `SUM(${column}2:${column}4)`,
    result: Decimal.sum(...categories.map(category => totals.get(category + ':' + (idx < 2 ? 'actual' : 'forecast') + ':' + (idx % 2 ? 'usd' : 'brl')) ?? 0)).toNumber()
  }))]).font = { bold: true };
  for (let col = 2; col <= 5; col++) summary.getColumn(col).numFmt = '#,##0.00;[Red](#,##0.00)';
  for (let col = 8; col <= 33; col++) base.getColumn(col).numFmt = '#,##0.00;[Red](#,##0.00)';
  for (const col of [8,9,20]) trace.getColumn(col).numFmt = '#,##0.00';
  base.autoFilter = { from: 'A1', to: `AG${end}` };
  trace.autoFilter = { from: 'A1', to: `${hasMemory ? 'AI' : 'Y'}${Math.max(2, trace.rowCount)}` };
  if (steps) steps.autoFilter = { from: 'A1', to: `E${Math.max(2, steps.rowCount)}` };
  if (spendTrace) spendTrace.autoFilter = { from: 'A1', to: `P${Math.max(2, spendTrace.rowCount)}` };
  return workbook;
}
