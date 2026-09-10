export function formatServiceCaseRegion(input: {
  isOnline?: boolean | null;
  province?: string | null;
  city?: string | null;
  address?: string | null;
}): string {
  if (input.isOnline === true) return '线上';
  const region = [input.province, input.city].filter((part) => part?.trim()).join(' ');
  const detail = input.address?.trim() ?? '';
  if (region && detail) return `${region} ${detail}`;
  return region || detail || '—';
}

export function serviceCaseMethodLabel(isOnline?: boolean | null): string {
  if (isOnline === true) return '远程指导';
  if (isOnline === false) return '现场服务';
  return '未填写';
}
