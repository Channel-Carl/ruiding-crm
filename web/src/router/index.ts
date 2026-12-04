import { nextTick } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import type { AccountPublic } from '@ruiding/shared';
import { useAuthStore } from '../stores/auth';
import { prefetchRoute } from '../lib/prefetch';
import { traceRoute } from '../lib/feedback-trace';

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
      component: () => import('../layouts/AppLayout.vue'),
      meta: { auth: true },
      children: [
        {
          path: 'system/releases',
          name: 'release-notes',
          component: () => import('../modules/system/ReleaseNotesPage.vue'),
        },
        {
          path: 'system/feedback',
          name: 'feedback',
          component: () => import('../modules/system/FeedbackPage.vue'),
        },
        {
          path: '',
          name: 'home',
          component: () => import('../modules/foundation/FoundationHomePage.vue'),
        },
        {
          path: 'system/ui',
          name: 'ui-settings',
          component: () => import('../modules/system/UiSettingsPage.vue'),
        },
        {
          path: 'system/data-export',
          name: 'data-export',
          component: () => import('../modules/system/DataExportPage.vue'),
          meta: { admin: true },
        },
        {
          path: 'system/accounts',
          name: 'accounts',
          component: () => import('../modules/system/AccountsPage.vue'),
          meta: { admin: true },
        },
        {
          path: 'system/archive',
          name: 'archive-center',
          component: () => import('../modules/system/ArchiveCenterPage.vue'),
          meta: { admin: true },
        },
        {
          path: 'system/products',
          name: 'products',
          component: () => import('../modules/system/ProductsPage.vue'),
        },
        {
          path: 'system/pricing-analysis',
          name: 'pricing-analysis',
          component: () => import('../modules/system/PricingAnalysisPage.vue'),
          beforeEnter: () => useAuthStore().pricingAnalysisAccess.any || { path: '/' },
        },
        {
          path: 'system/topics',
          name: 'topics',
          component: () => import('../modules/system/TopicsPage.vue'),
        },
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
          path: 'research/projects',
          redirect: '/opportunities',
        },
        {
          path: 'research/projects/:id',
          name: 'legacy-research-project',
          component: () => import('../modules/research/ResearchRedirectPage.vue'),
        },
        {
          path: 'research/needs',
          redirect: '/opportunities',
        },
        {
          path: 'research/needs/:id',
          name: 'legacy-procurement-need',
          component: () => import('../modules/research/ResearchRedirectPage.vue'),
        },
        {
          path: 'acquisition',
          name: 'acquisition',
          component: () => import('../modules/acquisition/AcquisitionPage.vue'),
          meta: { module: ['opportunity', 'research'] },
        },
        {
          path: 'opportunities',
          name: 'opportunities',
          component: () => import('../modules/opportunity/OpportunitiesPage.vue'),
          // slice-06 §2.4: opportunity or legacy research permission both grant access.
          meta: { module: ['opportunity', 'research'] },
        },
        {
          path: 'opportunities/:id',
          name: 'opportunity-detail',
          component: () => import('../modules/opportunity/OpportunityDetailPage.vue'),
          meta: { module: ['opportunity', 'research'] },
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
          meta: { module: 'payment' },
        },
        {
          path: 'monthly-profit',
          name: 'monthly-profit',
          component: () => import('../modules/contract/MonthlyProfitPage.vue'),
          meta: { module: 'monthly_profit' },
        },
        {
          path: 'profit-contribution',
          name: 'profit-contribution',
          component: () => import('../modules/contract/ProfitContributionPage.vue'),
          meta: { module: 'monthly_profit' },
        },
        {
          path: 'customer-rfm',
          name: 'customer-rfm',
          component: () => import('../modules/contract/CustomerRfmPage.vue'),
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
          meta: { admin: true },
        },
        {
          path: 'suppliers',
          name: 'suppliers',
          component: () => import('../modules/procurement/SuppliersPage.vue'),
          meta: { module: 'procurement' },
        },
        {
          path: 'suppliers/:id',
          name: 'supplier-detail',
          component: () => import('../modules/procurement/SupplierDetailPage.vue'),
          meta: { module: 'procurement' },
        },
        {
          path: 'purchase-orders',
          name: 'purchase-orders',
          component: () => import('../modules/procurement/PurchaseOrderListPage.vue'),
          meta: { module: 'procurement' },
        },
        {
          path: 'purchase-orders/:id',
          name: 'purchase-order-detail',
          component: () => import('../modules/procurement/PurchaseOrderDetailPage.vue'),
          meta: { module: 'procurement' },
        },
        {
          path: 'inventory',
          name: 'inventory-list',
          component: () => import('../modules/inventory/InventoryListPage.vue'),
          meta: { module: 'inventory' },
        },
        {
          path: 'inventory-aging',
          name: 'inventory-aging',
          component: () => import('../modules/inventory/InventoryAgingPage.vue'),
          meta: { module: 'inventory' },
        },
        {
          path: 'inventory/items/:id',
          name: 'inventory-item-detail',
          component: () => import('../modules/inventory/InventoryItemDetailPage.vue'),
          meta: { module: 'inventory' },
        },
        {
          path: 'inventory/movements',
          name: 'inventory-movements',
          component: () => import('../modules/inventory/InventoryMovementsPage.vue'),
          meta: { module: 'inventory' },
        },
        {
          path: 'inventory/opening-balances',
          name: 'inventory-opening-balances',
          component: () => import('../modules/inventory/OpeningBalancesPage.vue'),
          meta: { module: 'inventory' },
        },
        {
          path: 'deliveries',
          name: 'deliveries',
          component: () => import('../modules/delivery/DeliveryListPage.vue'),
          meta: { module: 'delivery' },
        },
        {
          path: 'deliveries/:id',
          name: 'delivery-detail',
          component: () => import('../modules/delivery/DeliveryDetailPage.vue'),
          meta: { module: 'delivery' },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.afterEach((to, _from, failure) => {
  if (!failure) traceRoute(to.name);
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  // Rendering a public form must not wait on a private /auth/me request.
  if (to.meta.public) return true;
  if (!auth.loaded) {
    await auth.hydrate();
  }
  if (!auth.account) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if (auth.mustChangePassword && to.name !== 'change-password') {
    return { path: '/change-password' };
  }
  if (to.meta.admin && !auth.isAdmin) {
    return { path: '/' };
  }
  if (Array.isArray(to.meta.module)) {
    const allowed = to.meta.module.some((moduleName) =>
      auth.canView(moduleName as AccountPublic['permissions'][number]['module']),
    );
    if (!allowed) {
      return { path: '/' };
    }
  } else if (
    to.meta.module &&
    !auth.canView(to.meta.module as AccountPublic['permissions'][number]['module'])
  ) {
    return { path: '/' };
  }
  prefetchRoute(router, to.path);
  return true;
});

router.beforeResolve((to, from) => {
  if (
    typeof document !== 'undefined' &&
    'startViewTransition' in document &&
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches &&
    from.matched.length > 0 &&
    to.path !== from.path
  ) {
    return new Promise<boolean>((resolve) => {
      try {
        (document as any).startViewTransition(async () => {
          resolve(true);
          await nextTick();
        });
      } catch {
        resolve(true);
      }
    });
  }
  return true;
});
