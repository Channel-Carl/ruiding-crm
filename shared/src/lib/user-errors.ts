/** User-facing error wording: say what went wrong and what to do next. */

export function formatYuan(cents: number): string {
  const value = (cents / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  return `${value} 元`;
}

export const FIELD_LABELS: Record<string, string> = {
  username: '用户名',
  displayName: '姓名',
  password: '密码',
  currentPassword: '当前密码',
  newPassword: '新密码',
  temporaryPassword: '临时密码',
  name: '名称',
  title: '主题',
  brand: '品牌',
  model: '型号',
  specification: '规格/配置',
  reviewReason: '核对说明',
  category: '类别',
  amountCents: '金额',
  unitPriceCents: '单价',
  quantity: '数量',
  receivedDate: '到款日期',
  dueDate: '到期日',
  page: '页码',
  pageSize: '每页条数',
  q: '搜索词',
  email: '邮箱',
  phone: '电话',
  subject: '主题',
  content: '内容',
  reason: '原因',
  rowVersion: '版本',
  organizationUnitId: '所属机构',
  productId: '产品',
  contactId: '联系人',
  opportunityId: '销售机会',
  winProbability: '赢单概率',
  items: '明细',
  parties: '合同方',
  alias: '别名',
  serialNo: '序列号',
  resolution: '解决方案',
  cursor: '列表位置',
  method: '到款方式',
  scheduledAt: '预约时间',
  expectedCloseDate: '预计成交日',
};

const MACHINE_FIELD_KEYS = new Set([
  'confirmDuplicate',
  'confirmSimilar',
  'confirmAffiliations',
  'forceWithOutstandingFinancialRecords',
  'similarIds',
  'similarNames',
  'affiliationCount',
  'existingId',
  'candidates',
  'reviewFingerprint',
  'existingName',
  'cursor',
  'status',
]);

export function isMachineFieldKey(key: string): boolean {
  return MACHINE_FIELD_KEYS.has(key);
}

export function labelForFieldPath(path: string): string | undefined {
  if (FIELD_LABELS[path]) return FIELD_LABELS[path];
  const parts = path.split('.').filter((part) => part !== '_root' && !/^\d+$/.test(part));
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part && FIELD_LABELS[part]) return FIELD_LABELS[part];
  }
  return undefined;
}

type ZodIssueLike = {
  path: PropertyKey[];
  message: string;
  code?: string;
  origin?: string;
  minimum?: unknown;
  maximum?: unknown;
  expected?: string;
  format?: string;
};

function hasChinese(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

export function humanizeZodIssue(issue: ZodIssueLike): string {
  if (issue.message && hasChinese(issue.message)) {
    return issue.message;
  }
  switch (issue.code) {
    case 'too_small':
      if (issue.origin === 'string' && Number(issue.minimum) <= 1) return '请填写此项';
      if (issue.origin === 'string') return `至少填写 ${String(issue.minimum)} 个字`;
      if (issue.origin === 'array' && Number(issue.minimum) <= 1) return '请至少添加一项';
      if (issue.origin === 'number' || issue.origin === 'int') {
        return `不能小于 ${String(issue.minimum)}，请改大一点`;
      }
      return '内容太短，请补充后再试';
    case 'too_big':
      if (issue.origin === 'string') return `最多 ${String(issue.maximum)} 个字，请缩短后再保存`;
      if (issue.origin === 'number' || issue.origin === 'int') {
        return `不能大于 ${String(issue.maximum)}，请改小一点`;
      }
      if (issue.origin === 'array') return `最多 ${String(issue.maximum)} 项，请删减后再保存`;
      return '内容太长，请缩短后再试';
    case 'invalid_type':
      if (issue.expected === 'number' || issue.expected === 'int') return '请填写有效数字';
      if (issue.expected === 'string') return '请填写文字';
      if (issue.expected === 'boolean') return '请选择是或否';
      return '填写格式不对，请检查后重试';
    case 'invalid_value':
      return '请选择列表中的有效选项';
    case 'invalid_format':
      if (issue.format === 'email') return '请填写有效的邮箱地址';
      if (issue.format === 'date' || issue.format === 'datetime') return '请选择有效日期';
      return '格式不对，请按页面提示填写';
    case 'invalid_union':
      return '填写内容不符合要求，请检查后重试';
    default:
      return '填写内容不符合要求，请检查后重试';
  }
}

export function formatZodIssues(issues: ZodIssueLike[]): {
  message: string;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = {};
  const parts: string[] = [];
  for (const issue of issues) {
    const key = issue.path.map(String).join('.') || '_root';
    const detail = humanizeZodIssue(issue);
    fields[key] = detail;
    const label = labelForFieldPath(key);
    const part = label ? `${label}：${detail}` : detail;
    if (!parts.includes(part)) parts.push(part);
  }
  return {
    message: parts.join('；') || '填写内容不符合要求，请检查后重试',
    fields,
  };
}

export function formatErrorFields(
  message: string,
  fields: Record<string, string> | undefined,
): string {
  if (!fields) return message;
  const extras = Object.entries(fields)
    .filter(([key, value]) => {
      if (isMachineFieldKey(key)) return false;
      if (value === 'true' || value === 'invalid') return false;
      const trimmed = value.trim();
      if (!trimmed) return false;
      return !message.includes(trimmed);
    })
    .map(([key, value]) => {
      const label = labelForFieldPath(key);
      const trimmed = value.trim();
      return label && !trimmed.includes(label) ? `${label}：${trimmed}` : trimmed;
    });
  if (extras.length === 0) return message;
  return `${message}（${extras.join('；')}）`;
}
