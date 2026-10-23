/** Local synthetic loading benchmark. Never connects to a deployed API or real database.
 * node tests/browser/performance-loading.mjs --baseline <dist> --current <dist> --runs 3
 * HTTP API fixtures, rather than Playwright routing, preserve the browser's real HTTP cache.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, values) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), values[index + 1]]);
  return pairs;
}, []));
if (!args.baseline) throw new Error('Required: --baseline <dist>; optional: --current <dist> --runs 3 --out <directory>');
const runs = Number(args.runs ?? 3);
assert(Number.isInteger(runs) && runs >= 1 && runs <= 10);
const output = resolve(args.out ?? 'output/playwright/performance-20261022');
mkdirSync(output, { recursive: true });
const network = {
  latencyMs: Number(args.latency ?? 150), downloadBytesPerSecond: 200_000,
  uploadBytesPerSecond: 100_000, mockAuthServerDelayMs: 900, mockOtherApiServerDelayMs: 100,
};
const account = {
  id: 990001, username: 'synthetic-performance', displayName: '合成性能账号', isAdmin: true,
  isActive: true, mustChangePassword: false, permissions: [], rowVersion: 1,
  lastLoginAt: null, createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
  contractFieldPermissions: { canViewAmount: true, canViewActualAmount: true, canViewBuyer: true, canViewPaymentStatus: true },
};
const card = { value: 2, previousValue: 1, deltaPct: 100 };
const contract = {
  id: 990001, contractNo: 'RD261022001', title: '合成性能合同', status: 'performing',
  amountCents: 100000, actualAmountCents: 100000, receivedCents: 50000, receivedPct: 50,
  buyerName: '合成买方', endUserName: '合成实验室', endUserOrganizationId: 990001,
  opportunityTitle: null, opportunityExtraCount: 0, warrantyEnd: null, ownerName: '合成负责人',
  ownerAccountId: 990001, signDate: '2026-10-22', archivedAt: null, rowVersion: 1,
  createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
};
function fixture(path) {
  if (path === '/api/v1/setup/status') return { needsSetup: false };
  if (path === '/api/v1/notifications/unread-count') return { count: 0 };
  if (path === '/api/v1/dashboard/summary') return {
    generatedAt: '2026-10-22T00:00:00.000Z', asOf: '2026-10-22', timezone: 'Asia/Shanghai',
    widgets: Object.fromEntries(['homeActiveAmount', 'homeActiveCount', 'homeSignedAmount', 'homeAvgContractValue', 'myTasksToday', 'myTasksOverdue'].map((key) => [key, { value: 100000, count: 2, previousValue: 90000, deltaPct: 10, drillDown: {} }])),
    funnel: [{ key: 'tracking_active', label: '跟进中', count: 2, amountCents: 100000, drillDown: {} }],
    provinces: [], keyOrganizationRanking: [], warrantyPreview: [], paymentPreview: [],
  };
  if (path === '/api/v1/activities' || path === '/api/v1/tasks') return { items: [], total: 0, page: 1, pageSize: 20 };
  if (path === '/api/v1/contracts') return { items: [contract], total: 1, page: 1, pageSize: 20 };
  if (path === '/api/v1/contracts/stats') return { asOf: '2026-10-22', total: card, performing: card, monthSignedCents: card, yearSignedActualCents: 100000, warrantyExpiringCount: 0 };
  if (path === '/api/v1/account-options') return [{ id: account.id, displayName: account.displayName }];
  if (path === '/api/v1/research-topics/tree') return [];
  if (path === '/api/v1/products') return { items: [], total: 0, page: 1, pageSize: 100 };
  throw new Error(`Unmocked API: ${path}`);
}

function filesIn(root) {
  const result = new Map();
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        const body = readFileSync(path);
        result.set(`/${relative(root, path).replaceAll('\\', '/')}`, { body, gzip: gzipSync(body) });
      }
    }
  }
  walk(root);
  assert(result.has('/index.html'), `Missing built index.html: ${root}`);
  return result;
}
async function startServer(root) {
  // Snapshot before testing so a later unrelated build cannot change the measured assets.
  const files = filesIn(root);
  const dialogAssets = [...files].filter(([name, file]) => name.endsWith('.js') && /__name:\s*["']GlobalRelationsDialog["']/.test(file.body.toString())).map(([name]) => name);
  const failures = [];
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = createServer(async (req, res) => {
    try {
      // Match the app's deployed _headers, including blocking injected external scripts.
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      if (pathname.startsWith('/api/')) {
        const auth = pathname === '/api/v1/auth/me';
        await delay(auth ? network.mockAuthServerDelayMs : network.mockOtherApiServerDelayMs);
        const signedIn = (req.headers.cookie ?? '').split(';').some((part) => part.trim() === 'perf-auth=1');
        const denied = auth && !signedIn;
        const data = auth ? account : fixture(pathname);
        const body = Buffer.from(JSON.stringify(denied
          ? { error: { code: 'UNAUTHENTICATED', message: '合成匿名会话' }, requestId: 'synthetic-performance' }
          : { data, requestId: 'synthetic-performance' }));
        res.writeHead(denied ? 401 : 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
        res.end(body);
        return;
      }
      const file = files.get(decodeURIComponent(pathname)) ?? (!extname(pathname) ? files.get('/index.html') : null);
      if (!file) { res.writeHead(404); res.end(); return; }
      const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
      const body = gzip ? file.gzip : file.body;
      res.writeHead(200, {
        'Content-Type': mime[extname(pathname)] ?? (extname(pathname) ? 'application/octet-stream' : 'text/html'),
        'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'Content-Length': body.length, ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      });
      res.end(body);
    } catch (error) {
      failures.push(String(error)); res.writeHead(500); res.end('Synthetic fixture error');
    }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  return { server, failures, dialogAssets, origin: `http://127.0.0.1:${server.address().port}`, root, indexSha256: createHash('sha256').update(files.get('/index.html').body).digest('hex') };
}

function observeLoading() {
  const state = window.__loadingMetrics = { fcpMs: null, lcpMs: null, formVisibleMs: null, homeReadyMs: null, contractsReadyMs: null, switchStartedMs: null };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') state.fcpMs = e.startTime;
  }).observe({ type: 'paint', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) state.lcpMs = e.startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  const targets = { formVisibleMs: 'input[autocomplete="username"]', homeReadyMs: '.home .metric-card', contractsReadyMs: '[data-testid="contract-table"]' };
  const queued = new Set();
  function visible(selector) {
    const element = document.querySelector(selector);
    if (!element || !element.getBoundingClientRect().width || !element.getBoundingClientRect().height) return false;
    for (let node = element; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    }
    return true;
  }
  function check() {
    for (const [key, selector] of Object.entries(targets)) {
      if (state[key] !== null || queued.has(key) || !visible(selector)) continue;
      queued.add(key);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (visible(selector)) state[key] = performance.now();
        queued.delete(key);
      }));
    }
  }
  new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true });
  document.addEventListener('DOMContentLoaded', check);
}

async function collect(page, scenario, dialogAssets, offset = 0) {
  return page.evaluate(({ scenario, offset, dialogAssets }) => {
    const metrics = window.__loadingMetrics;
    const resources = performance.getEntriesByType('resource').filter((r) => r.startTime >= offset && new URL(r.name).origin === location.origin);
    const api = resources.filter((r) => new URL(r.name).pathname.startsWith('/api/')).map((r) => ({ path: new URL(r.name).pathname, startMs: r.startTime - offset, endMs: r.responseEnd - offset, durationMs: r.duration }));
    const stages = [];
    for (const call of [...api].sort((a, b) => a.endMs - b.endMs)) {
      stages.push({ ...call, depth: 1 + Math.max(0, ...stages.filter((prev) => prev.endMs <= call.startMs).map((prev) => prev.depth)) });
    }
    const js = resources.filter((r) => new URL(r.name).pathname.endsWith('.js'));
    const marker = scenario.includes('login') || scenario.includes('anonymous-root') ? 'formVisibleMs' : scenario.includes('switch') ? 'contractsReadyMs' : 'homeReadyMs';
    return {
      scenario, readyMs: metrics[marker] - offset,
      fcpMs: offset ? null : metrics.fcpMs, lcpMs: offset ? null : metrics.lcpMs,
      resourceRequests: resources.length, transferBytes: resources.reduce((sum, r) => sum + r.transferSize, 0),
      jsRequests: js.length, jsNetworkRequests: js.filter((r) => r.transferSize > 0).length,
      jsTransferBytes: js.reduce((sum, r) => sum + r.transferSize, 0),
      cachedJsRequests: js.filter((r) => r.transferSize === 0).length,
      authMeRequests: api.filter((r) => r.path === '/api/v1/auth/me').length,
      apiTemporalSerialDepth: Math.max(0, ...stages.map((stage) => stage.depth)), apiTimeline: api,
      relationDialogLoaded: resources.some((r) => dialogAssets.includes(new URL(r.name).pathname)),
      navigation: offset ? null : performance.getEntriesByType('navigation').map((n) => ({ responseStartMs: n.responseStart, responseEndMs: n.responseEnd, domInteractiveMs: n.domInteractive, domContentLoadedMs: n.domContentLoadedEventStart, transferSize: n.transferSize }))[0],
      jsUrls: js.map((r) => new URL(r.name).pathname),
    };
  }, { scenario, offset, dialogAssets });
}

async function contextFor(browser, origin, signedIn) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  if (signedIn) await context.addCookies([{ name: 'perf-auth', value: '1', url: origin }]);
  await context.addInitScript(observeLoading);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: network.latencyMs, downloadThroughput: network.downloadBytesPerSecond, uploadThroughput: network.uploadBytesPerSecond, connectionType: 'cellular3g' });
  return { context, page, errors };
}

async function measureVariant(browser, version, run) {
  const samples = [];
  for (const entry of ['/login', '/']) {
    const { context, page, errors } = await contextFor(browser, version.origin, false);
    try {
      for (const temperature of ['cold', 'warm']) {
        await page.goto(version.origin + entry, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => typeof window.__loadingMetrics?.formVisibleMs === 'number');
        await page.waitForLoadState('networkidle');
        const scenario = `${entry === '/login' ? 'anonymous-login' : 'anonymous-root'}-${temperature}`;
        samples.push({ version: version.label, run, ...(await collect(page, scenario, version.dialogAssets)) });
        if (run === 1 && temperature === 'cold') await page.screenshot({ path: join(output, `${version.label}-${scenario}.png`) });
      }
      assert.deepEqual(errors, [], `${version.label} anonymous browser errors`);
    } catch (error) {
      writeFileSync(join(output, `${version.label}-failure.json`), JSON.stringify({
        error: String(error), errors, url: page.url(),
        page: await page.evaluate(() => ({ metrics: window.__loadingMetrics, body: document.body?.innerText, inputs: [...document.querySelectorAll('input')].map((input) => input.outerHTML), resources: performance.getEntriesByType('resource').map((r) => ({ name: new URL(r.name).origin + new URL(r.name).pathname, duration: r.duration, transferSize: r.transferSize })) })),
      }, null, 2));
      await page.screenshot({ path: join(output, `${version.label}-failure.png`) });
      throw error;
    } finally { await context.close(); }
  }
  const { context, page, errors } = await contextFor(browser, version.origin, true);
  try {
    for (const temperature of ['cold', 'warm']) {
      await page.goto(version.origin + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof window.__loadingMetrics?.homeReadyMs === 'number');
      await page.waitForLoadState('networkidle');
      const scenario = `authenticated-home-${temperature}`;
      samples.push({ version: version.label, run, ...(await collect(page, scenario, version.dialogAssets)) });
      if (run === 1 && temperature === 'cold') await page.screenshot({ path: join(output, `${version.label}-${scenario}.png`) });
    }
    const offset = await page.evaluate(() => (window.__loadingMetrics.switchStartedMs = performance.now()));
    await page.getByRole('menuitem', { name: '合同', exact: true }).click();
    await page.waitForFunction(() => typeof window.__loadingMetrics?.contractsReadyMs === 'number');
    await page.waitForLoadState('networkidle');
    samples.push({ version: version.label, run, ...(await collect(page, 'authenticated-contracts-switch', version.dialogAssets, offset)) });
    if (run === 1) await page.screenshot({ path: join(output, `${version.label}-authenticated-contracts-switch.png`) });
    assert.deepEqual(errors, [], `${version.label} authenticated browser errors`);
  } finally { await context.close(); }
  return samples;
}

const variants = [];
const browser = await chromium.launch({ channel: args.channel ?? 'msedge', headless: true, args: ['--no-proxy-server'] });
const samples = [];
try {
  for (const label of ['baseline', 'current']) if (args[label]) variants.push({ label, ...(await startServer(resolve(args[label]))) });
  for (let run = 1; run <= runs; run++) for (const version of variants) {
    const result = await measureVariant(browser, version, run);
    samples.push(...result);
    writeFileSync(join(output, 'loading-samples.partial.json'), JSON.stringify(samples, null, 2));
    console.log(JSON.stringify({ version: version.label, run, measurements: result.map(({ scenario, readyMs, jsTransferBytes }) => ({ scenario, readyMs: Math.round(readyMs), jsTransferBytes })) }));
  }
  for (const version of variants) assert.deepEqual(version.failures, [], `${version.label} fixture failures`);
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const summary = [...new Set(samples.map((s) => s.scenario))].flatMap((scenario) => variants.map(({ label }) => {
    const group = samples.filter((s) => s.version === label && s.scenario === scenario);
    return { version: label, scenario, samples: group.length, ...Object.fromEntries(['readyMs', 'fcpMs', 'lcpMs', 'resourceRequests', 'transferBytes', 'jsRequests', 'jsNetworkRequests', 'jsTransferBytes', 'cachedJsRequests', 'authMeRequests', 'apiTemporalSerialDepth'].map((key) => [key, group[0][key] === null ? null : median(group.map((s) => s[key]))])) };
  }));
  const report = {
    generatedAt: new Date().toISOString(), baselineCommit: 'a24ed8dc3f3b13bf055de40f1c6ea9b99c28c879',
    browser: await browser.version(), node: process.version, platform: process.platform, network,
    method: 'Local HTTP/1.1 gzip immutable assets; fresh context per cold scenario; same context/full navigation for warm; synthetic API server; CDP network emulation; no real credentials or database.',
    limitations: ['Simulated local network, not mainland or Cloudflare latency.', 'API delays are fixed synthetic assumptions; backend SQL improvements are not measured here.', 'API temporal serial depth describes nonoverlapping request timing, not an automatically established causal chain.', 'FCP/LCP are document navigation metrics; SPA switch uses browser-side visible-table marker instead.', 'Resource transfer excludes the HTML document; screenshots happen after timing collection.'],
    builds: variants.map(({ label, root, indexSha256, dialogAssets }) => ({ label, root, indexSha256, dialogAssets })), summary, samples,
  };
  writeFileSync(join(output, 'loading-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ summary }, null, 2));
} finally {
  await browser.close();
  await Promise.all(variants.map(({ server }) => new Promise((done) => server.close(done))));
}
