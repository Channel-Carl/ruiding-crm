import {
  ERROR_CODES,
  feedbackTraceEventSchema,
  type FeedbackDiagnostics,
  type FeedbackTraceEvent,
  type TRACE_PAGES,
  type TRACE_ACTION_LABELS,
} from '@ruiding/shared';

type PageKind = (typeof TRACE_PAGES)[number];
type Action = keyof typeof TRACE_ACTION_LABELS;
let accountId: number | null = null;
let enabled = false;
let events: FeedbackTraceEvent[] = [];
let entry: FeedbackDiagnostics | undefined;
export function setTraceAccount(id: number | null) {
  if (id !== accountId) {
    events = [];
    entry = undefined;
  }
  accountId = id;
  enabled = id !== null;
}
export function recordTrace(event: FeedbackTraceEvent) {
  if (!enabled || !accountId) return;
  // Reconstruct with the strict shared schema rather than spreading arbitrary objects.
  events.push(feedbackTraceEventSchema.parse(event));
  events = events.slice(-15);
}
export function traceSnapshot(): FeedbackDiagnostics {
  return structuredClone(entry ?? { events });
}
const ROUTE_PAGES: Record<string, PageKind> = {
  home: 'home',
  'customer-map': 'customer',
  contacts: 'contact',
  opportunities: 'opportunity',
  'opportunity-detail': 'opportunity',
  workbench: 'work',
  contracts: 'contract',
  'contract-detail': 'contract',
  'payments-ledger': 'payment',
  'monthly-profit': 'profit',
  'profit-contribution': 'profit',
  'customer-rfm': 'profit',
  assets: 'asset',
  'asset-detail': 'asset',
  'service-cases': 'service',
  'service-case-detail': 'service',
  suppliers: 'supplier',
  'supplier-detail': 'supplier',
  'purchase-orders': 'purchase',
  'purchase-order-detail': 'purchase',
  'inventory-list': 'inventory',
  'inventory-item-detail': 'inventory',
  'inventory-movements': 'inventory',
  'inventory-opening-balances': 'inventory',
  deliveries: 'delivery',
  'delivery-detail': 'delivery',
  notifications: 'notification',
  accounts: 'system',
  'ui-settings': 'system',
  'data-export': 'system',
  audit: 'system',
  'archive-center': 'system',
  products: 'system',
  topics: 'system',
  'pricing-analysis': 'system',
  'release-notes': 'system',
  feedback: 'feedback',
};
export function traceRoute(name: unknown) {
  if (typeof name !== 'string' || ['login', 'setup', 'change-password'].includes(name)) {
    enabled = false;
    return;
  }
  enabled = accountId !== null;
  if (name === 'feedback') {
    entry ??= structuredClone({ events });
    return;
  }
  entry = undefined;
  recordTrace({ kind: 'page', page: ROUTE_PAGES[name] ?? 'other', at: new Date().toISOString() });
}
const ENDPOINTS: Record<string, PageKind> = {
  'organization-units': 'customer',
  contacts: 'contact',
  opportunities: 'opportunity',
  activities: 'work',
  tasks: 'work',
  contracts: 'contract',
  'payment-receipts': 'payment',
  'payment-installments': 'payment',
  payments: 'payment',
  assets: 'asset',
  'service-cases': 'service',
  suppliers: 'supplier',
  'purchase-orders': 'purchase',
  'goods-receipts': 'purchase',
  inventory: 'inventory',
  'inventory-items': 'inventory',
  'delivery-orders': 'delivery',
  notifications: 'notification',
  system: 'system',
};
function endpoint(path: string) {
  const clean = path.split(/[?#]/, 1)[0] ?? '';
  const parts = clean.split('/');
  const skip =
    !clean.startsWith('/api/v1/') ||
    ['auth', 'setup'].includes(parts[3] ?? '') ||
    /^\/api\/v1\/system\/(feedback|releases)(\/|$)/.test(clean);
  return { clean, page: ENDPOINTS[parts[3] ?? ''] ?? 'other', skip };
}
export function traceRequest(path: string, method: string) {
  const { clean, page, skip } = endpoint(path);
  if (skip || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
  let action: Action | undefined;
  if (/\/system\/audit-logs\/\d+\/undo$/.test(clean)) action = 'audit.undo';
  else if (/\/contracts\/\d+\/sign$/.test(clean)) action = 'contract.sign';
  else if (/\/contracts\/\d+\/complete$/.test(clean)) action = 'contract.complete';
  else if (/\/goods-receipts\/\d+\/confirm$/.test(clean)) action = 'purchase.receive';
  else if (/\/delivery-orders\/\d+\/(ship|dispatch)$/.test(clean)) action = 'delivery.ship';
  else {
    const actions: Partial<Record<PageKind, Action>> = {
      customer: 'customer.write',
      contact: 'contact.write',
      opportunity: 'opportunity.write',
      work: 'work.write',
      contract: 'contract.write',
      payment: 'payment.write',
      asset: 'asset.write',
      service: 'service.write',
      purchase: 'purchase.write',
      delivery: 'delivery.write',
      inventory: 'inventory.write',
      system: 'system.write',
    };
    action = actions[page];
  }
  if (action) recordTrace({ kind: 'action', action, at: new Date().toISOString() });
}
export function traceApiError(
  path: string,
  method: string,
  status: number,
  code?: unknown,
  requestId?: unknown,
) {
  const { page, skip } = endpoint(path);
  if (skip || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
  recordTrace({
    kind: 'api_error',
    at: new Date().toISOString(),
    endpoint: page,
    method: method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    status,
    ...(typeof code === 'string' && ERROR_CODES.includes(code as (typeof ERROR_CODES)[number])
      ? { errorCode: code as (typeof ERROR_CODES)[number] }
      : {}),
    ...(typeof requestId === 'string' &&
    requestId !== 'req_unknown' &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(requestId)
      ? { requestId }
      : {}),
  });
}
