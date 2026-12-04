<script setup lang="ts">
import { computed } from 'vue';
import { formatCurrencyAmount, type InventoryBacklogResponse } from '@ruiding/shared';
const props = defineProps<{
  item: InventoryBacklogResponse['items'][number];
  canViewCost: boolean;
  minDays: number;
}>();
const demands = computed(() =>
  props.item.demands.filter((line) => line.pendingQuantity > 0 || line.allocatedQuantity > 0),
);
const money = (value: number | null) =>
  value === null ? '未评估' : value === 0 ? '成本待补' : formatCurrencyAmount(value);
</script>

<template>
  <div class="focus-details">
    <el-alert
      v-if="item.issues.length"
      :title="item.issues.join('；')"
      type="warning"
      :closable="false"
    />
    <p>
      超龄数量和金额按达到 {{ minDays }} 天的可用库存统计，库龄按入库日期计算。
    </p>
    <h2>每台 / 每批库存</h2>
    <el-table :data="item.details" size="small" border>
      <el-table-column prop="referenceNo" label="序列号 / 批次号" min-width="170" />
      <el-table-column prop="inboundDate" label="入库日期" width="115" />
      <el-table-column label="库龄" width="100"
        ><template #default="{ row }">{{
          row.agingDays === null ? '日期待核对' : `${row.agingDays} 天`
        }}</template></el-table-column
      >
      <el-table-column prop="availableQuantity" label="可用数量" width="90" align="right" />
      <el-table-column prop="allocatedQuantity" label="锁货数量" width="90" align="right" />
      <el-table-column v-if="canViewCost" label="单件入库成本" width="140" align="right"
        ><template #default="{ row }">{{ money(row.unitCostCents) }}</template></el-table-column
      >
      <el-table-column label="占用合同 / 核对事项" min-width="250"
        ><template #default="{ row }">
          <div v-for="allocation in row.allocations" :key="allocation.id">
            {{ allocation.contractNo }} × {{ allocation.allocatedQuantity
            }}<span v-if="allocation.longLocked"> · 长期锁库</span
            ><span v-if="!allocation.validDemand"> · 占用待核对</span>
          </div>
          <div v-for="issue in row.issues" :key="issue" class="warning-text">{{ issue }}</div>
          <span v-if="!row.allocations.length && !row.issues.length">无合同占用</span>
        </template></el-table-column
      >
    </el-table>
    <h2>已有合同需求与交货提醒</h2>
    <p>
      尚未锁货需求 {{ item.unallocatedDemandQuantity ?? '待核对' }}。
    </p>
    <p>
      长期锁库 {{ item.longLockedQuantity }}；约定交期逾期待发
      {{ item.overduePendingQuantity }}；交期未填待发
      {{ item.missingDeliveryDateQuantity }}；近6月同产品交付
      {{ item.recentShippedQuantity }}。
    </p>
    <el-table :data="demands" size="small" border empty-text="无有效合同待发需求">
      <el-table-column label="合同号" min-width="155"
        ><template #default="{ row }"
          ><router-link :to="`/contracts/${row.contractId}`">{{
            row.contractNo
          }}</router-link></template
        ></el-table-column
      >
      <el-table-column prop="pendingQuantity" label="待发数量" width="95" align="right" />
      <el-table-column prop="allocatedQuantity" label="当前占供" width="95" align="right" />
      <el-table-column label="尚未占供" width="95" align="right"
        ><template #default="{ row }">{{
          row.unallocatedQuantity ?? '待核对'
        }}</template></el-table-column
      >
      <el-table-column label="约定交货日" min-width="175"
        ><template #default="{ row }">{{
          row.requiredDeliveryDate || '未填写，逾期未知'
        }}</template></el-table-column
      >
      <el-table-column label="交货提醒" min-width="125"
        ><template #default="{ row }">{{
          row.overdue === null
            ? '未知'
            : row.overdue && row.pendingQuantity > 0
              ? '逾期待发'
              : '未逾期'
        }}</template></el-table-column
      >
    </el-table>
  </div>
</template>

<style scoped>
.focus-details {
  padding: 16px 24px;
  max-width: calc(100vw - 310px);
}
h2 {
  font-size: 14px;
  margin: 20px 0 10px;
}
p {
  color: var(--el-text-color-secondary);
  line-height: 1.6;
  margin: 8px 0 12px;
}
.warning-text {
  color: var(--el-color-danger-dark-2);
}
a {
  color: var(--el-color-primary);
}
@media (max-width: 700px) {
  .focus-details {
    padding: 12px;
    max-width: calc(100vw - 65px);
  }
}
</style>
