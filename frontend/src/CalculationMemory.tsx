import { categoryLabels, initiativeCode, methodLabels, money, periodLabel, useData, type Saving } from './hub';
import { ErrorMessage, Modal, Status } from './ui';

type FileOrigin = {
  batchId: string; filename: string; sheet: string; rowNumber: number; sha256: string; source: string | null;
  contract: string | null; purchaseOrder: string | null; orderItem: string | null;
};
type SpendOrigin = FileOrigin & { document: string; amount: string; currency: string };
type Snapshot = {
  version: number; methodologyRef: string | null; formula: string; engine: string; rounding: string;
  inputs: Record<string, string>; steps: { label: string; value: string; unit: string }[];
  exchange: { rate: string; source: string; direction: string };
  initiative: { number: string; title: string; version: number; zycusCode: string | null };
  negotiation: (FileOrigin & { reference: string }) | null;
  spend: SpendOrigin[];
};
type Detail = Saving & {
  initiativeId: string;
  inputs: Record<string, string>;
  memory: Snapshot | null;
  publications: { id: string; period: string; version: number }[];
};

const inputLabels: Record<string,string> = {
  mode: 'Forma de cálculo', amount: 'Valor declarado', currency: 'Moeda declarada', reference: 'Valor de referência',
  negotiated: 'Valor negociado', quantity: 'Quantidade elegível', eligible: 'Base elegível',
  referenceRate: 'Percentual de referência', negotiatedRate: 'Percentual contratado', engine: 'Motor', rounding: 'Arredondamento'
};
const inputValues: Record<string,string> = {
  declared: 'Valor declarado', difference: 'Diferença × quantidade', adjustment: 'Diferença de reajuste',
  'half-up-2': '2 casas decimais (half-up)'
};

function Origin({ origin }: { origin: FileOrigin }) {
  return <><a className="table-title" href={`/api/imports/${origin.batchId}/original`} download>{origin.filename}</a>
    <small>{origin.sheet} · linha {origin.rowNumber}{origin.source ? ' · ' + origin.source : ''}</small>
    <details><summary>Identificador do arquivo</summary><code className="code">{origin.sha256}</code></details></>;
}

export function CalculationMemory({ id, close, openPrevious }: { id: string; close: () => void; openPrevious: (id: string) => void }) {
  const { data, error, pending } = useData<Detail>(`/savings/${id}/memory`);
  const memory = data?.memory;
  return <Modal title="Memória de cálculo" onClose={close}><div className="dialog-form memory">
    <ErrorMessage message={error} />
    {pending && !data && <p className="muted" role="status">Carregando memória…</p>}
    {data && <>
      <div className="section-heading"><strong>{periodLabel(data.period)} · {categoryLabels[data.category]} · {data.nature === 'actual' ? 'Realizado' : 'Projeção'}</strong>
        <Status value={data.status} /></div>
      <dl className="details">
        <div><dt>Método</dt><dd>{methodLabels[data.method]}</dd></div>
        <div><dt>Referência da metodologia</dt><dd>{memory?.methodologyRef ?? 'Sem referência própria'}</dd></div>
        <div><dt>Resultado em BRL</dt><dd>{money(data.brl,'BRL')}</dd></div>
        <div><dt>Resultado em USD</dt><dd>{money(data.usd,'USD')}</dd></div>
        {memory && <div><dt>Iniciativa usada no cálculo</dt><dd>{initiativeCode(memory.initiative.number)} v{memory.initiative.version} · {memory.initiative.title}</dd></div>}
        <div><dt>Câmbio em BRL por USD</dt><dd>{memory?.exchange.rate ?? data.fx} · {data.fxSource}</dd></div>
      </dl>
      <section><h3>Fórmula e premissas</h3>
        {memory ? <><p>{memory.formula}</p><p className="muted">{memory.exchange.direction === 'brl_to_usd' ? 'BRL → USD (÷ taxa)' : 'USD → BRL (× taxa)'} · Motor {memory.engine} · {inputValues[memory.rounding] ?? memory.rounding}</p></>
          : <p className="muted">Registro histórico com premissas originais. A captura das etapas começou em uma versão posterior.</p>}
        <dl className="details">{Object.entries(memory?.inputs ?? data.inputs).map(([key,value]) =>
          <div key={key}><dt>{inputLabels[key] ?? key}</dt><dd>{inputValues[value] ?? value}</dd></div>)}</dl>
        {memory && <ol className="calculation-steps">{memory.steps.map(step =>
          <li key={step.label}><span>{step.label}</span><strong className="code">{step.value} {step.unit}</strong></li>)}</ol>}
      </section>
      {memory?.negotiation && <section><h3>Negociação {memory.negotiation.reference}</h3>
        <div className="file-origin"><Origin origin={memory.negotiation} /></div></section>}
      {!!memory?.spend.length && <section><h3>Origens de SPEND</h3>
        <div className="table-scroll"><table><thead><tr><th>Arquivo e linha</th><th>Documento</th><th>Contrato / PO</th><th>Valor de origem</th></tr></thead>
          <tbody>{memory.spend.map(row => <tr key={row.batchId + ':' + row.rowNumber}><td><Origin origin={row} /></td>
            <td>{row.document}</td><td>{row.contract ?? '—'}{row.purchaseOrder && <small>{row.purchaseOrder} {row.orderItem && '· ' + row.orderItem}</small>}</td>
            <td>{row.amount} {row.currency}</td></tr>)}</tbody></table></div>
      </section>}
      {!memory && data.spendBatchId && <section><h3>Origem de SPEND registrada</h3>
        <a className="table-title" href={`/api/imports/${data.spendBatchId}/original`} download>{data.spendFile ?? 'Baixar original'}</a>
        <p className="muted">Linha {data.spendRowNumber}</p></section>}
      <section><h3>Evidência e revisão</h3><p className="description">{data.evidence}</p>
        <p className="muted">Registrado por {data.actor}</p>
        {data.reviewer && <p className="muted">Revisado por {data.reviewer} · {data.reviewNote}</p>}</section>
      {!!data.publications.length && <section><h3>Publicações que usaram este resultado</h3><div className="actions">
        {data.publications.map(item => <a key={item.id} className="button secondary small"
          href={`/api/closings/${item.id}/benefits.xlsx`} download>{periodLabel(item.period)} · v{item.version} · Excel</a>)}
        <a className="button secondary small" onClick={close} href={`#/iniciativas/${data.initiativeId}/zycus`}>Ver acompanhamento Zycus</a>
      </div></section>}
      {data.supersedes && <div className="actions"><button className="button secondary" onClick={() => openPrevious(data.supersedes!)}>Ver resultado anterior</button></div>}
    </>}
  </div></Modal>;
}
