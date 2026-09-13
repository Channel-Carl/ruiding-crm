<template>
  <div class="supply-dashboard-page">
    <div class="page-header">
      <div>
        <h1>供应链综合看板</h1>
        <p class="subtitle">全链路缺口控制、在途交期跟踪、实物库存品质、交付签收与成本核算总览</p>
      </div>
      <div class="actions">
        <button class="btn btn-secondary" :disabled="loading" @click="loadData">
          {{ loading ? '刷新中...' : '刷新看板' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="alert alert-danger mb-4">
      {{ error }}
      <button class="btn btn-sm btn-link" @click="loadData">重试</button>
    </div>

    <!-- 1. 风险与待办预警 -->
    <div v-if="summary?.riskItems?.length" class="risk-section mb-4">
      <h2 class="section-title text-danger">
        <span class="warning-icon">⚠️</span> 待办风险与阻滞预警 ({{ summary.riskItems.length }})
      </h2>
      <div class="risk-grid">
        <div
          v-for="item in summary.riskItems"
          :key="item.id"
          class="risk-card"
          :class="`risk-${item.severity}`"
        >
          <div class="risk-header">
            <span class="risk-badge" :class="`badge-${item.severity}`">
              {{ item.severity === 'high' ? '高风险' : item.severity === 'medium' ? '待处理' : '关注' }}
            </span>
            <span class="risk-count">{{ item.count }} 项</span>
          </div>
          <div class="risk-title">{{ item.title }}</div>
          <p class="risk-desc">{{ item.description }}</p>
          <router-link :to="item.linkUrl" class="btn btn-sm btn-outline-primary">立即处理</router-link>
        </div>
      </div>
    </div>

    <!-- 2. 5 大业务域核心指标卡片 -->
    <div class="metrics-grid mb-4">
      <!-- 需求与缺口 -->
      <div v-if="summary?.demandSummary" class="metric-card">
        <div class="metric-icon-wrap bg-blue">
          <span class="icon">📋</span>
        </div>
        <div class="metric-content">
          <div class="metric-label">合同需求与缺口</div>
          <div class="metric-main-value">
            <span :class="{ 'text-danger': summary.demandSummary.totalGapQuantity > 0 }">
              {{ summary.demandSummary.totalGapQuantity }}
            </span>
            <span class="metric-unit">台缺口</span>
          </div>
          <div class="metric-sub-info">
            总需求: {{ summary.demandSummary.totalContractDemand }} 台 |
            涉及 {{ summary.demandSummary.contractsWithGap }} 份合同
          </div>
        </div>
        <router-link to="/contracts" class="metric-link">去履约分配 &rarr;</router-link>
      </div>

      <!-- 采购与在途 -->
      <div v-if="summary?.procurementSummary" class="metric-card">
        <div class="metric-icon-wrap bg-orange">
          <span class="icon">🚢</span>
        </div>
        <div class="metric-content">
          <div class="metric-label">采购备货与在途</div>
          <div class="metric-main-value">
            <span>{{ summary.procurementSummary.activePoCount }}</span>
            <span class="metric-unit">单采购中</span>
          </div>
          <div class="metric-sub-info">
            在途批次: {{ summary.procurementSummary.inTransitBatchCount }} |
            <span :class="{ 'text-danger': summary.procurementSummary.deliveryRiskCount > 0 }">
              超期预警: {{ summary.procurementSummary.deliveryRiskCount }}
            </span>
          </div>
        </div>
        <router-link to="/purchase-orders" class="metric-link">采购管理 &rarr;</router-link>
      </div>

      <!-- 库存与品质 -->
      <div v-if="summary?.inventorySummary" class="metric-card">
        <div class="metric-icon-wrap bg-green">
          <span class="icon">📦</span>
        </div>
        <div class="metric-content">
          <div class="metric-label">库存实物与品质</div>
          <div class="metric-main-value">
            <span>{{ summary.inventorySummary.qualifiedItems }}</span>
            <span class="metric-unit">台合格在库</span>
          </div>
          <div class="metric-sub-info">
            待检: {{ summary.inventorySummary.pendingInspectionItems }} |
            报废: {{ summary.inventorySummary.scrapItems }} |
            数量批次: {{ summary.inventorySummary.totalBatches }}
          </div>
        </div>
        <router-link to="/inventory" class="metric-link">库存台账 &rarr;</router-link>
      </div>

      <!-- 交付与签收 -->
      <div v-if="summary?.deliverySummary" class="metric-card">
        <div class="metric-icon-wrap bg-purple">
          <span class="icon">🚚</span>
        </div>
        <div class="metric-content">
          <div class="metric-label">交付履行与签收</div>
          <div class="metric-main-value">
            <span>{{ summary.deliverySummary.pendingDispatchCount }}</span>
            <span class="metric-unit">单待发货</span>
          </div>
          <div class="metric-sub-info">
            配送在途: {{ summary.deliverySummary.inTransitDeliveryCount }} |
            已签收完成: {{ summary.deliverySummary.deliveredCount }}
          </div>
        </div>
        <router-link to="/deliveries" class="metric-link">交付单列表 &rarr;</router-link>
      </div>

      <!-- 落地成本核算 -->
      <div v-if="summary?.costSummary" class="metric-card">
        <div class="metric-icon-wrap bg-teal">
          <span class="icon">💰</span>
        </div>
        <div class="metric-content">
          <div class="metric-label">落地成本核算</div>
          <div class="metric-main-value">
            <span>{{ summary.costSummary.confirmedItemCount }}</span>
            <span class="metric-unit">台成本已确认</span>
          </div>
          <div class="metric-sub-info">
            待确认: {{ summary.costSummary.unconfirmedItemCount }} 台 |
            待分摊费用: {{ summary.costSummary.unallocatedComponentCount }} 项
          </div>
        </div>
        <router-link to="/inventory/returns-adjustments" class="metric-link">成本工作台 &rarr;</router-link>
      </div>
    </div>

    <!-- 3. 供应链核心功能快速通道 -->
    <div class="quick-nav-section">
      <h2 class="section-title">供应链快捷导航</h2>
      <div class="quick-nav-grid">
        <router-link v-if="summary?.procurementSummary" to="/suppliers" class="quick-nav-card">
          <div class="nav-title">🏢 供应商主数据</div>
          <div class="nav-desc">维护原厂、代理与货运服务商</div>
        </router-link>
        <router-link v-if="summary?.procurementSummary" to="/purchase-orders" class="quick-nav-card">
          <div class="nav-title">📝 采购订单与收货</div>
          <div class="nav-desc">外币汇率、分批到货与物流跟踪</div>
        </router-link>
        <router-link v-if="summary?.inventorySummary" to="/inventory" class="quick-nav-card">
          <div class="nav-title">🔍 序列号实物管理</div>
          <div class="nav-desc">实物身份、序列号纠正与保管状态</div>
        </router-link>
        <router-link v-if="summary?.inventorySummary" to="/inventory/movements" class="quick-nav-card">
          <div class="nav-title">📊 不可变库存流水</div>
          <div class="nav-desc">全生命周期出入库不可逆审计日志</div>
        </router-link>
        <router-link v-if="summary?.deliverySummary" to="/deliveries" class="quick-nav-card">
          <div class="nav-title">📦 销售交付与绑定</div>
          <div class="nav-desc">合同发货、客户签收与设备台账绑定</div>
        </router-link>
        <router-link v-if="summary?.costSummary || summary?.inventorySummary" to="/inventory/returns-adjustments" class="quick-nav-card">
          <div class="nav-title">⚙️ 退回、调整与成本核算</div>
          <div class="nav-desc">销售退回待检、采购退货、管理员调整与多版本落地成本分摊</div>
        </router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import type { SupplyChainDashboardSummary } from '@ruiding/shared';
import { fetchSupplyChainDashboard } from '../../api/supply-dashboard';

const loading = ref(false);
const error = ref<string | null>(null);
const summary = ref<SupplyChainDashboardSummary | null>(null);

async function loadData() {
  loading.value = true;
  error.value = null;
  try {
    const res = await fetchSupplyChainDashboard();
    summary.value = res;
  } catch (err: any) {
    error.value = err?.message || '获取供应链看板数据失败';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  loadData();
});
</script>

<style scoped>
.supply-dashboard-page {
  padding: 24px;
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
}

.page-header h1 {
  font-size: 24px;
  font-weight: 700;
  margin: 0 0 6px 0;
  color: #1a202c;
}

.subtitle {
  color: #718096;
  margin: 0;
  font-size: 14px;
}

.section-title {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 16px;
  color: #2d3748;
}

.risk-section {
  background: #fff5f5;
  border: 1px solid #fed7d7;
  border-radius: 8px;
  padding: 20px;
}

.risk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 16px;
}

.risk-card {
  background: #fff;
  border-radius: 6px;
  padding: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  display: flex;
  flex-direction: column;
}

.risk-card.risk-high {
  border-left: 4px solid #e53e3e;
}

.risk-card.risk-medium {
  border-left: 4px solid #dd6b20;
}

.risk-card.risk-low {
  border-left: 4px solid #3182ce;
}

.risk-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.risk-badge {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 600;
}

.badge-high {
  background: #fed7d7;
  color: #9b2c2c;
}

.badge-medium {
  background: #feebc8;
  color: #7b341e;
}

.badge-low {
  background: #bee3f8;
  color: #2c5282;
}

.risk-count {
  font-size: 13px;
  font-weight: 600;
  color: #4a5568;
}

.risk-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 6px;
  color: #2d3748;
}

.risk-desc {
  font-size: 13px;
  color: #718096;
  margin: 0 0 12px 0;
  flex: 1;
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 16px;
}

.metric-card {
  background: #fff;
  border-radius: 8px;
  padding: 20px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  position: relative;
}

.metric-icon-wrap {
  width: 44px;
  height: 44px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  margin-bottom: 12px;
}

.bg-blue { background: #ebf8ff; }
.bg-orange { background: #fffaf0; }
.bg-green { background: #f0fff4; }
.bg-purple { background: #faf5ff; }
.bg-teal { background: #e6fffa; }

.metric-label {
  font-size: 13px;
  color: #718096;
  margin-bottom: 4px;
}

.metric-main-value {
  font-size: 28px;
  font-weight: 700;
  color: #1a202c;
  line-height: 1.2;
}

.metric-unit {
  font-size: 13px;
  font-weight: 400;
  color: #718096;
  margin-left: 4px;
}

.metric-sub-info {
  font-size: 12px;
  color: #718096;
  margin-top: 8px;
  margin-bottom: 16px;
}

.metric-link {
  font-size: 13px;
  color: #3182ce;
  text-decoration: none;
  font-weight: 600;
  margin-top: auto;
}

.metric-link:hover {
  text-decoration: underline;
}

.quick-nav-section {
  background: #fff;
  border-radius: 8px;
  padding: 24px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.quick-nav-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 16px;
}

.quick-nav-card {
  padding: 16px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  text-decoration: none;
  transition: all 0.2s;
}

.quick-nav-card:hover {
  border-color: #3182ce;
  background: #f7fafc;
}

.nav-title {
  font-size: 14px;
  font-weight: 600;
  color: #2d3748;
  margin-bottom: 4px;
}

.nav-desc {
  font-size: 12px;
  color: #718096;
}
</style>
