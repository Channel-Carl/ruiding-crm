<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { formatCount } from '../modules/foundation/home/home-utils';
import { gsap, motionDuration } from '../lib/motion';

const props = defineProps<{
  value: number | null | undefined;
  format: 'money' | 'count';
}>();

const proxy = { val: props.value ?? 0 };
const currentVal = ref<number | null | undefined>(props.value);
let tween: ReturnType<typeof gsap.to> | undefined;

function animateTo(next: number | null | undefined) {
  tween?.kill();
  if (next === null || next === undefined) {
    currentVal.value = next;
    return;
  }
  const duration = motionDuration(0.55);
  if (!duration) {
    proxy.val = next;
    currentVal.value = next;
    return;
  }
  tween = gsap.to(proxy, {
    val: next,
    duration,
    ease: 'power2.out',
    onUpdate() {
      currentVal.value = Math.round(proxy.val);
    },
  });
}

const displayCount = computed(() => formatCount(currentVal.value));

const moneyParts = computed(() => {
  if (currentVal.value === null || currentVal.value === undefined) {
    return { symbol: '', integer: '暂无' };
  }
  const yuan = Math.round(currentVal.value / 100);
  return {
    symbol: '¥',
    integer: yuan.toLocaleString('zh-CN'),
  };
});

onMounted(() => animateTo(props.value));
watch(
  () => props.value,
  (next) => animateTo(next),
);
onUnmounted(() => tween?.kill());
</script>

<template>
  <span v-if="format === 'money'" class="rd-money">
    <span v-if="moneyParts.symbol" class="rd-money__symbol" aria-hidden="true">{{ moneyParts.symbol }}</span>
    <span class="rd-money__integer">{{ moneyParts.integer }}</span>
  </span>
  <span v-else class="rd-count">{{ displayCount }}</span>
</template>

<style scoped>
.rd-money {
  display: inline-flex;
  align-items: baseline;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.02em;
}

.rd-money__symbol {
  font-size: 0.72em;
  font-weight: 500;
  color: var(--rd-ink-soft);
  margin-right: 2px;
}

.rd-money__integer {
  font-weight: inherit;
  color: inherit;
}

.rd-count {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
}
</style>
