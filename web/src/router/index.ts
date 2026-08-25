import { createRouter, createWebHistory } from 'vue-router';
import type { AccountPublic } from '@ruiding/shared';
import { useAuthStore } from '../stores/auth';
import AppLayout from '../layouts/AppLayout.vue';
import FoundationHomePage from '../modules/foundation/FoundationHomePage.vue';
import SetupPage from '../modules/auth/SetupPage.vue';
import LoginPage from '../modules/auth/LoginPage.vue';
import ChangePasswordPage from '../modules/auth/ChangePasswordPage.vue';
import AccountsPage from '../modules/system/AccountsPage.vue';
import ProductsPage from '../modules/system/ProductsPage.vue';
import TopicsPage from '../modules/system/TopicsPage.vue';
import OrganizationMapPage from '../modules/organization/OrganizationMapPage.vue';
import ContactsPage from '../modules/contact/ContactsPage.vue';
import DataQualityPage from '../modules/foundation/DataQualityPage.vue';
import AuditLogsPage from '../modules/system/AuditLogsPage.vue';
import ResearchProjectsPage from '../modules/research/ResearchProjectsPage.vue';
import ResearchProjectDetailPage from '../modules/research/ResearchProjectDetailPage.vue';
import ProcurementNeedsPage from '../modules/research/ProcurementNeedsPage.vue';
import ProcurementNeedDetailPage from '../modules/research/ProcurementNeedDetailPage.vue';
import OpportunitiesPipelinePage from '../modules/opportunity/OpportunitiesPipelinePage.vue';
import OpportunityDetailPage from '../modules/opportunity/OpportunityDetailPage.vue';
import WorkbenchPage from '../modules/work/WorkbenchPage.vue';
import ContractsPage from '../modules/contract/ContractsPage.vue';
import ContractDetailPage from '../modules/contract/ContractDetailPage.vue';
import PaymentsLedgerPage from '../modules/contract/PaymentsLedgerPage.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/setup', name: 'setup', component: SetupPage, meta: { public: true } },
    { path: '/login', name: 'login', component: LoginPage, meta: { public: true } },
    { path: '/change-password', name: 'change-password', component: ChangePasswordPage, meta: { auth: true } },
    {
      path: '/',
      component: AppLayout,
      meta: { auth: true },
      children: [
        { path: '', name: 'home', component: FoundationHomePage },
        { path: 'system/accounts', name: 'accounts', component: AccountsPage, meta: { module: 'system' } },
        { path: 'system/products', name: 'products', component: ProductsPage },
        { path: 'system/topics', name: 'topics', component: TopicsPage },
        { path: 'customer-map', name: 'customer-map', component: OrganizationMapPage, meta: { module: 'customer_map' } },
        { path: 'contacts', name: 'contacts', component: ContactsPage, meta: { module: 'customer_map' } },
        { path: 'data-quality', name: 'data-quality', component: DataQualityPage, meta: { module: 'customer_map' } },
        { path: 'research/projects', name: 'research-projects', component: ResearchProjectsPage, meta: { module: 'research' } },
        { path: 'research/projects/:id', name: 'research-project-detail', component: ResearchProjectDetailPage, meta: { module: 'research' } },
        { path: 'research/needs', name: 'procurement-needs', component: ProcurementNeedsPage, meta: { module: 'research' } },
        { path: 'research/needs/:id', name: 'procurement-need-detail', component: ProcurementNeedDetailPage, meta: { module: 'research' } },
        { path: 'opportunities', name: 'opportunities-pipeline', component: OpportunitiesPipelinePage, meta: { module: 'opportunity' } },
        { path: 'opportunities/:id', name: 'opportunity-detail', component: OpportunityDetailPage, meta: { module: 'opportunity' } },
        { path: 'workbench', name: 'workbench', component: WorkbenchPage, meta: { module: 'work' } },
        { path: 'contracts', name: 'contracts', component: ContractsPage, meta: { module: 'contract' } },
        { path: 'contracts/:id', name: 'contract-detail', component: ContractDetailPage, meta: { module: 'contract' } },
        { path: 'payments', name: 'payments-ledger', component: PaymentsLedgerPage, meta: { module: 'contract' } },
        { path: 'system/audit', name: 'audit', component: AuditLogsPage, meta: { module: 'system' } },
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
