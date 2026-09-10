<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { fadeIn } from '../lib/motion';

const props = defineProps<{
  contentKey: string | number;
}>();

const root = ref<HTMLElement | null>(null);

function play() {
  if (root.value) fadeIn(root.value);
}

onMounted(() => {
  void nextTick(play);
});

watch(
  () => props.contentKey,
  async () => {
    await nextTick();
    play();
  },
);
</script>

<template>
  <div ref="root" class="rd-reveal">
    <slot />
  </div>
</template>
