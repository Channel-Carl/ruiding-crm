<script setup lang="ts">
import { computed } from 'vue';
import { amountUnit, displayPrecision, formatDisplayedAmount } from '../utils/format';

const props = withDefaults(
  defineProps<{
    value: number | string | null | undefined;
    isCents?: boolean;
    unit?: string;
    symbol?: string;
    precision?: number;
    showSymbol?: boolean;
    showZeroDecimal?: boolean;
  }>(),
  {
    isCents: true,
    unit: '',
    symbol: '¥',

    showSymbol: true,
    showZeroDecimal: true,
  },
);

const formatted = computed(() => {
  if (props.value === null || props.value === undefined || props.value === '') {
    return { integer: '—', decimal: '', isNegative: false, isNull: true };
  }
  const numeric = typeof props.value === 'string' ? Number(props.value) : props.value;
  if (!Number.isFinite(numeric)) {
    return { integer: '—', decimal: '', isNegative: false, isNull: true };
  }
  const yuanValue = props.isCents ? numeric / 100 : numeric;
  const isNegative = yuanValue < 0;
  const absValue = Math.abs(yuanValue);

  const parts = formatDisplayedAmount(absValue * 100, props.precision ?? displayPrecision()).split('.');

  return {
    isNegative,
    integer: (isNegative ? '-' : '') + (parts[0] || '0'),
    decimal: parts[1] ? (props.showZeroDecimal || parts[1] !== '00' ? parts[1] : '') : '',
    isNull: false,
  };
});
</script>

<template>
  <span class="rd-money" :class="{ 'is-negative': formatted.isNegative }">
    <span v-if="showSymbol && !formatted.isNull" class="rd-money__symbol" aria-hidden="true">{{ symbol }}</span>
    <span class="rd-money__integer">{{ formatted.integer }}</span>
    <span v-if="formatted.decimal" class="rd-money__decimal">.{{ formatted.decimal }}</span>
    <span v-if="!formatted.isNull" class="rd-money__unit">{{ unit || amountUnit() }}</span>
  </span>
</template>

<style scoped>
.rd-money {
  display: inline-flex;
  align-items: baseline;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.02em;
  white-space: nowrap;
}

.rd-money__symbol {
  font-size: 0.78em;
  font-weight: 500;
  color: var(--rd-ink-soft);
  margin-right: 2px;
}

.rd-money__integer {
  font-weight: 650;
  color: inherit;
}

.rd-money__decimal {
  font-size: 0.85em;
  font-weight: 500;
  color: inherit;
  opacity: 0.9;
}

.rd-money__unit {
  font-size: 0.78em;
  font-weight: 400;
  color: var(--rd-muted);
  margin-left: 2px;
}

.rd-money.is-negative {
  color: var(--rd-danger-ink);
}
</style>
