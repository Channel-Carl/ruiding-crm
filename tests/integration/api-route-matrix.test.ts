import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';

/** Must stay aligned with api/src/middleware/session.ts PUBLIC_EXACT. */
export const PUBLIC_API_ROUTES = [
  { method: 'GET', path: '/api/v1/health' },
  { method: 'GET', path: '/api/v1/setup/status' },
  { method: 'POST', path: '/api/v1/setup/admin' },
  { method: 'POST', path: '/api/v1/auth/login' },
] as const;

const ROUTE_PATTERN = /Routes\.(get|post|put|patch|delete)\(\s*['`]([^'`]+)['`]/g;

const routeSources = import.meta.glob('../../api/src/modules/**/*.route.ts', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

function collectRegisteredRoutes(): Array<{ method: string; path: string; file: string }> {
  const routes: Array<{ method: string; path: string; file: string }> = [];
  for (const [file, source] of Object.entries(routeSources)) {
    let match: RegExpExecArray | null;
    ROUTE_PATTERN.lastIndex = 0;
    while ((match = ROUTE_PATTERN.exec(source)) !== null) {
      routes.push({
        method: match[1].toUpperCase(),
        path: `/api/v1${match[2]}`,
        file,
      });
    }
  }
  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

function materializePath(routePath: string): string {
  return routePath
    .replace(/:contractId/g, '1')
    .replace(/:competitorId/g, '1')
    .replace(/:affiliationId/g, '1')
    .replace(/:aliasId/g, '1')
    .replace(/:id/g, '1');
}

function isPublicRoute(method: string, routePath: string): boolean {
  return PUBLIC_API_ROUTES.some((route) => route.method === method && route.path === routePath);
}

const origin = env.APP_ORIGIN;

async function call(routePath: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Origin') && init.method && init.method !== 'GET') {
    headers.set('Origin', origin);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://localhost${routePath}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

const registeredRoutes = collectRegisteredRoutes();

describe('API route matrix (5D01)', () => {
  it('documents the frozen public route list', () => {
    expect(PUBLIC_API_ROUTES).toEqual([
      { method: 'GET', path: '/api/v1/health' },
      { method: 'GET', path: '/api/v1/setup/status' },
      { method: 'POST', path: '/api/v1/setup/admin' },
      { method: 'POST', path: '/api/v1/auth/login' },
    ]);
  });

  it('scans all *.route.ts handlers and finds a non-trivial route set', () => {
    expect(registeredRoutes.length).toBeGreaterThan(100);
    const files = new Set(registeredRoutes.map((route) => route.file));
    expect(files.size).toBeGreaterThanOrEqual(15);
  });

  it('returns 401 for every protected route when unauthenticated', async () => {
    const protectedRoutes = registeredRoutes.filter((route) => !isPublicRoute(route.method, route.path));
    expect(protectedRoutes.length).toBeGreaterThan(100);

    const failures: string[] = [];
    for (const route of protectedRoutes) {
      const url = materializePath(route.path);
      const init: RequestInit = { method: route.method };
      if (route.method === 'POST' || route.method === 'PUT' || route.method === 'PATCH') {
        init.body = JSON.stringify({});
      }
      const response = await call(url, init);
      if (response.status !== 401) {
        failures.push(`${route.method} ${route.path} -> ${response.status}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('allows public routes without session (not 401)', async () => {
    const health = await call('/api/v1/health');
    expect(health.status).toBe(200);

    const setupStatus = await call('/api/v1/setup/status');
    expect(setupStatus.status).not.toBe(401);

    const login = await call('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(login.status).not.toBe(401);

    const setupAdmin = await call('/api/v1/setup/admin', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(setupAdmin.status).not.toBe(401);
  });
});
