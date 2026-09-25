/** 合同经营口径：实际合同额减商品采购成本及进货杂费，不含发给客户的运费。 */
export interface ContractMargin {
  actualAmountCents: number;
  knownCostCents: number;
  procurementCostCents: number | null;
  marginCents: number | null;
  marginRatePct: number | null;
  status: 'pending' | 'estimated' | 'calculated' | 'cancelled';
  fullyShipped: boolean;
  recognitionMonth: string | null;
  problems: string[];
}
