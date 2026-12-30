import { useState, type FormEvent } from 'react';
import {
  categoryLabels, channelLabels, currentPeriod, dateLabel, decimal, eventLabels, initiativeCode, methodLabels, money,
  periodLabel, send, useData, type Closing, type ImportBatch, type Initiative, type Saving, type ZycusAttempt
} from './hub';
import { Blank, ErrorMessage, Field, fields, Header, Modal, Options, Status, useAction } from './ui';
import { InitiativeForm } from './pages';
import { CalculationMemory } from './CalculationMemory';

type Negotiation = { id: string; reference: string; method: string; supplier?: string; contract?: string; purchaseOrder?: string;
  orderItem?: string; material?: string; filename: string; rowNumber: number; currency: string; negotiated?: string };
type Detail = Initiative & {
  history: { id: string; event: string; actor: string; createdAt: string; data: Record<string, unknown> }[];
  negotiations: Negotiation[]; savings: Saving[]; zycus: ZycusAttempt[];
};
type SpendRow = { rowNumber: number; document: string; supplier?: string; contract?: string; purchaseOrder?: string; amount: string; currency: string };
type ModalProps = { close: () => void; complete: () => void };
const natureLabels: Record<string,string> = { actual: 'Realizado', forecast: 'Projeção' };

function SavingForm({ initiative, previous, close, complete }: ModalProps & { initiative: Detail; previous?: Saving }) {
  const [method, setMethod] = useState(previous?.method ?? 'baseline');
  const [mode,setMode] = useState('declared');
  const [batch,setBatch] = useState(previous?.spendBatchId ?? '');
  const [selectedRows,setSelectedRows] = useState(previous?.spendRowNumbers ?? []);
  const [spendError,setSpendError] = useState('');
  const [query,setQuery] = useState('');
  const [search,setSearch] = useState('');
  const [period,setPeriod] = useState(previous?.period ?? currentPeriod());
  const batches = useData<ImportBatch[]>('/imports');
  const spend = useData<SpendRow[]>(batch ? `/imports/${batch}/spend?q=${encodeURIComponent(search)}` : null);
  const action = useAction();
  const difference = ['baseline','mpat','budget'].includes(method);
  const modes: Record<string,string> = { declared: 'Valor declarado' };
  if (difference) modes.difference = 'Diferença × quantidade elegível';
  if (method === 'adjustment') modes.adjustment = 'Base elegível × diferença de reajuste';

  function chooseBatch(value: string) {
    setBatch(value);
    setSelectedRows([]);
    setQuery('');
    setSearch('');
    setSpendError('');
  }

  function toggleRow(row: number) {
    setSelectedRows(rows => rows.includes(row) ? rows.filter(number => number !== row) : [...rows,row].sort((a,b) => a-b));
    setSpendError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    if (batch && !selectedRows.length) {
      setSpendError('Selecione pelo menos uma linha deste lote ou desvincule o lote.');
      return;
    }
    const calculation = mode === 'difference' ? {
      mode, reference: decimal(read('reference')), negotiated: decimal(read('negotiated')), quantity: decimal(read('quantity'))
    } : mode === 'adjustment' ? {
      mode, eligible: decimal(read('eligible')), referenceRate: decimal(read('referenceRate')), negotiatedRate: decimal(read('negotiatedRate'))
    } : { mode, amount: decimal(read('amount')), currency: read('currency') };
    const success = await action.run(() => send('/savings', {
      initiativeId: initiative.id, period, category: previous?.category ?? read('category'), nature: previous?.nature ?? read('nature'),
      method, fx: decimal(read('fx')), fxSource: read('fxSource'),
      methodologyRef: read('methodologyRef'), evidence: read('evidence'), calculation,
      negotiationId: read('negotiation') || undefined, spend: batch ? { batchId: batch, rowNumbers: selectedRows } : undefined,
      supersedes: previous?.id
    }));
    if (success) complete();
  }
  return <Modal title={previous ? 'Revisar resultado publicado' : 'Registrar resultado'} onClose={close}>
    <form className="dialog-form" onSubmit={submit}>
      <p className="muted">O resultado fica em revisão até ser validado. Use a metodologia e a evidência aplicáveis à competência.</p>
      <div className="fields">
        <Field label="Competência"><input type="month" required value={period} disabled={!!previous} onChange={e => { setPeriod(e.target.value); chooseBatch(''); }} /></Field>
        <Field label="Categoria"><select name="category" disabled={!!previous} defaultValue={previous?.category ?? initiative.category}><Options options={categoryLabels} /></select></Field>
        <Field label="Natureza"><select name="nature" disabled={!!previous} defaultValue={previous?.nature ?? 'actual'}><Options options={natureLabels} /></select></Field>
        <Field label="Método"><select aria-label="Método" value={method} onChange={e => { setMethod(e.target.value); setMode('declared'); }}><Options options={methodLabels} /></select></Field>
        <Field label="Forma de cálculo" wide><select aria-label="Forma de cálculo" value={mode} onChange={e => setMode(e.target.value)}><Options options={modes} /></select></Field>
        {mode === 'declared' && <><Field label="Valor"><input name="amount" inputMode="decimal" required placeholder="0,00" /></Field>
          <Field label="Moeda"><select name="currency"><option>BRL</option><option>USD</option></select></Field></>}
        {mode === 'difference' && <><Field label="Referência em BRL"><input name="reference" inputMode="decimal" required /></Field>
          <Field label="Condição negociada em BRL"><input name="negotiated" inputMode="decimal" required /></Field>
          <Field label="Quantidade elegível"><input name="quantity" inputMode="decimal" defaultValue="1" required /></Field></>}
        {mode === 'adjustment' && <><Field label="Base elegível em BRL"><input name="eligible" inputMode="decimal" required /></Field>
          <Field label="Percentual de referência"><input name="referenceRate" inputMode="decimal" required placeholder="6 para 6%" /></Field>
          <Field label="Percentual contratado"><input name="negotiatedRate" inputMode="decimal" required placeholder="4 para 4%" /></Field></>}
        <Field label="Taxa em BRL por USD"><input name="fx" inputMode="decimal" required defaultValue={previous?.fx} /></Field>
        <Field label="Fonte do câmbio"><input name="fxSource" maxLength={500} required defaultValue={previous?.fxSource} /></Field>
        <Field label="Negociação relacionada" wide><select name="negotiation" defaultValue={previous?.negotiationId ?? ''}><option value="">Sem negociação vinculada</option>
          {initiative.negotiations.map(item => <option value={item.id} key={item.id}>{item.reference} · {methodLabels[item.method]} · {item.filename}</option>)}</select></Field>
        <Field label="Lote de SPEND" wide><select aria-label="Lote de SPEND" value={batch} onChange={e => chooseBatch(e.target.value)}>
          <option value="">Sem linha de SPEND vinculada</option>
          {batches.data?.filter(item => item.kind === 'spend' && item.period === period && item.status === 'applied').map(item =>
            <option key={item.id} value={item.id}>{item.filename} · {dateLabel(item.createdAt)}</option>)}
        </select></Field>
        {batch && <><Field label="Pesquisar no SPEND"><input value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); setSearch(query); } }} placeholder="Documento, contrato ou PO" /></Field>
          <div className="align-end"><button className="button secondary" type="button" onClick={() => setSearch(query)}>Filtrar linhas</button></div>
          <fieldset className="field-wide spend-picker"><legend>Linhas de SPEND vinculadas</legend>
            <p className="muted" role="status">{selectedRows.length} {selectedRows.length === 1 ? 'linha selecionada' : 'linhas selecionadas'}. A busca mostra até 50 linhas.</p>
            {!!selectedRows.length && <div className="actions spend-selection">{selectedRows.map(row =>
              <button className="button secondary small" key={row} type="button" aria-label={`Remover linha ${row}`} onClick={() => toggleRow(row)}>Linha {row} ×</button>)}</div>}
            {spend.pending && <p className="muted">Buscando linhas…</p>}
            {spend.data?.length === 0 && <p className="muted">Nenhuma linha encontrada.</p>}
            <div className="spend-options">{spend.data?.map(row =>
              <label className="checkbox" key={row.rowNumber}><input type="checkbox" checked={selectedRows.includes(row.rowNumber)}
                onChange={() => toggleRow(row.rowNumber)} />
                Linha {row.rowNumber} · {row.document} · {row.contract ?? row.purchaseOrder} · {row.amount} {row.currency}</label>)}</div>
            <ErrorMessage message={spendError || spend.error} />
          </fieldset></>}
        <Field label="Referência da metodologia" wide><input name="methodologyRef" maxLength={300} required
          defaultValue={previous?.methodologyRef ?? ''} placeholder="Procedimento, versão ou referência validada" /></Field>
        <Field label="Evidência do cálculo" wide><textarea name="evidence" rows={2} maxLength={2000} required defaultValue={previous?.evidence} /></Field>
      </div><ErrorMessage message={action.error} />
      <div className="dialog-actions"><button className="button secondary" type="button" onClick={close}>Cancelar</button>
        <button className="button primary" disabled={action.pending}>{action.pending ? 'Registrando…' : 'Registrar para revisão'}</button></div>
    </form>
  </Modal>;
}

function ReviewForm({ saving, close, complete }: ModalProps & { saving: Saving }) {
  const action = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    if (await action.run(() => send(`/savings/${saving.id}/review`, {
      decision: read('decision'), note: read('note'), overlapConfirmed: read('overlap') === 'on'
    }))) complete();
  }
  return <Modal title="Revisar resultado" onClose={close}><form className="dialog-form" onSubmit={submit}>
    <p className="muted">{periodLabel(saving.period)} · {money(saving.brl,'BRL')} · {money(saving.usd,'USD')}</p>
    <Field label="Decisão"><select name="decision"><option value="approved">Validar</option><option value="rejected">Rejeitar</option></select></Field>
    <Field label="Justificativa da revisão"><textarea name="note" required rows={3} maxLength={2000} /></Field>
    <label className="checkbox"><input name="overlap" type="checkbox" /> Conferi a alocação se houver reutilização de linhas de SPEND</label>
    <ErrorMessage message={action.error} /><div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Cancelar</button>
      <button className="button primary" disabled={action.pending}>Salvar revisão</button></div>
  </form></Modal>;
}

function AttemptForm({ initiative, close, complete }: ModalProps & { initiative: Detail }) {
  const [operation, setOperation] = useState(initiative.zycusCode ? 'update' : 'create');
  const [closing,setClosing] = useState('');
  const closings = useData<Closing[]>('/closings');
  const results = useData<Saving[]>(closing ? `/closings/${closing}/results?initiative=${initiative.id}` : null);
  const action = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    if (await action.run(() => send('/zycus/attempts', { initiativeId: initiative.id, operation, channel: read('channel'),
      closingId: closing || undefined, savingId: read('savingId') || undefined, externalRef: read('externalRef') || undefined }))) complete();
  }
  return <Modal title="Registrar tentativa no Zycus" onClose={close}><form className="dialog-form" onSubmit={submit}>
    <div className="fields"><Field label="Operação"><select value={operation} onChange={e => { setOperation(e.target.value); setClosing(''); }}>
      <option value="create">Criação de projeto</option><option value="update" disabled={!initiative.zycusCode}>Atualização de valor</option></select></Field>
      <Field label="Canal"><select name="channel"><option value="manual">Manual</option><option value="file">Planilha</option></select></Field>
      <Field label="Fechamento" wide><select required={operation === 'update'} value={closing} onChange={e => setClosing(e.target.value)}>
        <option value="">Selecione um fechamento</option>{closings.data?.map(item => <option key={item.id} value={item.id}>{periodLabel(item.period)} · v{item.version}</option>)}</select></Field>
      {closing && <Field label="Resultado publicado" wide><select name="savingId" required defaultValue=""><option value="">Selecione um resultado</option>
        {results.data?.map(item => <option value={item.id} key={item.id}>{periodLabel(item.period)} · {categoryLabels[item.category]} · {natureLabels[item.nature]} · {money(item.brl,'BRL')}</option>)}</select></Field>}
      <Field label="Referência de envio ou lote" wide><input name="externalRef" maxLength={180} /></Field>
    </div>
    <ErrorMessage message={action.error ?? results.error} /><div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Cancelar</button>
      <button className="button primary" disabled={action.pending}>Registrar tentativa</button></div>
  </form></Modal>;
}

function ReturnForm({ attempt, initiative, close, complete }: ModalProps & { attempt: ZycusAttempt; initiative: Detail }) {
  const action = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    if (await action.run(() => send(`/zycus/attempts/${attempt.id}/events`, {
      state: read('state'), stage: read('stage') || undefined, approval: read('approval') || undefined,
      zycusCode: read('zycusCode') || undefined, currency: read('amount') ? read('currency') : undefined,
      amount: read('amount') ? decimal(read('amount')) : undefined, note: read('note'), externalRef: read('externalRef') || undefined
    }))) complete();
  }
  return <Modal title="Registrar retorno do Zycus" onClose={close}><form className="dialog-form" onSubmit={submit}>
    <div className="fields">
      <Field label="Situação"><select name="state" defaultValue="accepted"><option value="submitted">Enviado</option><option value="accepted">Aceito</option>
        <option value="rejected">Rejeitado</option><option value="verified">Conferido no Zycus</option></select></Field>
      <Field label="Código Zycus"><input name="zycusCode" defaultValue={initiative.zycusCode ?? ''} placeholder="AAPRJ…" /></Field>
      <Field label="Estágio"><input name="stage" maxLength={100} placeholder="Ex.: Deliver" /></Field>
      <Field label="Aprovação"><input name="approval" maxLength={100} /></Field>
      <Field label="Valor retornado"><input name="amount" inputMode="decimal" /></Field>
      <Field label="Moeda"><select name="currency"><option>BRL</option><option>USD</option></select></Field>
      <Field label="Referência do retorno" wide><input name="externalRef" maxLength={180} required={attempt.channel === 'connector'} /></Field>
      <Field label="Evidência ou motivo" wide><textarea name="note" required rows={3} maxLength={2000} /></Field>
    </div><ErrorMessage message={action.error} /><div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Cancelar</button>
      <button className="button primary" disabled={action.pending}>Salvar retorno</button></div>
  </form></Modal>;
}

export function InitiativeDetail({ id, tab, canEdit, canReview, canZycus }: {
  id: string; tab?: string; canEdit: boolean; canReview: boolean; canZycus: boolean
}) {
  const result = useData<Detail>('/initiatives/' + id);
  const [dialog,setDialog] = useState('');
  const [saving,setSaving] = useState<Saving>();
  const [memoryId,setMemoryId] = useState('');
  const [attempt,setAttempt] = useState<ZycusAttempt>();
  const active = tab ?? 'geral';
  const item = result.data;
  const close = () => setDialog('');
  const complete = () => { close(); result.reload(); };
  if (!item) return <><a className="back" href="#/iniciativas">← Iniciativas</a><ErrorMessage message={result.error} />
    {result.pending && <p className="loading" role="status">Carregando iniciativa…</p>}</>;
  return <>
    <a className="back" href="#/iniciativas">← Todas as iniciativas</a>
    <Header title={item.title} description={`${initiativeCode(item.number)} · ${item.area} · ${item.buyer}`}
      actions={<><Status value={item.status} />{canEdit && <button className="button secondary" onClick={() => setDialog('edit')}>Editar cadastro</button>}</>} />
    <ErrorMessage message={result.error} />
    <section className="panel">
      <div className="tabs" aria-label="Detalhes da iniciativa">{[['geral','Visão geral'],['negociacoes','Negociações'],['resultados','Resultados'],['zycus','Zycus'],['historico','Histórico']]
        .map(([value,label]) => <a className={active === value ? 'selected' : ''} aria-current={active === value ? 'page' : undefined}
          href={`#/iniciativas/${id}/${value}`} key={value}>{label}</a>)}</div>
      {active === 'geral' && <div className="panel-body"><h2>Cadastro</h2>
        <dl className="details"><div><dt>Categoria</dt><dd>{categoryLabels[item.category]}</dd></div><div><dt>Código Zycus</dt><dd>{item.zycusCode ?? 'Sem vínculo'}</dd></div>
          <div><dt>ID Hub</dt><dd className="code">{item.id}</dd></div><div><dt>Versão Hub</dt><dd>{item.version}</dd></div>
          <div><dt>Atualização</dt><dd>{dateLabel(item.updatedAt)}</dd></div></dl>
        {item.description && <p className="description">{item.description}</p>}
      </div>}
      {active === 'negociacoes' && (item.negotiations.length ? <div className="table-scroll"><table><thead><tr><th>Item / Método</th><th>Fornecedor</th>
        <th>Contrato / PO</th><th>Valor negociado</th><th>Origem</th></tr></thead><tbody>{item.negotiations.map(row => <tr key={row.id}>
          <td><strong>{row.reference}</strong><small>{methodLabels[row.method]}</small></td><td>{row.supplier ?? '—'}</td>
          <td>{row.contract ?? '—'}{row.purchaseOrder && <small>{row.purchaseOrder} {row.orderItem && '· ' + row.orderItem}</small>}</td>
          <td>{row.negotiated ? money(row.negotiated,row.currency) : '—'}</td><td>{row.filename}<small>Linha {row.rowNumber}</small></td>
        </tr>)}</tbody></table></div> : <Blank title="Nenhuma negociação vinculada">Importe o arquivo comercial para incluir os itens negociados.</Blank>)}
      {active === 'resultados' && <>
        <div className="panel-body section-heading"><h2>Resultados por competência</h2>{(canEdit || canReview) && <button className="button primary"
          onClick={() => { setSaving(undefined); setDialog('saving'); }}>Registrar resultado</button>}</div>
        {item.savings.length ? <div className="table-scroll"><table><thead><tr><th>Competência</th><th>Método / Natureza</th><th>BRL</th><th>USD</th><th>Situação</th><th>Origem</th><th>Ações</th></tr></thead>
          <tbody>{item.savings.map(row => <tr key={row.id}><td>{periodLabel(row.period)}</td><td>{methodLabels[row.method]}<small>{natureLabels[row.nature]} · {categoryLabels[row.category]}</small></td>
            <td>{money(row.brl,'BRL')}</td><td>{money(row.usd,'USD')}</td><td><Status value={row.status} /></td>
            <td>{row.spendFile ? <>{row.spendFile}<small>{row.spendRowNumbers?.length ? `${row.spendRowNumbers.length} linha(s)` : `Linha ${row.spendRowNumber}`}</small></> : 'Sem linha vinculada'}<small>{row.evidence}</small></td>
            <td><div className="actions"><button className="button secondary small" onClick={() => { setMemoryId(row.id); setDialog('memory'); }}>Ver memória</button>
              {row.status === 'draft' && canReview && <button className="button secondary small" onClick={() => { setSaving(row); setDialog('review'); }}>Revisar</button>}
              {row.status === 'approved' && (canEdit || canReview) && !item.savings.some(child => child.supersedes === row.id && child.status !== 'rejected') &&
                <button className="button secondary small" onClick={() => { setSaving(row); setDialog('saving'); }}>Corrigir</button>}</div></td></tr>)}</tbody>
        </table></div> : <Blank title="Nenhum resultado registrado">Inclua um saving mensal para revisão e publicação no fechamento.</Blank>}
      </>}
      {active === 'zycus' && <>
        <div className="panel-body section-heading"><h2>Envios e retornos</h2>{canZycus && <button className="button primary" onClick={() => setDialog('attempt')}>Registrar tentativa</button>}</div>
        {item.zycus.length ? <div className="attempts">{item.zycus.map(row => <article key={row.id} className="attempt">
          <div className="section-heading"><div><strong>{row.operation === 'create' ? 'Criação' : 'Atualização'} · {channelLabels[row.channel]}</strong>
            <small>{dateLabel(row.createdAt)}{row.period ? ' · ' + periodLabel(row.period) + ' v' + row.closingVersion : ''}{row.externalRef ? ' · ' + row.externalRef : ''}</small></div>
            <div className="actions"><Status value={row.events?.[0]?.state ?? 'pending'} />
              {canZycus && row.events?.[0]?.state !== 'rejected' && <button className="button secondary small" onClick={() => { setAttempt(row); setDialog('return'); }}>Registrar retorno</button>}</div>
          </div>
          {!!row.events?.length && <ol className="timeline">{row.events.map(event => <li key={event.id}><strong>{dateLabel(event.createdAt)}</strong><Status value={event.state} />
            <span>{[event.stage,event.approval,event.amount && event.currency ? money(event.amount,event.currency) : '',event.note].filter(Boolean).join(' · ')}</span></li>)}</ol>}
        </article>)}</div> : <Blank title="Nenhuma tentativa registrada" />}
      </>}
      {active === 'historico' && (item.history.length ? <ul className="history">{item.history.map(row => <li key={row.id}><strong>{eventLabels[row.event] ?? row.event}</strong>
        <span>{row.actor}</span><time dateTime={row.createdAt}>{dateLabel(row.createdAt)}</time></li>)}</ul> : <Blank title="Sem histórico" />)}
    </section>
    {dialog === 'edit' && <InitiativeForm existing={item} close={close} complete={complete} />}
    {dialog === 'saving' && <SavingForm initiative={item} previous={saving} close={close} complete={complete} />}
    {dialog === 'memory' && <CalculationMemory id={memoryId} close={close} openPrevious={setMemoryId} />}
    {dialog === 'review' && saving && <ReviewForm saving={saving} close={close} complete={complete} />}
    {dialog === 'attempt' && <AttemptForm initiative={item} close={close} complete={complete} />}
    {dialog === 'return' && attempt && <ReturnForm attempt={attempt} initiative={item} close={close} complete={complete} />}
  </>;
}
