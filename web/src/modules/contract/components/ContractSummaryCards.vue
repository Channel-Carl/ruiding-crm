<script setup lang="ts">
import { Coin, Medal, Money, Wallet } from '@element-plus/icons-vue';
import { yuan } from '@/utils/format';

defineProps<{
  amountCents: number;
  receivedTotalCents: number;
  outstandingCents: number;
  warrantyEnd: string | null;
  canViewAmount: boolean;
  canViewActualAmount: boolean;
  canViewPaymentStatus: boolean;
}>();

function displayDate(value: string | null): string {
  if (!value) return '—';
  return value.replace(/-/g, '/');
}
</script>

<template>
  <section class="summary-cards" aria-label="合同关键指标">
    <article v-if="canViewAmount" class="summary-card summary-card--amount">
      <span class="summary-card__icon"><Wallet /></span>
      <div>
        <span class="summary-card__label">合同总金额</span>
        <strong>{{ yuan(amountCents) }} <small>元</small></strong>
      </div>
    </article>
    <article v-if="canViewPaymentStatus" class="summary-card summary-card--received">
      <span class="summary-card__icon"><Money /></span>
      <div>
        <span class="summary-card__label">已回款</span>
        <strong>{{ yuan(receivedTotalCents) }} <small>元</small></strong>
      </div>
    </article>
    <article
      v-if="canViewPaymentStatus && canViewActualAmount"
      class="summary-card summary-card--outstanding"
    >
      <span class="summary-card__icon"><Coin /></span>
      <div>
        <span class="summary-card__label">未收款</span>
        <strong>{{ yuan(outstandingCents) }} <small>元</small></strong>
      </div>
    </article>
    <article class="summary-card summary-card--warranty">
      <span class="summary-card__icon"><Medal /></span>
      <div>
        <span class="summary-card__label">质保截至</span>
        <strong>{{ displayDate(warrantyEnd) }}</strong>
      </div>
    </article>
  </section>
</template>

<style scoped>
.summary-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}

.summary-card {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  min-height: 72px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.summary-card__icon {
  display: grid;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  place-items: center;
  border-radius: 50%;
  background: #e9f2ff;
  color: var(--rd-accent);
}

.summary-card__icon :deep(svg) {
  width: 20px;
  height: 20px;
}

.summary-card--received .summary-card__icon {
  background: #e8f8ed;
  color: #089b32;
}

.summary-card--outstanding .summary-card__icon {
  background: #fff3e1;
  color: #e27800;
}

.summary-card--warranty .summary-card__icon {
  background: #f1eaff;
  color: #7e32d7;
}

.summary-card > div {
  min-width: 0;
}

.summary-card__label {
  display: block;
  margin-bottom: 3px;
  color: var(--rd-ink-soft);
  font-size: 13px;
  font-weight: 600;
}

.summary-card strong {
  display: block;
  overflow: hidden;
  color: #101c31;
  font-size: clamp(18px, 1.5vw, 22px);
  font-weight: 700;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-card strong small {
  font-size: 12px;
  font-weight: 500;
}

@media (max-width: 1280px) {
  .summary-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .summary-cards {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .summary-card {
    min-height: 68px;
    padding: 12px;
  }

  .summary-card__icon {
    display: none;
  }
}

@media (max-width: 520px) {
  .summary-card strong {
    font-size: 17px;
  }
}
</style>
