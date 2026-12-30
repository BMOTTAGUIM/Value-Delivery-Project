import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { actor, amount, db, fingerprint, HttpError, id, initiativeInput, methods, nullableText, period, text, transaction } from './hub.js';
import { audit } from './hub.js';
import { createInitiative, updateInitiative } from './initiatives.js';
import { readWorkbook, sendWorkbook, sheet } from './workbooks.js';

const names = {
  initiatives: ['Referência', 'ID Hub', 'Versão Hub', 'Título', 'Comprador', 'Área', 'Categoria', 'Situação', 'Código Zycus', 'Descrição'],
  negotiations: ['Referência', 'Item de negociação', 'Método', 'Fornecedor', 'Material', 'Contrato', 'PO', 'Item PO', 'Moeda',
    'Baseline', 'MPAT', 'Orçamento', 'Valor negociado', 'Reajuste previsto %', 'Reajuste contratado %', 'Dias adicionais'],
  spend: ['Documento', 'Fornecedor', 'Material', 'Contrato', 'PO', 'Item PO', 'Moeda', 'Valor']
} as const;
const normalize = (label: string) => label.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const currency = z.string().toUpperCase().regex(/^[A-Z]{3}$/);
const optionalAmount = z.preprocess(v => v === '' ? null : v, amount.nullable());
const importInitiative = initiativeInput.extend({
  ref: text(120), id: id.nullable(), revision: z.number().int().positive().nullable()
}).refine(row => Boolean(row.id) === Boolean(row.revision), { message: 'ID Hub e Versão Hub devem ser preenchidos juntos.' });
const negotiation = z.object({
  ref: text(120), item: text(120), method: z.enum(methods), supplier: nullableText(120), material: nullableText(120),
  contract: nullableText(120), po: nullableText(120), orderItem: nullableText(120), currency,
  baseline: optionalAmount, mpat: optionalAmount, budget: optionalAmount, negotiated: optionalAmount,
  expectedRate: optionalAmount, negotiatedRate: optionalAmount, paymentDays: z.number().int().min(0).max(10000).nullable()
});
const spend = z.object({
  document: text(180), supplier: nullableText(120), material: nullableText(120), contract: nullableText(120),
  po: nullableText(120), orderItem: nullableText(120), currency, amount
}).refine(row => Boolean(row.contract || row.po), { message: 'Informe o contrato ou o PO.' });

type ImportRow = { sheet: string; row_number: number; data: unknown };
type Issue = { sheet: string; row: number; message: string };

function value(cell: ExcelJS.Cell) {
  const data = cell.value;
  if (data == null) return '';
  if (typeof data === 'string') return data.trim();
  if (typeof data === 'number' && Number.isFinite(data)) {
    return Number.isInteger(data) && /^0+$/.test(cell.numFmt ?? '') ? String(data).padStart(cell.numFmt.length, '0') : String(data);
  }
  if (typeof data === 'object' && 'richText' in data) return data.richText.map(part => part.text).join('').trim();
  throw new Error('Use texto ou números, sem fórmulas, links ou datas nas células deste layout.');
}

function decimal(value: string) {
  return value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value;
}

function workbookRows<T>(
  ws: ExcelJS.Worksheet | undefined, name: string, headings: readonly string[], max: number,
  parse: (values: string[]) => T, issues: Issue[]
): ImportRow[] {
  if (!ws) {
    issues.push({ sheet: name, row: 1, message: 'A aba exigida não foi encontrada.' });
    return [];
  }
  if (ws.rowCount > max + 1 || ws.columnCount > 40) {
    issues.push({ sheet: name, row: 1, message: `Limite de ${max} linhas e 40 colunas excedido.` });
    return [];
  }
  const differences = headings.filter((heading, index) => normalize(ws.getCell(1, index + 1).text) !== normalize(heading));
  if (differences.length) {
    issues.push({ sheet: name, row: 1, message: 'Cabeçalhos fora do layout: ' + differences.join(', ') });
    return [];
  }
  const rows: ImportRow[] = [];
  ws.eachRow((row, number) => {
    if (number === 1) return;
    try {
      const values = headings.map((_, index) => value(row.getCell(index + 1)));
      if (values.some(Boolean)) rows.push({ sheet: name, row_number: number, data: parse(values) });
    } catch (error) {
      if (issues.length < 200) issues.push({ sheet: name, row: number, message: error instanceof z.ZodError
        ? error.issues.map(i => `${i.path.join('.') || 'linha'}: ${i.message}`).join(' · ')
        : (error as Error).message });
    }
  });
  return rows;
}

async function parseImport(bytes: Buffer, kind: 'commercial' | 'spend') {
  const book = await readWorkbook(bytes);
  const issues: Issue[] = [];
  if (kind === 'spend') {
    const rows = workbookRows(book.getWorksheet('SPEND'), 'SPEND', names.spend, 70_000,
      ([document, supplier, material, contract, po, orderItem, moeda, raw]) =>
        spend.parse({ document, supplier, material, contract, po, orderItem, currency: moeda, amount: decimal(raw) }), issues);
    if (!rows.length && !issues.length) issues.push({ sheet: 'SPEND', row: 1, message: 'A planilha está vazia.' });
    return { rows, issues };
  }
  const initiatives = workbookRows(book.getWorksheet('Iniciativas'), 'Iniciativas', names.initiatives, 5000,
    ([ref, hubId, revision, title, buyer, area, category, status, code, description]) =>
      importInitiative.parse({ ref, id: hubId || null, revision: revision ? Number(revision) : null,
        title, buyer, area, category: normalize(category).replace(/\s+/g, '_'), status: status || undefined, zycusCode: code || null, description }), issues);
  const items = workbookRows(book.getWorksheet('Negociações'), 'Negociações', names.negotiations, 10_000,
    ([ref, item, method, supplier, material, contract, po, orderItem, moeda, baseline, mpat, budget, negotiated, expectedRate, negotiatedRate, days]) =>
      negotiation.parse({ ref, item, method, supplier, material, contract, po, orderItem, currency: moeda,
        baseline: decimal(baseline), mpat: decimal(mpat), budget: decimal(budget), negotiated: decimal(negotiated),
        expectedRate: decimal(expectedRate), negotiatedRate: decimal(negotiatedRate), paymentDays: days ? Number(days) : null }), issues);
  const references = new Set<string>();
  const hubIds = new Set<string>();
  for (const row of initiatives) {
    const data = row.data as z.output<typeof importInitiative>;
    if (references.has(data.ref) || (data.id && hubIds.has(data.id))) {
      issues.push({ sheet: row.sheet, row: row.row_number, message: 'Referência ou ID Hub repetido no arquivo.' });
    }
    references.add(data.ref);
    if (data.id) hubIds.add(data.id);
  }
  const itemKeys = new Set<string>();
  for (const row of items) {
    const data = row.data as z.output<typeof negotiation>;
    const key = JSON.stringify([data.ref, data.item]);
    if (!references.has(data.ref) || itemKeys.has(key)) issues.push({
      sheet: row.sheet, row: row.row_number, message: 'Referência sem iniciativa correspondente ou item repetido.'
    });
    itemKeys.add(key);
  }
  if (!initiatives.length && !issues.length) issues.push({ sheet: 'Iniciativas', row: 1, message: 'Inclua pelo menos uma iniciativa.' });
  return { rows: [...initiatives, ...items], issues: issues.slice(0, 200) };
}

function objectPath(storage: string, digest: string) {
  return join(storage, digest.slice(0, 2), digest + '.xlsx');
}

async function storeWorkbook(storage: string, digest: string, bytes: Buffer) {
  const location = objectPath(storage, digest);
  await mkdir(dirname(location), { recursive: true });
  const temporary = location + '.' + randomUUID();
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporary, location);
  } finally {
    await rm(temporary, { force: true });
  }
}

const batchFields = `id,kind,period,filename,sha256,layout_version AS "layoutVersion",status,row_count AS "rowCount",
  issues,actor,source,created_at AS "createdAt",applied_at AS "appliedAt"`;

export function importRoutes(server: FastifyInstance, pool: Pool | null, storage: string) {
  server.get('/api/imports', async () => (await db(pool).query(`SELECT ${batchFields} FROM vd_imports ORDER BY created_at DESC LIMIT 100`)).rows);
  server.get('/api/imports/:id/original', async (request, reply) => {
    const batchId = id.parse((request.params as { id: unknown }).id);
    const result = (await db(pool).query('SELECT sha256 FROM vd_imports WHERE id=$1', [batchId])).rows[0];
    if (!result) throw new HttpError(404, 'Lote não encontrado.');
    const original = objectPath(storage, result.sha256);
    if (!(await stat(original).catch(() => null))?.isFile()) throw new HttpError(404, 'O original não está disponível no armazenamento.');
    return reply
      .header('Content-Disposition', `attachment; filename="origem-${batchId}.xlsx"`)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(createReadStream(original));
  });
  server.get('/api/imports/template/:kind', async (request, reply) => {
    const kind = z.enum(['commercial', 'spend']).parse((request.params as { kind: unknown }).kind);
    const book = new ExcelJS.Workbook();
    if (kind === 'spend') sheet(book, 'SPEND', names.spend);
    else {
      sheet(book, 'Iniciativas', names.initiatives, [20, 40, 14, 42, 27, 24, 20, 16, 20, 44]);
      sheet(book, 'Negociações', names.negotiations);
    }
    const guide = sheet(book, 'Instruções', ['Campo', 'Orientação'], [28, 104]);
    guide.addRows(kind === 'commercial' ? [
      ['Referência', 'Repita esta referência nas duas abas. Use um item diferente para cada negociação da iniciativa.'],
      ['Atualização', 'Informe ID Hub e Versão Hub apenas para atualizar uma iniciativa existente.'],
      ['Categoria', 'ebitda, cash ou value_protection.'],
      ['Situação', 'active, on_hold, closed ou cancelled. Vazio equivale a active.'],
      ['Método', 'baseline, mpat, budget, adjustment, payment_term ou other.'],
      ['Números', 'Use valores decimais e percentuais em pontos percentuais. Exemplo de reajuste: 6 para 6%.']
    ] : [['SPEND', 'Informe a competência e a origem na importação. Use uma linha por documento ou item da extração.'],
      ['Identificadores', 'Use texto para preservar zeros iniciais em contrato, pedido, item, fornecedor e material.']]);
    return sendWorkbook(reply, `template-${kind}.xlsx`, book);
  });

  server.post('/api/imports', async (request, reply) => {
    const params = z.object({ kind: z.enum(['commercial', 'spend']), period: period.optional(), source: text(500).optional() }).parse(request.query);
    const user = actor(request, params.kind === 'spend' ? 'BI' : 'Buyer');
    const database = db(pool);
    if (params.kind === 'spend' && (!params.period || !params.source)) throw new HttpError(400, 'Informe a competência e a origem do SPEND.');
    const file = await request.file();
    if (!file || !file.filename.toLowerCase().endsWith('.xlsx')) throw new HttpError(400, 'Selecione um arquivo XLSX.');
    const bytes = await file.toBuffer();
    const digest = fingerprint(bytes);
    const scope = params.kind === 'spend' ? params.period! : '';
    const existing = await database.query(`SELECT ${batchFields} FROM vd_imports WHERE kind=$1 AND period=$2 AND sha256=$3`,
      [params.kind, scope, digest]);
    if (existing.rowCount) return { ...existing.rows[0], repeated: true };
    const parsed = await parseImport(bytes, params.kind);
    await storeWorkbook(storage, digest, bytes);
    const batch = await transaction(database, async client => {
      const inserted = await client.query(`INSERT INTO vd_imports(kind,period,filename,sha256,layout_version,status,row_count,issues,actor,source)
        VALUES ($1,$2,$3,$4,'hub-v1',$5,$6,$7,$8,$9) ON CONFLICT (kind,period,sha256) DO NOTHING RETURNING ${batchFields}`,
      [params.kind, scope, file.filename.split(/[\\/]/).at(-1)?.slice(0, 255), digest, parsed.issues.length ? 'invalid' : 'ready',
        parsed.rows.length, JSON.stringify(parsed.issues), user.id, params.source ?? null]);
      const created = inserted.rows[0];
      if (!created) {
        const other = await client.query(`SELECT ${batchFields} FROM vd_imports WHERE kind=$1 AND period=$2 AND sha256=$3`,
          [params.kind, scope, digest]);
        return { ...other.rows[0], repeated: true };
      }
      for (let index = 0; index < parsed.rows.length; index += 1000) {
        await client.query(`INSERT INTO vd_import_rows(batch_id,sheet,row_number,data) SELECT $1,r.sheet,r.row_number,r.data
          FROM jsonb_to_recordset($2::jsonb) r(sheet text,row_number integer,data jsonb)`,
        [created.id, JSON.stringify(parsed.rows.slice(index, index + 1000))]);
      }
      return created;
    });
    return reply.code(batch.repeated ? 200 : 201).send(batch);
  });

  server.post('/api/imports/:id/apply', async request => {
    const batchId = id.parse((request.params as { id: unknown }).id);
    return transaction(db(pool), async client => {
      const locked = await client.query(`SELECT ${batchFields} FROM vd_imports WHERE id=$1 FOR UPDATE`, [batchId]);
      const batch = locked.rows[0];
      if (!batch) throw new HttpError(404, 'Lote não encontrado.');
      const user = actor(request, batch.kind === 'spend' ? 'BI' : 'Buyer');
      if (batch.status === 'applied') return batch;
      if (batch.status !== 'ready') throw new HttpError(409, 'Corrija as pendências antes de aplicar a importação.');
      if (batch.kind === 'spend') {
        await client.query(`INSERT INTO vd_spend_lines(batch_id,sheet,row_number,document,supplier,material,contract,purchase_order,order_item,currency,amount)
          SELECT batch_id,sheet,row_number,data->>'document',data->>'supplier',data->>'material',data->>'contract',data->>'po',
          data->>'orderItem',data->>'currency',(data->>'amount')::numeric FROM vd_import_rows WHERE batch_id=$1`, [batchId]);
      } else {
        const rows = await client.query('SELECT sheet,row_number,data FROM vd_import_rows WHERE batch_id=$1 ORDER BY sheet,row_number', [batchId]);
        const initiatives = new Map<string, string>();
        for (const row of rows.rows.filter(row => row.sheet === 'Iniciativas')) {
          const input = importInitiative.parse(row.data);
          const source = { batchId, sheet: row.sheet, row: row.row_number };
          const initiative = input.id && input.revision
            ? await updateInitiative(client, input.id, input.revision, input, user, source)
            : await createInitiative(client, input, user, source);
          initiatives.set(input.ref, initiative.id);
          await client.query('UPDATE vd_import_rows SET initiative_id=$4 WHERE batch_id=$1 AND sheet=$2 AND row_number=$3',
            [batchId, row.sheet, row.row_number, initiative.id]);
        }
        for (const row of rows.rows.filter(row => row.sheet === 'Negociações')) {
          const item = negotiation.parse(row.data);
          const initiativeId = initiatives.get(item.ref)!;
          await client.query(`INSERT INTO vd_negotiations(initiative_id,batch_id,sheet,row_number,reference,method,supplier,
            material,contract,purchase_order,order_item,currency,baseline,mpat,budget,negotiated,expected_rate,negotiated_rate,payment_days)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`, [
            initiativeId,batchId,row.sheet,row.row_number,item.item,item.method,item.supplier,item.material,item.contract,item.po,
            item.orderItem,item.currency,item.baseline,item.mpat,item.budget,item.negotiated,item.expectedRate,item.negotiatedRate,item.paymentDays
          ]);
          await client.query('UPDATE vd_import_rows SET initiative_id=$4 WHERE batch_id=$1 AND sheet=$2 AND row_number=$3',
            [batchId, row.sheet, row.row_number, initiativeId]);
          await audit(client, initiativeId, 'negotiation_imported', user, { batchId, row: row.row_number, reference: item.item });
        }
      }
      const updated = await client.query(`UPDATE vd_imports SET status='applied',applied_at=now() WHERE id=$1 RETURNING ${batchFields}`, [batchId]);
      return updated.rows[0];
    });
  });

  server.get('/api/imports/:id/spend', async request => {
    const batchId = id.parse((request.params as { id: unknown }).id);
    const query = z.object({ q: z.string().trim().max(120).default('') }).parse(request.query);
    return (await db(pool).query(`SELECT row_number AS "rowNumber",document,supplier,material,contract,purchase_order AS "purchaseOrder",
      order_item AS "orderItem",currency,amount FROM vd_spend_lines WHERE batch_id=$1 AND
      ($2='' OR strpos(lower(concat_ws(' ',document,supplier,material,contract,purchase_order,order_item)),lower($2))>0)
      ORDER BY row_number LIMIT 50`, [batchId, query.q])).rows;
  });
}
