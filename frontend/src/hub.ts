import { useEffect, useState } from 'react';

export type Initiative = {
  id: string; number: string; title: string; buyer: string; area: string; category: string;
  status: string; zycusCode: string | null; description: string | null; version: number; updatedAt: string;
};
export type InitiativeList = { records: Initiative[]; total: number; scopeTotal: number; active: number; linked: number; completed: number; pageSize: number };
export type InitiativeView = 'all' | 'active' | 'linked' | 'completed';
export type InitiativeSort = 'newest' | 'updated' | 'title';
export type InitiativeFilters = { q: string; status: string; category: string; view: InitiativeView; sort: InitiativeSort; page: number };
export const defaultInitiativeFilters: InitiativeFilters = { q: '', status: '', category: '', view: 'all', sort: 'newest', page: 1 };
export type Saving = {
  id: string; period: string; category: string; method: string; nature: string; status: string;
  brl: string; usd: string; fx: string; fxSource: string; evidence: string; reviewNote?: string;
  actor: string; reviewer?: string; spendFile?: string; spendRowNumber?: number; supersedes?: string;
  negotiationId?: string | null; spendBatchId?: string | null; spendRowNumbers?: number[]; methodologyRef?: string | null;
};
export type Closing = { id: string; period: string; version: number; rowCount: number; createdAt: string };
export type ImportBatch = {
  id: string; kind: 'commercial' | 'spend'; period: string; filename: string; status: string; rowCount: number;
  createdAt: string; source?: string; layoutVersion: string; issues: { sheet: string; row: number; message: string }[];
};
export type ZycusEvent = {
  id: string; state: string; stage?: string; approval?: string; zycusCode?: string; currency?: string;
  amount?: string; note: string; createdAt: string;
};
export type ZycusAttempt = {
  id: string; initiativeId: string; initiativeNumber: string; title: string; operation: string; channel: string;
  zycusCode?: string; period?: string; closingVersion?: number; createdAt: string; externalRef?: string;
  state?: string; stage?: string; approval?: string; note?: string; brl?: string; usd?: string;
  currency?: string; amount?: string; reconciliation?: string; events?: ZycusEvent[];
};

export const categoryLabels: Record<string,string> = { ebitda: 'EBITDA', cash: 'Cash', value_protection: 'Value Protection' };
export const stateLabels: Record<string,string> = { active: 'Ativa', on_hold: 'Em análise', closed: 'Encerrada', cancelled: 'Cancelada' };
export const methodLabels: Record<string,string> = {
  baseline: 'Baseline', mpat: 'MPAT', budget: 'Orçamento', adjustment: 'Reajuste', payment_term: 'Prazo de pagamento', other: 'Outro'
};
export const eventLabels: Record<string,string> = {
  initiative_created: 'Iniciativa cadastrada', initiative_updated: 'Cadastro atualizado',
  negotiation_imported: 'Negociação importada', saving_created: 'Resultado registrado', saving_reviewed: 'Resultado revisado',
  closing_published: 'Fechamento publicado', zycus_attempt_created: 'Tentativa Zycus registrada', zycus_event_recorded: 'Retorno Zycus registrado'
};
export const statusLabels: Record<string,string> = {
  ...stateLabels, ready: 'Pronto para aplicar', invalid: 'Com pendências', applied: 'Aplicado', draft: 'Em revisão',
  approved: 'Validado', rejected: 'Rejeitado', submitted: 'Enviado', accepted: 'Aceito', verified: 'Conferido',
  pending: 'Preparado', matched: 'Valor conciliado', different: 'Valor divergente'
};
export const channelLabels: Record<string,string> = { manual: 'Manual', file: 'Planilha', connector: 'Conector' };
export const initiativeCode = (number: string) => 'VD-' + number;
export const dateLabel = (value: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(new Date(value));
export const periodLabel = (value?: string) => value ? value.slice(5,7) + '/' + value.slice(0,4) : '—';
export const currentPeriod = () => { const now = new Date(); return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'); };
export const money = (value: string, currency: string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(Number(value));
export const number = (value?: number) => value === undefined ? '—' : new Intl.NumberFormat('pt-BR').format(value);
export const decimal = (value: string) => value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value;

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const detail = Array.isArray(error.issues) ? error.issues.slice(0, 3).map((issue: { field: string; message: string }) =>
      issue.field ? `${issue.field} · ${issue.message}` : issue.message).join(' ') : '';
    const fallback = response.status >= 500 ? 'A API está indisponível. Verifique a conexão com o banco.' : 'Não foi possível concluir esta operação.';
    throw new Error([error.message ?? fallback, detail].filter(Boolean).join(' '));
  }
  return response.json() as Promise<T>;
}

export const send = <T,>(path: string, body: unknown, method = 'POST') => api<T>(path,
  { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function useDebouncedValue(value: string, delay = 180) {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return delayed;
}

export function useData<T>(path: string | null, keepPrevious = false) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string; pending: boolean }>({ path, pending: Boolean(path) });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState(previous => ({ path, data: previous.path === path || keepPrevious ? previous.data : undefined, pending: true }));
    api<T>(path, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setState({ path, data, pending: false }); })
      .catch(error => { if (!controller.signal.aborted) setState({ path, error: error.message, pending: false }); });
    return () => controller.abort();
  }, [path, revision, keepPrevious]);
  const visible = state.path === path ? state : { data: keepPrevious && path ? state.data : undefined, error: undefined, pending: Boolean(path) };
  return { ...visible, reload: () => setRevision(value => value + 1) };
}
