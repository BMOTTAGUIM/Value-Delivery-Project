import { useState, type FormEvent } from 'react';
import {
  api, categoryLabels, channelLabels, currentPeriod, dateLabel, defaultInitiativeFilters, initiativeCode, money, number, periodLabel,
  send, stateLabels, useData, useDebouncedValue, type Closing, type ImportBatch, type Initiative,
  type InitiativeFilters, type InitiativeList, type InitiativeSort, type InitiativeView, type ZycusAttempt
} from './hub';
import { Blank, ErrorMessage, Field, fields, Header, Modal, Options, Status, useAction } from './ui';

export function InitiativeForm({ existing, close, complete }: { existing?: Initiative; close: () => void; complete: (item: Initiative) => void }) {
  const action = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    await action.run(async () => {
      const result = await send<Initiative>(existing ? '/initiatives/' + existing.id : '/initiatives', {
        title: read('title'), buyer: read('buyer'), area: read('area'), category: read('category'),
        status: read('status'), zycusCode: read('zycusCode') || null, description: read('description'), version: existing?.version
      }, existing ? 'PATCH' : 'POST');
      complete(result);
    });
  }
  return <Modal title={existing ? 'Editar iniciativa' : 'Nova iniciativa'} onClose={close}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="fields">
        <Field label="Título" wide><input name="title" required maxLength={250} defaultValue={existing?.title} autoFocus /></Field>
        <Field label="Comprador"><input name="buyer" required maxLength={180} defaultValue={existing?.buyer} /></Field>
        <Field label="Área"><input name="area" required maxLength={160} defaultValue={existing?.area} /></Field>
        <Field label="Categoria"><select name="category" defaultValue={existing?.category ?? 'ebitda'}><Options options={categoryLabels} /></select></Field>
        <Field label="Situação"><select name="status" defaultValue={existing?.status ?? 'active'}><Options options={stateLabels} /></select></Field>
        <Field label="Código Zycus"><input name="zycusCode" placeholder="AAPRJ…" maxLength={37} defaultValue={existing?.zycusCode ?? ''} /></Field>
        <Field label="Descrição" wide><textarea name="description" maxLength={4000} rows={3} defaultValue={existing?.description ?? ''} /></Field>
      </div>
      <ErrorMessage message={action.error} />
      <div className="dialog-actions"><button className="button secondary" type="button" onClick={close}>Cancelar</button>
        <button className="button primary" disabled={action.pending}>{action.pending ? 'Salvando…' : 'Salvar iniciativa'}</button></div>
    </form>
  </Modal>;
}

const quickViews: { key: InitiativeView; label: string; count: 'scopeTotal' | 'active' | 'linked' | 'completed'; icon: string }[] = [
  { key: 'all', label: 'Todas as iniciativas', count: 'scopeTotal', icon: '▤' },
  { key: 'active', label: 'Ativas', count: 'active', icon: '◷' },
  { key: 'linked', label: 'Com vínculo Zycus', count: 'linked', icon: '⇄' },
  { key: 'completed', label: 'Encerradas ou canceladas', count: 'completed', icon: '✓' }
];
const sortingLabels = { newest: 'Cadastro mais recente', updated: 'Última atualização', title: 'Título A–Z' };

export function Initiatives({ canEdit, filters, changeFilters }: {
  canEdit: boolean; filters: InitiativeFilters; changeFilters: (next: Partial<InitiativeFilters>) => void;
}) {
  const { q, status, category, view, sort, page } = filters;
  const [create,setCreate] = useState(false);
  const delayed = useDebouncedValue(q);
  const params = new URLSearchParams({ q: delayed, page: String(page), view, sort });
  if (status) params.set('status', status);
  if (category) params.set('category', category);
  const result = useData<InitiativeList>('/initiatives?' + params, true);
  const refreshing = result.pending || delayed !== q;
  const filtered = Boolean(q || status || category || view !== 'all');
  const records = result.data?.records ?? [];
  const total = result.data?.total ?? 0;
  const pageSize = result.data?.pageSize ?? 20;
  const createButton = canEdit ? <button className="button primary" onClick={() => setCreate(true)}><span aria-hidden="true">＋</span> Nova iniciativa</button> : undefined;
  return <>
    <Header title="Iniciativas" description="Acompanhe o portfólio, do cadastro à conciliação no Zycus." actions={createButton} />
    <section className="metrics" aria-label="Filtros rápidos de iniciativas">
      {quickViews.map(item => <button key={item.key} className="metric"
        aria-pressed={view === item.key} onClick={() => changeFilters({ view: item.key, status: '', page: 1 })}>
        <span className="metric-top"><span>{item.label}</span><i className="metric-icon" aria-hidden="true">{item.icon}</i></span>
        <strong>{number(result.data?.[item.count])}</strong>
      </button>)}
    </section>
    <section className="panel" aria-label="Lista de iniciativas">
      <div className="list-heading"><h2>Lista de iniciativas</h2><span aria-live="polite">{refreshing ? 'Atualizando…' : result.data ? `${number(total)} ${total === 1 ? 'resultado' : 'resultados'}` : ''}</span></div>
      <div className="toolbar" aria-label="Pesquisa e filtros">
        <div className="search"><span className="magnifier" aria-hidden="true" /><input type="search" maxLength={120}
          aria-label="Buscar iniciativas" placeholder="Buscar por título, código ou comprador" value={q}
          onChange={event => changeFilters({ q: event.target.value, page: 1 })} /></div>
        <select aria-label="Filtrar por situação" value={status} onChange={event => changeFilters({ status: event.target.value, view: 'all', page: 1 })}>
          <option value="">Todas as situações</option><Options options={stateLabels} />
        </select>
        <select aria-label="Filtrar por categoria" value={category} onChange={event => changeFilters({ category: event.target.value, page: 1 })}>
          <option value="">Todas as categorias</option><Options options={categoryLabels} />
        </select>
        <select aria-label="Ordenar iniciativas" value={sort} onChange={event => changeFilters({ sort: event.target.value as InitiativeSort, page: 1 })}>
          <Options options={sortingLabels} />
        </select>
        {filtered && <button className="button subtle" onClick={() => changeFilters({ ...defaultInitiativeFilters, sort })}>Limpar filtros</button>}
      </div>
      <ErrorMessage message={result.error} />
      {result.error && <div className="panel-body"><button className="button secondary" onClick={result.reload}>Tentar novamente</button></div>}
      {refreshing && !result.data && <p className="loading" role="status">Carregando iniciativas…</p>}
      {!!records.length && <div className="table-scroll" aria-busy={refreshing}><table><thead><tr><th>Iniciativa</th><th>Comprador / Área</th><th>Categoria</th><th>Situação</th><th>Zycus</th><th>Atualização</th><th><span className="sr-only">Ações</span></th></tr></thead>
        <tbody>{records.map(item => <tr key={item.id}><td><a className="table-title" href={`#/iniciativas/${item.id}`}>{item.title}</a><small>{initiativeCode(item.number)}</small></td>
          <td>{item.buyer}<small>{item.area}</small></td><td><span className="category-chip">{categoryLabels[item.category]}</span></td>
          <td><Status value={item.status} /></td><td className="code">{item.zycusCode ?? '—'}</td><td>{dateLabel(item.updatedAt)}</td>
          <td><a className="row-arrow" href={`#/iniciativas/${item.id}`} aria-label={'Abrir ' + item.title}>→</a></td></tr>)}</tbody></table></div>}
      {!refreshing && !result.error && !records.length && <Blank title={filtered ? 'Nenhuma iniciativa encontrada' : 'Nenhuma iniciativa cadastrada'}
        action={!filtered && canEdit ? <a className="button secondary" href="#/importacoes">Importar planilha</a> : undefined}>
        {filtered ? 'Ajuste a busca ou limpe os filtros.' : 'Cadastre uma iniciativa ou importe o arquivo comercial para começar o portfólio.'}
      </Blank>}
      {total > 0 && <footer className="table-footer"><span>{number((page - 1) * pageSize + 1)}–{number(Math.min(page * pageSize,total))} de {number(total)}</span>
        <div className="actions"><button className="button secondary small" disabled={page <= 1 || refreshing} onClick={() => changeFilters({ page: page - 1 })}>Anterior</button>
          <button className="button secondary small" disabled={page * pageSize >= total || refreshing} onClick={() => changeFilters({ page: page + 1 })}>Próxima</button></div></footer>}
    </section>
    {create && <InitiativeForm close={() => setCreate(false)} complete={item => { setCreate(false); window.location.hash = '/iniciativas/' + item.id; }} />}
  </>;
}

export function Imports({ canCommercial, canSpend }: { canCommercial: boolean; canSpend: boolean }) {
  const list = useData<ImportBatch[]>('/imports');
  const [kind, setKind] = useState<'commercial' | 'spend'>('commercial');
  const [selected, setSelected] = useState<ImportBatch | null>(null);
  const operation = useAction(list.reload);
  const canUpload = kind === 'commercial' ? canCommercial : canSpend;
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get('file');
    if (!(file instanceof File)) return;
    const form = new FormData();
    form.set('file',file);
    const params = new URLSearchParams({ kind });
    if (kind === 'spend') {
      params.set('period',String(data.get('period')));
      params.set('source',String(data.get('source')));
    }
    await operation.run(async () => setSelected(await api<ImportBatch>('/imports?' + params, { method: 'POST', body: form })));
  }
  return <>
    <Header title="Importações" description="Valide planilhas antes de incorporar iniciativas, negociações ou SPEND ao Hub." />
    <section className="panel import-form"><div className="tabs"><button className={kind === 'commercial' ? 'selected' : ''} onClick={() => setKind('commercial')}>Arquivo comercial</button>
      <button className={kind === 'spend' ? 'selected' : ''} onClick={() => setKind('spend')}>SPEND · BI</button></div>
      <div className="panel-body"><h2>{kind === 'commercial' ? 'Iniciativas e negociações' : 'Extração de SPEND'}</h2>
        <p className="muted">{kind === 'commercial' ? 'Envie um XLSX com as duas abas do template.' : 'Informe o período e a origem da extração entregue pelo BI.'}</p>
        <form key={kind} onSubmit={upload} className="upload-form">
          <Field label="Selecione uma planilha"><input aria-label="Planilha XLSX" name="file" type="file" accept=".xlsx" required disabled={!canUpload} /></Field>
          {kind === 'spend' && <><Field label="Competência"><input name="period" type="month" defaultValue={currentPeriod()} required /></Field>
            <Field label="Origem do SPEND"><input name="source" maxLength={500} required placeholder="Relatório ou extração do BI" /></Field></>}
          <button className="button primary" disabled={operation.pending || !canUpload}>{operation.pending ? 'Processando…' : 'Validar arquivo'}</button>
          <a className="button secondary" href={`/api/imports/template/${kind}`} download>Baixar modelo</a>
        </form><ErrorMessage message={operation.error} />
      </div></section>
    {selected && <section className="panel panel-body preview" aria-label="Validação do lote"><div className="section-heading"><div><h2>{selected.filename}</h2>
      <p className="muted">{number(selected.rowCount)} linhas lidas · {selected.layoutVersion}</p></div>
      <div className="actions"><Status value={selected.status} /><a className="button secondary small" href={`/api/imports/${selected.id}/original`} download>Baixar original</a></div></div>
      {selected.issues.length > 0 && <ul className="issues">{selected.issues.map((issue,index) =>
        <li key={index}><strong>{issue.sheet} · linha {issue.row}</strong><span>{issue.message}</span></li>)}</ul>}
      {selected.status === 'ready' && <button className="button primary" disabled={operation.pending || !(selected.kind === 'spend' ? canSpend : canCommercial)}
        onClick={() => void operation.run(async () => setSelected(await send<ImportBatch>(`/imports/${selected.id}/apply`, {})))}>Aplicar importação</button>}
    </section>}
    <section className="panel"><div className="panel-body section-heading"><h2>Histórico de uploads</h2><button className="button secondary small" onClick={list.reload}>Atualizar</button></div>
      <ErrorMessage message={list.error} />
      {list.pending && !list.data && <p className="loading" role="status">Carregando histórico…</p>}
      {list.data?.length ? <div className="table-scroll"><table><thead><tr><th>Arquivo</th><th>Fluxo</th><th>Competência</th><th>Linhas</th><th>Situação</th><th>Recebido em</th></tr></thead>
        <tbody>{list.data.map(row => <tr key={row.id}><td><button className="text-button" onClick={() => setSelected(row)}>{row.filename}</button>{row.source && <small>{row.source}</small>}</td>
          <td>{row.kind === 'commercial' ? 'Comercial' : 'SPEND'}</td><td>{periodLabel(row.period)}</td><td>{number(row.rowCount)}</td>
          <td><Status value={row.status} /></td><td>{dateLabel(row.createdAt)}</td></tr>)}</tbody></table></div>
        : list.data && <Blank title="Nenhum upload registrado" />}
    </section>
  </>;
}

export function Closings({ canPublish, canHandoff }: { canPublish: boolean; canHandoff: boolean }) {
  const list = useData<Closing[]>('/closings');
  const operation = useAction(list.reload);
  const [published,setPublished] = useState('');
  function publish(event: FormEvent<HTMLFormElement>) {
    const read = fields(event);
    void operation.run(async () => {
      const closing = await send<Closing & { repeated?: boolean }>('/closings', { period: read('period') });
      setPublished(`Fechamento ${periodLabel(closing.period)} · versão ${closing.version}${closing.repeated ? ' já publicada.' : ' publicada.'}`);
    });
  }
  return <>
    <Header title="Fechamentos" description="Publique o conjunto de resultados validados e baixe o Benefits Reporting com memória de cálculo." />
    {canPublish && <section className="panel panel-body"><h2>Publicar fechamento</h2>
      <form className="upload-form" onSubmit={publish}><Field label="Competência de corte"><input name="period" type="month" defaultValue={currentPeriod()} required /></Field>
        <button className="button primary" disabled={operation.pending}>{operation.pending ? 'Publicando…' : 'Publicar versão'}</button></form>
      <ErrorMessage message={operation.error} />{published && !operation.error && <p role="status" className="feedback success">{published}</p>}
    </section>}
    <section className="panel"><div className="panel-body"><h2>Versões publicadas</h2></div><ErrorMessage message={list.error} />
      {list.pending && !list.data && <p className="loading" role="status">Carregando fechamentos…</p>}
      {list.data?.length ? <div className="table-scroll"><table><thead><tr><th>Competência</th><th>Versão</th><th>Resultados</th><th>Publicado em</th><th>Arquivos</th></tr></thead><tbody>
        {list.data.map(row => <tr key={row.id}><td><strong>{periodLabel(row.period)}</strong></td><td>v{row.version}</td><td>{number(row.rowCount)}</td><td>{dateLabel(row.createdAt)}</td>
          <td><div className="actions"><a className="button secondary small" href={`/api/closings/${row.id}/benefits.xlsx`} download>Benefits Reporting</a>
          {canHandoff && <a className="button secondary small" href={`/api/zycus/handoff/${row.id}/workbook`} download>Preparação Zycus</a>}</div></td></tr>)}
      </tbody></table></div> : list.data && <Blank title="Nenhum fechamento publicado">Valide resultados nas iniciativas antes de publicar a primeira competência.</Blank>}
    </section>
  </>;
}

export function Zycus() {
  const list = useData<ZycusAttempt[]>('/zycus/attempts');
  return <>
    <Header title="Acompanhamento Zycus" description="Consulte envios, retornos, aprovações e diferenças de valores por iniciativa e competência." />
    <section className="panel"><div className="panel-body section-heading"><div><h2>Tentativas de carga</h2><p className="muted">Registre novos envios e retornos no detalhe de uma iniciativa.</p></div>
      <a className="button secondary" href="#/iniciativas">Ir para iniciativas</a></div><ErrorMessage message={list.error} />
      {list.pending && !list.data && <p className="loading" role="status">Carregando acompanhamento…</p>}
      {list.data?.length ? <div className="table-scroll"><table><thead><tr><th>Iniciativa</th><th>Operação</th><th>Competência</th><th>Retorno</th><th>Estágio / Aprovação</th><th>Conciliação</th></tr></thead>
        <tbody>{list.data.map(row => <tr key={row.id}><td><a className="table-title" href={`#/iniciativas/${row.initiativeId}/zycus`}>{row.title}</a>
          <small>{initiativeCode(row.initiativeNumber)}{row.zycusCode ? ' · ' + row.zycusCode : ''}</small></td>
          <td>{row.operation === 'create' ? 'Criação' : 'Atualização'}<small>{channelLabels[row.channel]}</small></td><td>{periodLabel(row.period)}</td>
          <td><Status value={row.state ?? 'pending'} /></td><td>{row.stage ?? '—'}{row.approval && <small>{row.approval}</small>}</td>
          <td>{row.reconciliation ? <Status value={row.reconciliation} /> : '—'}{row.amount && row.currency && <small>{money(row.amount,row.currency)}</small>}</td></tr>)}</tbody></table></div>
          : list.data && <Blank title="Nenhuma carga acompanhada">O histórico será preenchido conforme a equipe registrar tentativas e retornos.</Blank>}
    </section>
  </>;
}
