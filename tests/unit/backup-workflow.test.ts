import { describe, expect, it, vi } from 'vitest';
import {
  buildBackupObjectKey,
  buildScheduledWorkflowId,
  parseD1ExportResponse,
  requestD1Export,
} from '../../backup-worker/src/d1-export';

describe('D1 cloud backup helpers', () => {
  it('parses the current nested D1 export response', () => {
    expect(
      parseD1ExportResponse({
        success: true,
        result: {
          at_bookmark: 'bookmark-1',
          status: 'complete',
          result: { filename: 'dump.sql', signed_url: 'https://example.test/dump.sql' },
        },
      }),
    ).toEqual({
      bookmark: 'bookmark-1',
      status: 'complete',
      filename: 'dump.sql',
      signedUrl: 'https://example.test/dump.sql',
    });
  });

  it('accepts the flat response used by the Cloudflare Workflow example', () => {
    expect(
      parseD1ExportResponse({
        success: true,
        result: {
          at_bookmark: 'bookmark-2',
          signed_url: 'https://example.test/flat.sql',
          filename: 'flat.sql',
        },
      }).signedUrl,
    ).toBe('https://example.test/flat.sql');
  });

  it('does not put the API token in the request URL or body', async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ success: true, result: { at_bookmark: 'bookmark-3' } }),
    );

    await requestD1Export(
      {
        accountId: 'account-id',
        databaseId: 'database-id',
        apiToken: 'secret-token',
      },
      fetcher,
    );

    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(String(url)).not.toContain('secret-token');
    expect(String(init?.body)).not.toContain('secret-token');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer secret-token');
  });

  it('builds a timestamped immutable R2 key', () => {
    expect(
      buildBackupObjectKey({
        environment: 'production',
        databaseName: 'ruiding-crm-prod',
        timestamp: new Date('2026-09-11T18:30:00.000Z'),
        bookmark: '0001:0002',
      }),
    ).toBe('production/daily/2026/09/11/ruiding-crm-prod-2026-09-11-183000-0001-0002.sql');
  });

  it('builds an idempotent workflow instance id for a cron firing', () => {
    expect(buildScheduledWorkflowId(1_757_615_400_000)).toBe('daily-1757615400000');
  });
});
