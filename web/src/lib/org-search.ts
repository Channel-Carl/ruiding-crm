import { searchOrgs } from '../api/organization';

export interface OrgSearchOption {
  value: string;
  id: number;
}

/**
 * Element Plus `fetch-suggestions` handler for organization pickers.
 * Shared so every autocomplete degrades the same way and reports the failure
 * instead of silently rendering an empty list.
 */
export async function fetchOrganizationSuggestions(
  query: string,
  cb: (items: OrgSearchOption[]) => void,
): Promise<void> {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / ') || item.name, id: item.id })));
  } catch (error) {
    console.error('[org-search] 机构搜索失败', error);
    cb([]);
  }
}
