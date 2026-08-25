import { createRouter, createWebHistory } from 'vue-router';
import type { AccountPublic } from '@ruiding/shared';
import { useAuthStore } from '../stores/auth';
import AppLayout from '../layouts/AppLayout.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/setup',
      name: 'setup',
      component: () => import('../modules/auth/SetupPage.vue'),
      meta: { public: true },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('../modules/auth/LoginPage.vue'),
      meta: { public: true },
    },
    {
      path: '/change-password',
      name: 'change-password',
      component: () => import('../modules/auth/ChangePasswordPage.vue'),
      meta: { auth: true },
    },
    {
      path: '/',
      component: AppLayout,
      meta: { auth: true },
      children: [
        { path: '', name: 'home', component: () => import('../modules/foundation/FoundationHomePage.vue') },
        {
          path: 'system/accounts',
          name: 'accounts',
          component: () => import('../modules/system/AccountsPage.vue'),
          meta: { module: 'system' },
        },
        { path: 'system/products', name: 'products', component: () => import('../modules/system/ProductsPage.vue') },
        { path: 'system/topics', name: 'topics', component: () => import('../modules/system/TopicsPage.vue') },
        {
          path: 'customer-map',
          name: 'customer-map',
          component: () => import('../modules/organization/OrganizationMapPage.vue'),
          meta: { module: 'customer_map' },
        },
        {
          path: 'contacts',
          name: 'contacts',
          component: () => import('../modules/contact/ContactsPage.vue'),
          meta: { module: 'customer_map' },
        },
        {
          path: 'data-quality',
          name: 'data-quality',
          component: () => import('../modules/foundation/DataQualityPage.vue'),
          meta: { module: 'customer_map' },
        },
        {
          path: 'research/projects',
          name: 'research-projects',
          component: () => import('../modules/research/ResearchProjectsPage.vue'),
          meta: { module: 'research' },
        },
        {
          path: 'research/projects/:id',
          name: 'research-project-detail',
          component: () => import('../modules/research/ResearchProjectDetailPage.vue'),
          meta: { module: 'research' },
        },
        {
          path: 'research/needs',
          name: 'procurement-needs',
          component: () => import('../modules/research/ProcurementNeedsPage.vue'),
          meta: { module: 'research' },
        },
        {
          path: 'research/needs/:id',
          name: 'procurement-need-detail',
          component: () => import('../modules/research/ProcurementNeedDetailPage.vue'),
          meta: { module: 'research' },
        },
        {
          path: 'opportunities',
          name: 'opportunities-pipeline',
          component: () => import('../modules/opportunity/OpportunitiesPipelinePage.vue'),
          meta: { module: 'opportunity' },
        },
        {
          path: 'opportunities/:id',
          name: 'opportunity-detail',
          component: () => import('../modules/opportunity/OpportunityDetailPage.vue'),
          meta: { module: 'opportunity' },
        },
        {
          path: 'workbench',
          name: 'workbench',
          component: () => import('../modules/work/WorkbenchPage.vue'),
          meta: { module: 'work' },
        },
        {
          path: 'contracts',
          name: 'contracts',
          component: () => import('../modules/contract/ContractsPage.vue'),
          meta: { module: 'contract' },
        },
        {
          path: 'contracts/:id',
          name: 'contract-detail',
          component: () => import('../modules/contract/ContractDetailPage.vue'),
          meta: { module: 'contract' },
        },
        {
          path: 'payments',
          name: 'payments-ledger',
          component: () => import('../modules/contract/PaymentsLedgerPage.vue'),
          meta: { module: 'contract' },
        },
        {
          path: 'assets',
          name: 'assets',
          component: () => import('../modules/asset/AssetsPage.vue'),
          meta: { module: 'asset' },
        },
        {
          path: 'assets/:id',
          name: 'asset-detail',
          component: () => import('../modules/asset/AssetDetailPage.vue'),
          meta: { module: 'asset' },
        },
        {
          path: 'service-cases',
          name: 'service-cases',
          component: () => import('../modules/service/ServiceCasesPage.vue'),
          meta: { module: 'service' },
        },
        {
          path: 'service-cases/:id',
          name: 'service-case-detail',
          component: () => import('../modules/service/ServiceCaseDetailPage.vue'),
          meta: { module: 'service' },
        },
        {
          path: 'notifications',
          name: 'notifications',
          component: () => import('../modules/notification/NotificationsPage.vue'),
        },
        {
          path: 'system/audit',
          name: 'audit',
          component: () => import('../modules/system/AuditLogsPage.vue'),
          meta: { module: 'system' },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.loaded) {
    await auth.hydrate();
  }
  if (to.meta.public) {
    return true;
  }
  if (!auth.account) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if (auth.mustChangePassword && to.name !== 'change-password') {
    return { path: '/change-password' };
  }
  if (to.meta.module && !auth.canView(to.meta.module as AccountPublic['permissions'][number]['module'])) {
    return { path: '/' };
  }
  return true;
});
