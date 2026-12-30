import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import ExcelJS from 'exceljs';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp } from '../dist/app.js';
import { calculateSaving } from '../dist/closings.js';

test('cálculos decimais de referência e conversão', () => {
  const base = {
    initiativeId: '9e082515-183f-42cd-959f-347fad58b781', period: '2026-10',
    category: 'value_protection', method: 'adjustment', nature: 'actual',
    fx: '5.60', fxSource: 'Teste', evidence: 'Teste'
  };
  assert.deepEqual(calculateSaving({ ...base, calculation: {
    mode: 'adjustment', eligible: '1000000.00', referenceRate: '6', negotiatedRate: '4'
  } }), { brl: '20000.00', usd: '3571.43' });
  assert.deepEqual(calculateSaving({ ...base, method: 'mpat', calculation: {
    mode: 'difference', reference: '0.40', negotiated: '0.30', quantity: '3.5'
  } }), { brl: '0.35', usd: '0.06' });
  assert.throws(() => calculateSaving({ ...base, fx: '0', calculation: {
    mode: 'declared', amount: '10', currency: 'BRL'
  } }), /câmbio deve ser maior/);
});

test('sessão protegida e origem cruzada', async () => {
  const app = buildApp({
    pool: null, storage: tmpdir(), identity: {
      issuer: 'https://issuer.example/', audience: 'test', jwks: new URL('https://issuer.example/keys'), origin: 'https://hub.example'
    }
  });
  try {
    assert.equal((await app.inject('/api/session')).statusCode, 401);
    assert.equal((await app.inject({ method: 'POST', url: '/api/initiatives', headers: { origin: 'https://other.example' }, payload: {} })).statusCode, 403);
  } finally {
    await app.close();
  }
});

test('token corporativo e perfis distintos', async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = await exportJWK(publicKey);
  const keyServer = createServer((_, response) => {
    response.setHeader('Content-Type','application/json');
    response.end(JSON.stringify({ keys: [{ ...jwk, kid: 'test-key', alg: 'ES256' }] }));
  });
  await new Promise(resolve => keyServer.listen(0, '127.0.0.1', resolve));
  const issuer = 'http://127.0.0.1:' + keyServer.address().port;
  const app = buildApp({ pool: null, storage: tmpdir(), identity: {
    issuer, audience:'hub-test', jwks:new URL('/jwks',issuer), origin:'https://hub.example'
  } });
  try {
    const token = await new SignJWT({ roles: ['VD.Reader'] }).setProtectedHeader({ alg:'ES256',kid:'test-key' })
      .setIssuer(issuer).setAudience('hub-test').setSubject('reader-test').setExpirationTime('5m').sign(privateKey);
    const headers = { authorization: 'Bearer ' + token };
    const session = await app.inject({ url:'/api/session',headers });
    assert.equal(session.statusCode,200);
    assert.deepEqual(session.json(),{ id:'reader-test',roles:['Reader'],local:false });
    assert.equal((await app.inject({ method:'POST',url:'/api/initiatives',headers,payload:{} })).statusCode,403);
  } finally {
    await app.close();
    await new Promise(resolve => keyServer.close(resolve));
  }
});

const url = process.env.VD_TEST_DATABASE_URL;
test('fluxo PostgreSQL: cadastro, XLSX, SPEND, fechamento, revisão e retorno do Zycus', { skip: !url }, async () => {
  const schema = 'vd_test_' + randomBytes(8).toString('hex');
  const setup = new pg.Pool({ connectionString: url });
  const storage = await mkdtemp(join(tmpdir(), 'vd-test-'));
  await setup.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema + ',public' });
  let app;
  try {
    const legacy = await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
    const hub = await readFile(new URL('../src/db/hub.sql', import.meta.url), 'utf8');
    await pool.query(legacy);
    await pool.query(hub);
    await pool.query(hub);
    app = buildApp({ pool, storage });
    const call = async (method, route, body, expected = 200) => {
      const response = await app.inject({ method, url: route, payload: body });
      assert.equal(response.statusCode, expected, response.body);
      return response.json();
    };
    const template = async route => {
      const response = await app.inject(route);
      assert.equal(response.statusCode, 200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(new Uint8Array(response.rawPayload).buffer);
      return workbook;
    };
    const encoded = new WeakMap();
    const upload = async (workbook, query, expected = 201) => {
      const boundary = 'vd-test-boundary';
      const bytes = encoded.get(workbook) ?? Buffer.from(await workbook.xlsx.writeBuffer());
      encoded.set(workbook, bytes);
      const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="lote.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        bytes,Buffer.from(`\r\n--${boundary}--\r\n`)]);
      const response = await app.inject({ method: 'POST', url: '/api/imports?' + query,
        headers: { 'content-type': 'multipart/form-data; boundary=' + boundary }, payload });
      assert.equal(response.statusCode, expected, response.body);
      return response.json();
    };

    assert.equal((await call('GET','/health')).status,'ok');
    assert.equal((await call('GET','/api/initiatives')).total,0);
    const commercial = await template('/api/imports/template/commercial');
    commercial.getWorksheet('Iniciativas').addRow(['Q4-A',null,null,'Contrato de manutenção','Comprador de teste','Serviços','ebitda','active','AAPRJ1234']);
    commercial.getWorksheet('Negociações').addRow(['Q4-A','N1','baseline','0003','00045','000001','001','00010','BRL',100,90,110,95]);
    const batch = await upload(commercial, 'kind=commercial');
    assert.equal(batch.status,'ready');
    assert.equal((await call('GET','/api/initiatives')).total,0);
    await call('POST',`/api/imports/${batch.id}/apply`, {});
    await call('POST',`/api/imports/${batch.id}/apply`, {});
    const listed = await call('GET','/api/initiatives?q=MANUTENCAO');
    assert.equal(listed.total,1);
    const initiative = listed.records[0];
    const detailPath = '/api/initiatives/' + initiative.id;
    const detail = await call('GET',detailPath);
    assert.equal(detail.negotiations[0].supplier,'0003');
    await call('PATCH',detailPath,{ ...initiative, version: 1, status: 'closed' });
    await call('PATCH',detailPath,{ ...initiative, version: 1 },409);
    assert.equal((await call('GET','/api/initiatives?status=closed')).total,1);
    assert.equal((await call('GET','/api/initiatives')).total,1);

    const malformed = await template('/api/imports/template/commercial');
    malformed.getWorksheet('Iniciativas').addRow(['A',null,null,'Título','Comprador','Área','categoria-inválida']);
    const bad = await upload(malformed, 'kind=commercial');
    assert.equal(bad.status,'invalid');
    assert.equal(bad.issues[0].row,2);
    await call('POST',`/api/imports/${bad.id}/apply`,{},409);

    const spend = await template('/api/imports/template/spend');
    spend.getWorksheet('SPEND').addRow(['DOC-1','0003','00045','000001','001','00010','BRL',1000]);
    spend.getWorksheet('SPEND').addRow(['DOC-2','0003','00045','000001','002','00020','BRL',300]);
    const spendBatch = await upload(spend,'kind=spend&period=2026-10&source=BI');
    const duplicate = await upload(spend,'kind=spend&period=2026-10&source=BI',200);
    assert.equal(duplicate.id,spendBatch.id);
    await call('POST',`/api/imports/${spendBatch.id}/apply`,{});
    assert.equal((await call('GET',`/api/imports/${spendBatch.id}/spend?q=000001`))[0].amount,'1000.000000');

    const input = { initiativeId: initiative.id, period:'2026-10',category:'ebitda',method:'baseline',nature:'actual',
      fx:'5.00',fxSource:'Fonte de teste',methodologyRef:'Procedimento sintético v1',evidence:'Evidência de teste',
      negotiationId:detail.negotiations[0].id, spend:{batchId:spendBatch.id,rowNumbers:[3,2]},
      calculation:{mode:'difference',reference:'100',negotiated:'95',quantity:'20'} };
    await call('POST','/api/savings',{ ...input,spend:{batchId:spendBatch.id,rowNumbers:[2,2]} },400);
    await call('POST','/api/savings',{ ...input,spend:{batchId:spendBatch.id,rowNumbers:[2,9]} },400);
    const saving = await call('POST','/api/savings',input,201);
    assert.equal(saving.brl,'100.00');
    const memoryPath = `/api/savings/${saving.id}/memory`;
    const recorded = (await call('GET',memoryPath)).memory;
    assert.equal(recorded.methodologyRef,'Procedimento sintético v1');
    assert.equal(recorded.initiative.version,2);
    assert.equal(recorded.negotiation.sha256,batch.sha256);
    assert.deepEqual(recorded.spend.map(row => row.rowNumber),[2,3]);
    assert.deepEqual(recorded.spend.map(row => row.sha256),[spendBatch.sha256,spendBatch.sha256]);
    assert.equal(recorded.exchange.direction,'brl_to_usd');
    assert.equal(recorded.steps[0].value,'5');
    await assert.rejects(pool.query('UPDATE vd_saving_memories SET snapshot=$1 WHERE saving_id=$2',['{}',saving.id]),
      { code: '55000' });
    await assert.rejects(pool.query('DELETE FROM vd_saving_spend_links WHERE saving_id=$1',[saving.id]),
      { code: '55000' });
    await call('POST','/api/closings',{period:'2026-10'},409);
    await call('POST',`/api/savings/${saving.id}/review`,{decision:'approved',note:'Conferido'});
    const overlap = await call('POST','/api/savings',{ ...input,spend:{batchId:spendBatch.id,rowNumber:3} },201);
    await call('POST',`/api/savings/${overlap.id}/review`,{decision:'approved',note:'Revisão sem confirmação'},409);
    await call('POST',`/api/savings/${overlap.id}/review`,{decision:'rejected',note:'SPEND já alocado'});
    const closing = await call('POST','/api/closings',{period:'2026-10'},201);
    assert.equal((await call('POST','/api/closings',{period:'2026-10'})).id,closing.id);
    const report = await template(`/api/closings/${closing.id}/benefits.xlsx`);
    assert.deepEqual(report.getWorksheet('Base').getCell('T2').value,{ formula:'SUM(H2:S2)', result:100 });
    assert.equal(report.getWorksheet('Base').getCell('AG2').result,20);
    assert.equal(report.getWorksheet('Resumo').getCell('B2').result,100);
    assert.equal(report.getWorksheet('Memória de cálculo').getCell('Q2').value,'000001');
    assert.equal(report.getWorksheet('Memória de cálculo').getCell('Z2').value,'Procedimento sintético v1');
    assert.equal(report.getWorksheet('Etapas do cálculo').getCell('D2').value,'5');
    assert.equal(report.getWorksheet('Fontes SPEND').getCell('H3').value,'DOC-2');
    assert.equal(report.getWorksheet('Fontes SPEND').getCell('P3').value,spendBatch.sha256);
    assert.deepEqual((await call('GET',memoryPath)).publications.map(item => item.id),[closing.id]);

    const handoff = await call('GET',`/api/zycus/handoff/${closing.id}`);
    assert.equal(handoff.rows[0].savingId,saving.id);
    const attemptInput = { initiativeId:initiative.id,closingId:closing.id,savingId:saving.id,operation:'update',channel:'connector',externalRef:'request-1' };
    const attempt = await call('POST','/api/zycus/attempts',attemptInput,201);
    assert.equal((await call('POST','/api/zycus/attempts',attemptInput)).id,attempt.id);
    const response = {state:'accepted',stage:'Deliver',approval:'Aguardando',zycusCode:'AAPRJ1234',currency:'USD',amount:'20.00',note:'Retorno de teste',externalRef:'response-1'};
    await call('POST',`/api/zycus/attempts/${attempt.id}/events`,response,201);
    await call('POST',`/api/zycus/attempts/${attempt.id}/events`,response,200);
    assert.equal((await call('GET','/api/zycus/attempts'))[0].reconciliation,'matched');
    assert.equal((await call('GET',detailPath)).zycus[0].events.length,1);
    const rejected = await call('POST','/api/zycus/attempts',{ ...attemptInput,externalRef:'request-2' },201);
    await call('POST',`/api/zycus/attempts/${rejected.id}/events`,{
      ...response,state:'rejected',note:'Linha rejeitada no retorno',externalRef:'response-2'
    },201);
    const attempts = await call('GET','/api/zycus/attempts');
    assert.equal(attempts.find(item => item.id === rejected.id).reconciliation,null);

    const revision = await call('POST','/api/savings',{ ...input,supersedes:saving.id,calculation:{mode:'declared',amount:'125',currency:'BRL'} },201);
    await call('POST',`/api/savings/${revision.id}/review`,{decision:'approved',note:'Correção validada'});
    const next = await call('POST','/api/closings',{period:'2026-10'},201);
    assert.equal(next.version,2);
    const oldResult = (await call('GET',`/api/closings/${closing.id}/results`))[0];
    assert.equal(oldResult.brl,'100.00');
    assert.deepEqual(oldResult.memory,recorded);
    assert.equal((await call('GET',`/api/closings/${next.id}/results`))[0].brl,'125.00');
    assert.equal((await call('GET',`/api/savings/${revision.id}/memory`)).memory.previousResultId,saving.id);
    assert.deepEqual((await call('GET',memoryPath)).memory,recorded);

    const historical = (await pool.query(`INSERT INTO vd_savings(initiative_id,period,category,method,nature,brl,usd,fx,
      fx_source,evidence,inputs,spend_batch_id,spend_row_number,actor)
      VALUES ($1,'2026-10','ebitda','baseline','forecast',10,2,5,'Teste','Fonte histórica','{"mode":"declared"}',$2,2,'tester') RETURNING id`,
    [initiative.id,spendBatch.id])).rows[0];
    await pool.query(hub);
    const legacyMemory = await call('GET',`/api/savings/${historical.id}/memory`);
    assert.equal(legacyMemory.memory,null);
    assert.equal(legacyMemory.spendRowNumber,2);
    assert.equal((await pool.query('SELECT 1 FROM vd_saving_spend_links WHERE saving_id=$1',[historical.id])).rowCount,1);

    const { memory: _, ...historicalRow } = oldResult;
    const historicalClosing = (await pool.query(`INSERT INTO vd_closings(period,version,fingerprint,actor)
      VALUES ('2026-10',3,$1,'tester') RETURNING id`,['a'.repeat(64)])).rows[0];
    await pool.query('INSERT INTO vd_closing_items(closing_id,saving_id,row_data) VALUES ($1,$2,$3)',
      [historicalClosing.id,saving.id,JSON.stringify(historicalRow)]);
    const legacyReport = await template(`/api/closings/${historicalClosing.id}/benefits.xlsx`);
    assert.deepEqual(legacyReport.worksheets.map(tab => tab.name),['Resumo','Base','Memória de cálculo','Publicação']);

    const second = await call('POST','/api/initiatives',{
      title: 'Auditoria piloto', buyer: 'Comprador de teste', area: 'Serviços', category: 'cash', status: 'active'
    },201);
    const sorted = await call('GET','/api/initiatives?sort=title');
    assert.deepEqual(sorted.records.map(item => item.id),[second.id,initiative.id]);
    for (const view of ['linked','completed']) {
      const slice = await call('GET',`/api/initiatives?view=${view}&sort=updated`);
      assert.deepEqual(slice.records.map(item => item.id),[initiative.id]);
      assert.equal(slice.total,1);
      assert.equal(slice.scopeTotal,2);
      assert.equal(slice.active,1);
    }
    const active = await call('GET','/api/initiatives?view=active');
    assert.deepEqual(active.records.map(item => item.id),[second.id]);
  } finally {
    if (app) await app.close();
    else await pool.end();
    await setup.query(`DROP SCHEMA ${schema} CASCADE`);
    await setup.end();
    await rm(storage, { recursive: true, force: true });
  }
});
