import type {
  AcquisitionOverview,
  AcquisitionRecord,
  AcquisitionRunDetail,
  AcquisitionCandidate,
  AcquisitionResearchPack,
  AcquisitionUpload,
  AcquisitionUploadCheck,
  AcquisitionUploadReceipt,
} from '@ruiding/shared';
import { apiRequest, buildQuery, ApiClientError } from './client';
export const acquisitionOverview = () =>
  apiRequest<AcquisitionOverview>('/api/v1/acquisition/overview');
export const acquisitionList = (page: number, runId?: number, pageSize = 20) =>
  apiRequest<{
    items: AcquisitionRecord[];
    total: number;
    projects: number;
    page: number;
    pageSize: number;
  }>(`/api/v1/acquisition/candidates${buildQuery({ page, pageSize, runId })}`);
export const acquisitionDetail = (id: number) =>
  apiRequest<{
    id: number;
    payload: AcquisitionCandidate;
    knownOrganizations: { id: number; name: string }[];
    history: {
      id: number;
      candidateId: number;
      runId: number;
      changeKind: string;
      createdAt: string;
      payload: AcquisitionCandidate;
    }[];
    related: { id: number; payload: AcquisitionCandidate }[];
  }>(`/api/v1/acquisition/candidates/${id}`);
export const acquisitionSetWatched = (id: number, watched: boolean) =>
  apiRequest<{ watched: boolean }>(`/api/v1/acquisition/candidates/${id}/watch`, {
    method: 'PUT',
    body: JSON.stringify({ watched }),
  });
export const acquisitionRun = (id: number) =>
  apiRequest<AcquisitionRunDetail>(`/api/v1/acquisition/runs/${id}`);
export const acquisitionResearchPack = () =>
  apiRequest<AcquisitionResearchPack>('/api/v1/acquisition/research-pack');
export const acquisitionUploadReceipt = (requestId: string) =>
  apiRequest<AcquisitionUploadReceipt>(
    `/api/v1/acquisition/uploads/${encodeURIComponent(requestId)}`,
  );
export const acquisitionCheckUpload = (body: AcquisitionUpload) =>
  apiRequest<AcquisitionUploadCheck>('/api/v1/acquisition/uploads/check', {
    method: 'POST',
    body: JSON.stringify(body),
  });

export async function acquisitionUpload(
  body: AcquisitionUpload,
): Promise<AcquisitionUploadReceipt> {
  try {
    return await apiRequest<AcquisitionUploadReceipt>('/api/v1/acquisition/uploads', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof ApiClientError && error.status < 500) throw error;
    // A lost response does not prove the transaction failed. Query the same study ID once.
    try {
      return await acquisitionUploadReceipt(body.requestId);
    } catch (lookupError) {
      throw new Error('未收到保存回执，暂时无法确认是否已保存；请保留原文件及研究编号后原样重试', {
        cause: { upload: error, lookup: lookupError },
      });
    }
  }
}

export async function connectLocalAcquisitionMcp(port: number, pairingCode: string) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[a-f0-9]{64}$/.test(pairingCode))
    throw new Error('本机连接地址不正确，请重新运行授权命令');
  const localOrigin = `http://127.0.0.1:${port}`;
  // Navigation + postMessage respects the app's connect-src 'self'. The local popup
  // submits to its own origin; no credential is placed in a URL or browser storage.
  const popup = window.open(
    `${localOrigin}/bridge`,
    'ruiding-mcp-connect',
    'popup,width=520,height=340',
  );
  if (!popup) throw new Error('本机连接窗口未打开，请允许此网站的连接弹窗后重试');
  const waitFor = (type: string) =>
    new Promise<{ connected: boolean }>((resolve, reject) => {
      const receive = (event: MessageEvent) => {
        if (
          event.origin !== localOrigin ||
          event.source !== popup ||
          event.data?.pairingCode !== pairingCode ||
          event.data?.type !== type
        )
          return;
        clearTimeout(timeout);
        window.removeEventListener('message', receive);
        if (event.data.error) reject(new Error('本机凭据保存失败，请重新连接'));
        else resolve(event.data);
      };
      const timeout = setTimeout(() => {
        window.removeEventListener('message', receive);
        reject(new Error('本机连接窗口未响应，请重新运行授权命令'));
      }, 20000);
      window.addEventListener('message', receive);
    });
  await waitFor('ready');
  const credential = await apiRequest<{ token: string; accountId: number }>(
    '/api/v1/acquisition/mcp-credentials',
    { method: 'POST', body: JSON.stringify({ confirm: true }) },
  );
  const completed = waitFor('connected');
  popup.postMessage({ type: 'credential', pairingCode, credential }, localOrigin);
  return await completed;
}
