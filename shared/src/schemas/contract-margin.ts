/** 合同经营口径：实际合同额减商品采购成本及进货杂费，不含发给客户的运费。 */
export interface ContractMargin {
  actualAmountCents: number;
  knownCostCents: number;
  procurementCostCents: number | null;
  marginCents: number | null;
  marginRatePct: number | null;
  status: 'pending' | 'estimated' | 'calculated' | 'cancelled';
  fullyShipped: boolean;
  /** 合同号中的年月（20YY-MM），取消合同不计入。 */
  recognitionMonth: string | null;
  problems: string[];
  lowMarginRisk?: { thresholdPct: number | null; belowThreshold: boolean | null };
}
