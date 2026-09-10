import type { DashboardWidgetValue } from '@ruiding/shared';

export function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) {
    return '暂无';
  }
  return `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return '暂无';
  }
  return value.toLocaleString('zh-CN');
}

/** Basis points (1/10000) to display percentage. */
export function formatDelta(deltaPct: number | null | undefined): string {
  if (deltaPct === null || deltaPct === undefined) {
    return '暂无';
  }
  const pct = deltaPct / 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

export function deltaTone(deltaPct: number | null | undefined): 'up' | 'down' | 'flat' | 'none' {
  if (deltaPct === null || deltaPct === undefined) {
    return 'none';
  }
  if (deltaPct > 0) {
    return 'up';
  }
  if (deltaPct < 0) {
    return 'down';
  }
  return 'flat';
}

export function toQuery(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) {
      search.set(key, value);
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function widgetDrillPath(key: string, drillDown?: Record<string, string>): string | null {
  if (!drillDown) {
    return null;
  }
  if (key === 'homeSignedAmount' || key === 'homeAvgContractValue') {
    return `/contracts${toQuery(drillDown)}`;
  }
  if (key.startsWith('homeActive') || key === 'activeOpportunities') {
    return `/opportunities${toQuery(drillDown)}`;
  }
  if (key.startsWith('myTasks') || drillDown.mine === 'true') {
    return `/workbench${toQuery({ tab: 'tasks', ...drillDown })}`;
  }
  return null;
}

export function funnelDrillPath(drillDown?: Record<string, string>): string | null {
  if (!drillDown) {
    return null;
  }
  return `/opportunities${toQuery(drillDown)}`;
}

export type MetricCard = {
  key: string;
  label: string;
  value: string;
  rawValue: number | null | undefined;
  format: 'money' | 'count';
  sub?: string;
  delta?: string;
  deltaTone: ReturnType<typeof deltaTone>;
  path: string | null;
};

export function metricFromWidget(
  key: string,
  label: string,
  widget: DashboardWidgetValue | undefined,
  format: 'money' | 'count',
  subLabel?: string,
): MetricCard | null {
  if (!widget) {
    return null;
  }
  const value = format === 'money' ? formatMoney(widget.value) : formatCount(widget.value);
  return {
    key,
    label,
    value,
    rawValue: widget.value,
    format,
    sub:
      widget.count !== undefined && format === 'money' && subLabel
        ? `${subLabel} ${widget.count}`
        : undefined,
    delta: formatDelta(widget.deltaPct),
    deltaTone: deltaTone(widget.deltaPct),
    path: widgetDrillPath(key, widget.drillDown),
  };
}
