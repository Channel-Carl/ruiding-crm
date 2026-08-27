<script setup lang="ts">
import { computed, onMounted, ref, watch, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import type { DashboardOrgRankRow, DashboardProvinceRow } from '@ruiding/shared';
import chinaMapUrl from './china.svg?url';

const props = defineProps<{
  provinces: DashboardProvinceRow[];
  ranking: DashboardOrgRankRow[];
}>();

const router = useRouter();
const mapEl = ref<HTMLElement | null>(null);
const chinaSvg = ref('');

const PROVINCE_IDS: Record<string, string> = {
  北京: 'beijing',
  天津: 'tianjin',
  上海: 'shanghai',
  重庆: 'chongqing',
  河北: 'hebei',
  山西: 'shanxi',
  陕西: 'shaanxi',
  山东: 'shandong',
  河南: 'henan',
  辽宁: 'liaoning',
  吉林: 'jilin',
  黑龙江: 'heilongjiang',
  江苏: 'jiangsu',
  浙江: 'zhejiang',
  安徽: 'anhui',
  福建: 'fujian',
  江西: 'jiangxi',
  湖北: 'hubei',
  湖南: 'hunan',
  广东: 'guangdong',
  海南: 'hainan',
  四川: 'sichuan',
  贵州: 'guizhou',
  云南: 'yunnan',
  青海: 'quinghai',
  甘肃: 'gansu',
  内蒙古: 'nei-mongol',
  广西: 'guangxi-zhuang',
  宁夏: 'ningxia-hui',
  新疆: 'xinjiang-uygur',
  西藏: 'xizang',
  香港: 'hong-kong',
  澳门: 'macau',
  台湾: 'taiwan',
};

function shortName(province: string): string {
  return province.replace(/(省|市|自治区|特别行政区|壮族|回族|维吾尔|蒙古)/g, '');
}

const maxAmount = computed(() => Math.max(1, ...props.provinces.map((row) => row.amountCents)));
const maxRankCount = computed(() => Math.max(1, ...props.ranking.map((row) => row.count)));

function provinceById(id: string): DashboardProvinceRow | undefined {
  return props.provinces.find((row) => PROVINCE_IDS[shortName(row.province)] === id);
}

function paint() {
  const root = mapEl.value;
  if (!root) {
    return;
  }
  root.querySelectorAll('path').forEach((node) => {
    const path = node as SVGPathElement;
    const row = provinceById(path.id);
    if (row) {
      const ratio = row.amountCents / maxAmount.value;
      const strength = Math.round((0.3 + ratio * 0.7) * 100);
      path.style.fill = `color-mix(in srgb, var(--rd-accent) ${strength}%, #d9e6f7)`;
      path.style.cursor = 'pointer';
      path.setAttribute('title', `${row.province} ${row.count} 单`);
    } else {
      path.style.fill = '#e8edf5';
      path.style.cursor = 'default';
      path.removeAttribute('title');
    }
  });
}

function onMapClick(event: MouseEvent) {
  const target = event.target as SVGPathElement | null;
  if (!target?.id) {
    return;
  }
  const row = provinceById(target.id);
  if (row) {
    openProvince(row);
  }
}

onMounted(async () => {
  const response = await fetch(chinaMapUrl);
  if (response.ok) {
    chinaSvg.value = await response.text();
  }
  await nextTick(paint);
});

watch(
  () => [props.provinces, maxAmount.value],
  () => {
    void nextTick(paint);
  },
);

function barWidth(count: number): string {
  return `${Math.max(6, Math.round((count / maxRankCount.value) * 100))}%`;
}

function openProvince(row: DashboardProvinceRow) {
  void router.push(`/opportunities?status=open&q=${encodeURIComponent(row.province)}`);
}

function openOrg(row: DashboardOrgRankRow) {
  void router.push(`/customer-map?id=${row.organizationId}`);
}
</script>

<template>
  <section class="panel">
    <header class="panel-head">
      <h2>重点高校 / 研究所分布</h2>
    </header>
    <el-empty v-if="!provinces.length && !ranking.length" description="暂无分布数据" />
    <div v-else class="map-layout">
      <!-- eslint-disable-next-line vue/no-v-html -- 内置静态地图资源，非用户输入 -->
      <div ref="mapEl" class="china-map" role="img" aria-label="按省活跃商机金额分布" @click="onMapClick" v-html="chinaSvg" />
      <div class="rank-side">
        <el-empty v-if="!ranking.length" description="暂无重点机构商机" />
        <ol v-else class="rank-list">
          <li v-for="(row, index) in ranking" :key="row.organizationId">
            <button type="button" class="rank-row" @click="openOrg(row)">
              <span class="rank-index">{{ index + 1 }}. {{ row.name }}</span>
              <span class="rank-bar-wrap">
                <span class="rank-bar-track" aria-hidden="true">
                  <span class="rank-bar" :style="{ width: barWidth(row.count) }" />
                </span>
                <span class="rank-count">{{ row.count }}</span>
              </span>
            </button>
          </li>
        </ol>
      </div>
    </div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  padding: 18px 20px;
  border: 1px solid var(--rd-line);
  border-radius: 12px;
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.panel-head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.map-layout {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 20px;
  align-items: center;
}

.china-map svg {
  display: block;
  width: 100%;
  height: auto;
}

.china-map :deep(path) {
  stroke: #fff;
  stroke-width: 0.6;
  transition: fill 200ms ease;
}

.rank-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rank-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 132px;
  gap: 12px;
  align-items: center;
  width: 100%;
  padding: 7px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.rank-row:hover {
  background: var(--rd-void);
}

.rank-row:hover .rank-index {
  color: var(--rd-accent);
}

.rank-index {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.rank-bar-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rank-bar-track {
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: var(--rd-void);
  overflow: hidden;
}

.rank-bar {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #4d93ff, #165dff);
}

.rank-count {
  flex: none;
  min-width: 18px;
  color: var(--rd-ink-soft);
  font-size: 12px;
  font-family: var(--rd-mono);
  text-align: right;
}

@media (max-width: 1100px) {
  .map-layout {
    grid-template-columns: 1fr;
  }
}
</style>
