<script setup lang="ts">
import {
  Bell,
  Box,
  Calendar,
  CollectionTag,
  Document,
  FolderOpened,
  House,
  Money,
  Monitor,
  OfficeBuilding,
  Service,
  Tickets,
  TrendCharts,
  User,
  UserFilled,
  Van,
  Goods,
  ShoppingBag,
  Operation,
  DataAnalysis,
} from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { prefetchRoute } from '../lib/prefetch';
import { useAuthStore } from '../stores/auth';

defineProps<{
  activeMenu: string;
  unreadCount?: number;
}>();

const emit = defineEmits<{
  navigate: [];
}>();

const auth = useAuthStore();
const router = useRouter();

function onSelect() {
  emit('navigate');
}

function prefetchPath(path: string) {
  prefetchRoute(router, path);
}
</script>

<template>
  <el-menu router :default-active="activeMenu" class="side-menu" @select="onSelect">
    <el-menu-item-group title="工作台">
      <el-menu-item index="/" title="首页" @mouseenter="prefetchPath('/')">
        <el-icon><House /></el-icon>
        <template #title><span class="aside-label">首页</span></template>
      </el-menu-item>
      <el-menu-item
        index="/notifications"
        title="通知"
        :class="{ 'menu-notify-item': !!unreadCount }"
        @mouseenter="prefetchPath('/notifications')"
      >
        <el-icon><Bell /></el-icon>
        <template #title>
          <span class="aside-label menu-notify-row">
            <span>通知</span>
            <span v-if="unreadCount" class="menu-notify-count">{{
              unreadCount > 99 ? '99+' : unreadCount
            }}</span>
          </span>
        </template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group
      v-if="auth.canView('customer_map') || auth.canView('research') || auth.canView('opportunity')"
      title="客户与商机"
    >
      <el-menu-item
        v-if="auth.canView('customer_map')"
        index="/customer-map"
        title="客户地图"
        @mouseenter="prefetchPath('/customer-map')"
      >
        <el-icon><OfficeBuilding /></el-icon>
        <template #title><span class="aside-label">客户地图</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('customer_map')"
        index="/contacts"
        title="联系人"
        @mouseenter="prefetchPath('/contacts')"
      >
        <el-icon><User /></el-icon>
        <template #title><span class="aside-label">联系人</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('opportunity') || auth.canView('research')"
        index="/opportunities"
        title="销售机会"
        @mouseenter="prefetchPath('/opportunities')"
      >
        <el-icon><TrendCharts /></el-icon>
        <template #title><span class="aside-label">销售机会</span></template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group
      v-if="auth.canView('work') || auth.canView('contract') || auth.canView('payment')"
      title="跟进与交易"
    >
      <el-menu-item
        v-if="auth.canView('work')"
        index="/workbench"
        title="跟进与待办"
        @mouseenter="prefetchPath('/workbench')"
      >
        <el-icon><Calendar /></el-icon>
        <template #title><span class="aside-label">跟进与待办</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('contract')"
        index="/contracts"
        title="合同"
        @mouseenter="prefetchPath('/contracts')"
      >
        <el-icon><Document /></el-icon>
        <template #title><span class="aside-label">合同</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('payment')"
        index="/payments"
        title="应收货款"
        @mouseenter="prefetchPath('/payments')"
      >
        <el-icon><Money /></el-icon>
        <template #title><span class="aside-label">应收货款</span></template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group v-if="auth.canView('asset') || auth.canView('service')" title="设备与服务">
      <el-menu-item
        v-if="auth.canView('asset')"
        index="/assets"
        title="设备台账"
        @mouseenter="prefetchPath('/assets')"
      >
        <el-icon><Monitor /></el-icon>
        <template #title><span class="aside-label">设备台账</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('service')"
        index="/service-cases"
        title="售后中心"
        @mouseenter="prefetchPath('/service-cases')"
      >
        <el-icon><Service /></el-icon>
        <template #title><span class="aside-label">售后中心</span></template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group
      v-if="auth.canView('procurement') || auth.canView('inventory') || auth.canView('delivery')"
      title="供应链与履约"
    >
      <el-menu-item
        index="/supply-chain/dashboard"
        title="供应链综合看板"
        @mouseenter="prefetchPath('/supply-chain/dashboard')"
      >
        <el-icon><DataAnalysis /></el-icon>
        <template #title><span class="aside-label">供应链看板</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('procurement')"
        index="/suppliers"
        title="供应商管理"
        @mouseenter="prefetchPath('/suppliers')"
      >
        <el-icon><Goods /></el-icon>
        <template #title><span class="aside-label">供应商</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('procurement')"
        index="/purchase-orders"
        title="采购订单管理"
        @mouseenter="prefetchPath('/purchase-orders')"
      >
        <el-icon><ShoppingBag /></el-icon>
        <template #title><span class="aside-label">采购管理</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('inventory')"
        index="/inventory"
        title="库存实物与批次"
        @mouseenter="prefetchPath('/inventory')"
      >
        <el-icon><Box /></el-icon>
        <template #title><span class="aside-label">库存台账</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('inventory')"
        index="/inventory/movements"
        title="库存变动流水"
        @mouseenter="prefetchPath('/inventory/movements')"
      >
        <el-icon><Tickets /></el-icon>
        <template #title><span class="aside-label">库存流水</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('delivery')"
        index="/deliveries"
        title="交付单与履约"
        @mouseenter="prefetchPath('/deliveries')"
      >
        <el-icon><Van /></el-icon>
        <template #title><span class="aside-label">交付履约</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('inventory') || auth.canView('delivery')"
        index="/inventory/returns-adjustments"
        title="退回、调整与成本"
        @mouseenter="prefetchPath('/inventory/returns-adjustments')"
      >
        <el-icon><Operation /></el-icon>
        <template #title><span class="aside-label">退回与调整</span></template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group title="知识与产品">
      <el-menu-item
        index="/system/topics"
        title="研究方向"
        @mouseenter="prefetchPath('/system/topics')"
      >
        <el-icon><CollectionTag /></el-icon>
        <template #title><span class="aside-label">研究方向</span></template>
      </el-menu-item>
      <el-menu-item
        index="/system/products"
        title="产品型号"
        @mouseenter="prefetchPath('/system/products')"
      >
        <el-icon><Box /></el-icon>
        <template #title><span class="aside-label">产品型号</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.canView('contract') && auth.canViewContractField('canViewAmount')"
        index="/system/pricing-analysis"
        title="价格分析"
        @mouseenter="prefetchPath('/system/pricing-analysis')"
      >
        <el-icon><TrendCharts /></el-icon>
        <template #title><span class="aside-label">价格分析</span></template>
      </el-menu-item>
    </el-menu-item-group>
    <el-menu-item-group v-if="auth.isAdmin" title="系统管理">
      <el-menu-item
        v-if="auth.isAdmin"
        index="/system/accounts"
        title="账号管理"
        @mouseenter="prefetchPath('/system/accounts')"
      >
        <el-icon><UserFilled /></el-icon>
        <template #title><span class="aside-label">账号管理</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.isAdmin"
        index="/system/audit"
        title="操作记录"
        @mouseenter="prefetchPath('/system/audit')"
      >
        <el-icon><Tickets /></el-icon>
        <template #title><span class="aside-label">操作记录</span></template>
      </el-menu-item>
      <el-menu-item
        v-if="auth.isAdmin"
        index="/system/archive"
        title="归档中心"
        @mouseenter="prefetchPath('/system/archive')"
      >
        <el-icon><FolderOpened /></el-icon>
        <template #title><span class="aside-label">归档中心</span></template>
      </el-menu-item>
    </el-menu-item-group>
  </el-menu>
</template>
