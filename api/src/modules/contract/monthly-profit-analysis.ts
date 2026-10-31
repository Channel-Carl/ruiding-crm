import type {
  MonthlyProfitSignals,
  MonthlyProfitTrendPoint,
  MonthlyProfitDecomposition,
  MonthlyProfitDecompositionRow,
} from '@ruiding/shared';
import type { ContractMarginBreakdown } from './contract-margin.service';
import { sumProfitAmounts } from '../../lib/profit-math';

export function monthlyProfitSignals(
  points: MonthlyProfitTrendPoint[],
  today: string,
  historyStartMonth: string | null = null,
): MonthlyProfitSignals {
  const current = points.at(-1)!;
  const previous = points.at(-2);
  const summary = current.summary;
  const completeMonth = current.month < today.slice(0, 7);
  const ratio =
    summary.marginCents !== null &&
    current.expenseStatus === 'confirmed' &&
    summary.expenseCents !== null &&
    summary.expenseCents > 0
      ? summary.marginCents / summary.expenseCents
      : null;
  const history = points.slice(0, -1);
  // Earliest recorded contract establishes the observed window; zero-trade months inside it remain zero.
  const baselineComplete =
    history.length === 6 &&
    historyStartMonth !== null &&
    historyStartMonth <= history[0]!.month &&
    history.every((row) => row.summary.marginCents !== null);
  const priorSales = sumProfitAmounts(history.map((row) => row.summary.actualAmountCents));
  const baselineRate =
    baselineComplete && priorSales > 0
      ? (sumProfitAmounts(history.map((row) => row.summary.marginCents!)) / priorSales) * 100
      : null;
  const rate =
    summary.marginCents !== null && summary.actualAmountCents > 0
      ? (summary.marginCents / summary.actualAmountCents) * 100
      : null;
  const clues: string[] = [];
  if (
    completeMonth &&
    previous &&
    summary.marginCents !== null &&
    previous.summary.marginCents !== null &&
    historyStartMonth !== null &&
    historyStartMonth <= previous.month &&
    summary.actualAmountCents > previous.summary.actualAmountCents
  ) {
    if (summary.marginCents < previous.summary.marginCents)
      clues.push('销售额增长，但毛利总额下降');
    if (
      summary.marginCents > previous.summary.marginCents &&
      rate !== null &&
      baselineRate !== null &&
      baselineRate - rate > 10
    )
      clues.push('销售额和毛利增长，但综合毛利率较前六个月下降超过 10 个百分点');
  }
  return {
    completeMonth,
    expenseCoverageRatio: ratio,
    coverageNote:
      summary.marginCents === null ||
      current.expenseStatus !== 'confirmed' ||
      summary.expenseCents === null
        ? '待核实：成本或月度费用尚未确认'
        : summary.expenseCents === 0
          ? '已确认费用为 0，不计算覆盖倍数'
          : '预计合同毛利 ÷ 当月已确认四项费用',
    weightedMarginRatePct: rate,
    previousSixMonthsRatePct: baselineRate,
    clues,
  };
}

type Group = { label: string; quantity: number; sales: number; cost: number };
export function decomposeMonthlyProfit(
  month: string,
  previousMonth: string,
  breakdowns: ContractMarginBreakdown[],
  today: string,
): MonthlyProfitDecomposition {
  const groups = new Map<string, Map<string, Group>>([
    [month, new Map()],
    [previousMonth, new Map()],
  ]);
  const sales = new Map([
    [month, [] as number[]],
    [previousMonth, [] as number[]],
  ]);
  const lineSales = new Map([
    [month, [] as number[]],
    [previousMonth, [] as number[]],
  ]);
  let missingCost = false;
  for (const breakdown of breakdowns) {
    const period = breakdown.margin.recognitionMonth!;
    if (!groups.has(period)) continue;
    sales.get(period)!.push(breakdown.margin.actualAmountCents);
    if (breakdown.margin.marginCents === null) missingCost = true;
    const byProduct = new Map<number, typeof breakdown.items>();
    for (const item of breakdown.items) {
      lineSales.get(period)!.push(sumProfitAmounts([item.unit_price_cents * item.quantity]));
      if (item.product_id === null) continue;
      const items = byProduct.get(item.product_id) ?? [];
      items.push(item);
      byProduct.set(item.product_id, items);
    }
    for (const [productId, productItems] of byProduct) {
      const keys = new Set(
        productItems.map((item) =>
          JSON.stringify([productId, item.brand_snapshot, item.model_snapshot, item.description]),
        ),
      );
      const cost = breakdown.productCosts.get(productId);
      // Cost is known only per product. Never allocate it across different configurations.
      if (
        keys.size !== 1 ||
        cost === null ||
        cost === undefined ||
        productItems.some((item) => /非标|定制/.test(item.description))
      )
        continue;
      const key = [...keys][0]!;
      const first = productItems[0]!;
      const aggregate = groups.get(period)!;
      const row = aggregate.get(key) ?? {
        label: `${first.brand_snapshot} ${first.model_snapshot} · ${first.description}`,
        quantity: 0,
        sales: 0,
        cost: 0,
      };
      row.quantity += productItems.reduce((total, item) => total + item.quantity, 0);
      row.sales = sumProfitAmounts([
        row.sales,
        ...productItems.map((item) => item.unit_price_cents * item.quantity),
      ]);
      row.cost = sumProfitAmounts([row.cost, cost]);
      aggregate.set(key, row);
    }
  }
  const completeMonth = month < today.slice(0, 7);
  const comparable =
    completeMonth &&
    !missingCost &&
    sales.get(month)!.length > 0 &&
    sales.get(previousMonth)!.length > 0;
  const items: MonthlyProfitDecompositionRow[] = [];
  let previousMatched = 0;
  let currentMatched = 0;
  if (comparable)
    for (const [key, current] of groups.get(month)!) {
      const previous = groups.get(previousMonth)!.get(key);
      if (!previous) continue;
      const quantityEffectCents = Math.round(
        ((current.quantity - previous.quantity) * previous.sales) / previous.quantity,
      );
      const priceEffectCents = sumProfitAmounts([
        current.sales,
        -previous.sales,
        -quantityEffectCents,
      ]);
      const costEffectCents = Math.round(
        (current.cost / current.quantity - previous.cost / previous.quantity) * current.quantity,
      );
      items.push({
        label: current.label,
        previousQuantity: previous.quantity,
        currentQuantity: current.quantity,
        priceEffectCents,
        quantityEffectCents,
        costEffectCents,
      });
      previousMatched = sumProfitAmounts([previousMatched, previous.sales]);
      currentMatched = sumProfitAmounts([currentMatched, current.sales]);
    }
  const previousLines = sumProfitAmounts(lineSales.get(previousMonth)!);
  const currentLines = sumProfitAmounts(lineSales.get(month)!);
  const previousActual = sumProfitAmounts(sales.get(previousMonth)!);
  const currentActual = sumProfitAmounts(sales.get(month)!);
  const previousNonComparableCents = sumProfitAmounts([previousLines, -previousMatched]);
  const currentNonComparableCents = sumProfitAmounts([currentLines, -currentMatched]);
  const mixEffectCents = sumProfitAmounts([currentNonComparableCents, -previousNonComparableCents]);
  const previousReconciliationCents = sumProfitAmounts([previousActual, -previousLines]);
  const currentReconciliationCents = sumProfitAmounts([currentActual, -currentLines]);
  const reconciliationEffectCents = sumProfitAmounts([
    currentReconciliationCents,
    -previousReconciliationCents,
  ]);
  return {
    month,
    previousMonth,
    comparable,
    note: !completeMonth
      ? '所选月份未结束，仅展示累计金额，不与整月拆解比较'
      : missingCost
        ? '存在成本缺失，暂停量价成本拆解；合同金额仍可核对'
        : !comparable
          ? '两期合同数据不足，暂无可比拆解'
          : '仅比较产品关联、品牌型号和配置描述完全一致的明细；明确标注非标/定制及无法对齐的商品单列。成本差异为成本增加额，不是毛利增量。金额按分舍入，价格项吸收不足一分的数量项舍入尾差。',
    items,
    previousNonComparableCents,
    currentNonComparableCents,
    mixEffectCents,
    previousReconciliationCents,
    currentReconciliationCents,
    reconciliationEffectCents,
    salesChangeCents: sumProfitAmounts([currentActual, -previousActual]),
    explainedSalesChangeCents: sumProfitAmounts([
      ...items.flatMap((row) => [row.priceEffectCents, row.quantityEffectCents]),
      mixEffectCents,
      reconciliationEffectCents,
    ]),
  };
}
