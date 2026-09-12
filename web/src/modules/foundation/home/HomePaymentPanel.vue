<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { DashboardPaymentPreview } from '@ruiding/shared';
import { formatMoney } from './home-utils';
import { useAuthStore } from '../../../stores/auth';

defineProps<{
  items: DashboardPaymentPreview[];
}>();

const router = useRouter();
const auth = useAuthStore();

function openContract(id: number) {
  void router.push(auth.canView('contract') ? `/contracts/${id}` : '/payments');
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <h2>逾期 / 即将到期回款</h2>
      <el-button link type="primary" @click="router.push('/payments?status=overdue')"
        >查看全部</el-button
      >
    </header>
    <el-empty v-if="!items.length" description="暂无需要跟进的回款" />
    <ul v-else class="list">
      <li v-for="item in items" :key="`${item.contractId}-${item.dueDate}`">
        <button type="button" class="row" @click="openContract(item.contractId)">
          <div class="main">
            <strong>
              <span class="contract-no">{{ item.contractNo }}</span>
              <span class="divider">·</span>
              <span class="contract-title">{{ item.contractTitle }}</span>
            </strong>
            <span class="sub"
              >{{ item.organizationName ?? '未填写' }} · 到期 {{ item.dueDate }}</span
            >
          </div>
          <div class="tail">
            <span class="amount">{{ formatMoney(item.outstandingCents) }}</span>
            <span class="status" :class="item.status === 'overdue' ? 'overdue' : 'soon'">
              {{ item.status === 'overdue' ? '已逾期' : '7 天内到期' }}
            </span>
          </div>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  padding: 18px 20px;
  border: 1px solid var(--rd-line);
  border-radius: 12px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.list {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 11px 4px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 55%, transparent);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.list li:last-child .row {
  border-bottom: 0;
}

.main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.main strong {
  display: flex;
  align-items: center;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.contract-no,
.divider {
  flex: none;
}

.divider {
  margin: 0 6px;
  color: var(--rd-muted);
}

.contract-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.row:hover .main strong {
  color: var(--rd-accent);
}

.sub {
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tail {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.amount {
  font-size: 13px;
  font-family: var(--rd-mono);
  font-weight: 600;
  white-space: nowrap;
}

.status {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
}

.status.overdue {
  background: #feeceb;
  color: var(--rd-alert);
}

.status.soon {
  background: #fff1e6;
  color: var(--rd-watch);
}
</style>
