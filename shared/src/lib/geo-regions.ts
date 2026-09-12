export function provinceToRegion(province?: string | null): string {
  if (!province) return '其他';
  const p = province
    .trim()
    .replace(/(?:壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市)$/u, '')
    .trim();
  if (['北京', '天津', '河北', '山西', '内蒙古'].includes(p)) return '华北';
  if (['上海', '江苏', '浙江', '安徽', '福建', '江西', '山东'].includes(p)) return '华东';
  if (['广东', '广西', '海南'].includes(p)) return '华南';
  if (['河南', '湖北', '湖南'].includes(p)) return '华中';
  if (['重庆', '四川', '贵州', '云南', '西藏'].includes(p)) return '西南';
  if (['陕西', '甘肃', '青海', '宁夏', '新疆'].includes(p)) return '西北';
  if (['辽宁', '吉林', '黑龙江'].includes(p)) return '东北';
  return '其他';
}

export const REGION_NAMES = ['华北', '华东', '华南', '华中', '西南', '西北', '东北', '其他'] as const;
