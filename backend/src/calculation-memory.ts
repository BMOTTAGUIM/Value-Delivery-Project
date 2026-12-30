import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { amount, categories, fx, HttpError, id, methods, period, text, type Queryable } from './hub.js';

const rowNumber = z.number().int().min(2).max(70001);
const spendRows = z.array(rowNumber).min(1).max(70000).refine(
  rows => new Set(rows).size === rows.length, 'As linhas de SPEND devem ser distintas.'
);

export const savingInput = z.object({
  initiativeId: id, period, category: z.enum(categories), method: z.enum(methods), nature: z.enum(['actual', 'forecast']),
  fx, fxSource: text(500), evidence: text(2000), methodologyRef: text(300).optional(), negotiationId: id.optional(),
  supersedes: id.optional(),
  spend: z.union([
    z.strictObject({ batchId: id, rowNumber }),
    z.strictObject({ batchId: id, rowNumbers: spendRows })
  ]).optional(),
  calculation: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('declared'), amount, currency: z.enum(['BRL','USD']) }),
    z.object({ mode: z.literal('difference'), reference: amount, negotiated: amount, quantity: amount }),
    z.object({ mode: z.literal('adjustment'), eligible: amount, referenceRate: amount, negotiatedRate: amount })
  ])
});

export type SavingInput = z.output<typeof savingInput>;
const engine = 'v1-provisional';
const precision = Decimal.clone({ precision: 36, rounding: Decimal.ROUND_HALF_UP });
const rounding = 'half-up-2';

export function evaluateSaving(input: SavingInput) {
  const rate = new precision(input.fx);
  if (rate.lte(0)) throw new HttpError(400, 'O câmbio deve ser maior que zero.');
  const calc = input.calculation;
  let sourceAmount: Decimal;
  let sourceCurrency: 'BRL' | 'USD' = 'BRL';
  let formula: string;
  const steps: { label: string; value: string; unit: string }[] = [];
  if (calc.mode === 'difference') {
    if (!['baseline','mpat','budget'].includes(input.method) || new precision(calc.quantity).lte(0)) {
      throw new HttpError(400, 'A diferença exige baseline, MPAT ou orçamento e quantidade elegível positiva.');
    }
    const difference = new precision(calc.reference).minus(calc.negotiated);
    steps.push({ label: 'Diferença entre referência e condição negociada', value: difference.toString(), unit: 'BRL' });
    formula = '(Referência - Condição negociada) * Quantidade elegível';
    sourceAmount = difference.times(calc.quantity);
  } else if (calc.mode === 'adjustment') {
    if (input.method !== 'adjustment' || new precision(calc.eligible).lt(0)) {
      throw new HttpError(400, 'Informe um reajuste com base elegível não negativa.');
    }
    const difference = new precision(calc.referenceRate).minus(calc.negotiatedRate);
    steps.push({ label: 'Diferença entre os percentuais', value: difference.toString(), unit: 'p.p.' });
    formula = 'Base elegível * (Percentual de referência - Percentual contratado) / 100';
    sourceAmount = new precision(calc.eligible).times(difference).div(100);
  } else {
    sourceCurrency = calc.currency;
    sourceAmount = new precision(calc.amount);
    formula = 'Valor declarado';
  }

  const brl = sourceCurrency === 'USD' ? sourceAmount.times(rate) : sourceAmount;
  const usd = sourceCurrency === 'BRL' ? sourceAmount.div(rate) : sourceAmount;
  const result = { brl: brl.toFixed(2), usd: usd.toFixed(2) };
  if (Object.values(result).some(value => new precision(value).abs().gte('1000000000000'))) {
    throw new HttpError(400, 'O valor excede a precisão suportada.');
  }
  steps.push({ label: 'Resultado antes do arredondamento', value: sourceAmount.toString(), unit: sourceCurrency });
  steps.push(sourceCurrency === 'BRL'
    ? { label: 'Conversão antes do arredondamento', value: usd.toString(), unit: 'USD' }
    : { label: 'Conversão antes do arredondamento', value: brl.toString(), unit: 'BRL' });
  return {
    result,
    trace: {
      engine, rounding, formula, inputs: calc, steps,
      exchange: { rate: input.fx, source: input.fxSource, direction: sourceCurrency === 'BRL' ? 'brl_to_usd' : 'usd_to_brl' },
      methodologyRef: input.methodologyRef ?? null, evidence: input.evidence
    }
  };
}

export function calculateSaving(input: SavingInput) {
  return evaluateSaving(input).result;
}

type FileRow = {
  batchId: string; sheet: string; rowNumber: number; filename: string; sha256: string; source: string | null;
  supplier: string | null; material: string | null; contract: string | null; purchaseOrder: string | null;
  orderItem: string | null; currency: string;
};

type SpendOrigin = FileRow & { document: string; amount: string };
type NegotiationOrigin = FileRow & {
  id: string; reference: string; method: string; baseline: string | null; mpat: string | null;
  budget: string | null; negotiated: string | null; expectedRate: string | null; negotiatedRate: string | null; paymentDays: number | null;
};
type InitiativeVersion = { id: string; number: string; title: string; version: number; zycusCode: string | null };

export async function getSavingSources(client: Queryable, input: SavingInput) {
  const initiative = (await client.query<InitiativeVersion>(`SELECT id,number::text,title,version,zycus_code AS "zycusCode"
    FROM vd_initiatives WHERE id=$1`, [input.initiativeId])).rows[0];
  if (!initiative) throw new HttpError(404, 'Iniciativa não encontrada.');
  let negotiation: NegotiationOrigin | null = null;
  if (input.negotiationId) {
    const result = await client.query<NegotiationOrigin>(`SELECT n.id,n.batch_id AS "batchId",n.sheet,n.row_number AS "rowNumber",
      b.filename,b.sha256,b.source,n.reference,n.method,n.supplier,n.material,n.contract,n.purchase_order AS "purchaseOrder",
      n.order_item AS "orderItem",n.currency,n.baseline,n.mpat,n.budget,n.negotiated,
      n.expected_rate AS "expectedRate",n.negotiated_rate AS "negotiatedRate",n.payment_days AS "paymentDays"
      FROM vd_negotiations n JOIN vd_imports b ON b.id=n.batch_id WHERE n.id=$1 AND n.initiative_id=$2`,
    [input.negotiationId,input.initiativeId]);
    negotiation = result.rows[0] ?? null;
    if (!negotiation) throw new HttpError(400, 'A negociação não pertence à iniciativa.');
  }
  let spend: SpendOrigin[] = [];
  if (input.spend) {
    const selected = 'rowNumbers' in input.spend ? input.spend.rowNumbers : [input.spend.rowNumber];
    const result = await client.query<SpendOrigin>(`SELECT s.batch_id AS "batchId",s.sheet,s.row_number AS "rowNumber",b.filename,b.sha256,
      b.source,s.document,s.supplier,s.material,s.contract,s.purchase_order AS "purchaseOrder",s.order_item AS "orderItem",s.currency,s.amount
      FROM vd_spend_lines s JOIN vd_imports b ON b.id=s.batch_id WHERE s.batch_id=$1 AND s.row_number=ANY($2::integer[])
      AND b.period=$3 AND b.status='applied' ORDER BY s.row_number`, [input.spend.batchId,selected,input.period]);
    if (result.rows.length !== selected.length) throw new HttpError(400, 'Selecione linhas de SPEND aplicadas da mesma competência.');
    spend = result.rows;
  }
  return { initiative, negotiation, spend };
}

export type CalculationMemory = Awaited<ReturnType<typeof getSavingSources>> & ReturnType<typeof evaluateSaving>['trace'] & {
  version: 1;
  previousResultId: string | null;
};
