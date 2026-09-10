<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { formatCount, formatMoney } from '../modules/foundation/home/home-utils';
import { gsap, motionDuration } from '../lib/motion';

const props = defineProps<{
  value: number | null | undefined;
  format: 'money' | 'count';
}>();

const display = ref(props.format === 'money' ? formatMoney(props.value) : formatCount(props.value));
const proxy = { val: props.value ?? 0 };
let tween: ReturnType<typeof gsap.to> | undefined;

function render(next: number) {
  display.value = props.format === 'money' ? formatMoney(Math.round(next)) : formatCount(Math.round(next));
}

function animateTo(next: number | null | undefined) {
  tween?.kill();
  if (next === null || next === undefined) {
    display.value = props.format === 'money' ? formatMoney(next) : formatCount(next);
    return;
  }
  const duration = motionDuration(0.55);
  if (!duration) {
    proxy.val = next;
    render(next);
    return;
  }
  tween = gsap.to(proxy, {
    val: next,
    duration,
    ease: 'power2.out',
    onUpdate() {
      render(proxy.val);
    },
  });
}

onMounted(() => animateTo(props.value));
watch(() => props.value, (next) => animateTo(next));
onUnmounted(() => tween?.kill());
</script>

<template>
  <span>{{ display }}</span>
</template>
