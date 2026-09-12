export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type D1ExportState = {
  bookmark: string;
  status: string | null;
  filename: string | null;
  signedUrl: string | null;
};

export function buildScheduledWorkflowId(scheduledTime: number): string {
  return `daily-${scheduledTime}`;
}

type D1ExportRequest = {
  accountId: string;
  databaseId: string;
  apiToken: string;
  bookmark?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function stringValue(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function apiErrorMessage(payload: Record<string, unknown> | null): string {
  const errors = payload?.errors;
  if (!Array.isArray(errors)) return 'Cloudflare D1 导出接口返回失败。';

  const messages = errors
    .map((error) => stringValue(asRecord(error), 'message'))
    .filter((message): message is string => message !== null);
  return messages.length > 0 ? messages.join('; ') : 'Cloudflare D1 导出接口返回失败。';
}

export function parseD1ExportResponse(payload: unknown): D1ExportState {
  const envelope = asRecord(payload);
  if (!envelope || envelope.success !== true) {
    throw new Error(apiErrorMessage(envelope));
  }

  const operation = asRecord(envelope.result);
  if (!operation) {
    throw new Error('Cloudflare D1 导出接口缺少 result。');
  }

  const download = asRecord(operation.result);
  return {
    bookmark: stringValue(operation, 'at_bookmark') ?? '',
    status: stringValue(operation, 'status'),
    filename: stringValue(download, 'filename') ?? stringValue(operation, 'filename'),
    signedUrl: stringValue(download, 'signed_url') ?? stringValue(operation, 'signed_url'),
  };
}

export async function requestD1Export(
  input: D1ExportRequest,
  fetcher: Fetcher = fetch,
): Promise<D1ExportState> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${input.accountId}/d1/database/${input.databaseId}/export`;
  const body: Record<string, string> = { output_format: 'polling' };
  if (input.bookmark) body.current_bookmark = input.bookmark;

  const response = await fetcher(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const payload: unknown = await response.json();
  if (!response.ok) {
    throw new Error(
      `Cloudflare D1 导出请求失败（HTTP ${response.status}）：${apiErrorMessage(asRecord(payload))}`,
    );
  }
  return parseD1ExportResponse(payload);
}

export function buildBackupObjectKey(input: {
  environment: string;
  databaseName: string;
  timestamp: Date;
  bookmark: string;
}): string {
  const iso = input.timestamp.toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19).replaceAll(':', '');
  const safeBookmark = input.bookmark.replaceAll(/[^a-zA-Z0-9-]/g, '-');
  const [year, month, day] = date.split('-');
  return `${input.environment}/daily/${year}/${month}/${day}/${input.databaseName}-${date}-${time}-${safeBookmark}.sql`;
}
