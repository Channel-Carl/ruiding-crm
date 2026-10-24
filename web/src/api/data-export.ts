import type { DataExportOptions, DataExportRequest, DataExportResult } from '@ruiding/shared';
import { apiRequest } from './client';

export function getDataExportOptions() {
  return apiRequest<DataExportOptions>('/api/v1/system/data-export/options');
}
export function generateDataExport(request: DataExportRequest) {
  return apiRequest<DataExportResult>('/api/v1/system/data-export/generate', {
    method: 'POST',
    body: JSON.stringify(request),
  });
}
