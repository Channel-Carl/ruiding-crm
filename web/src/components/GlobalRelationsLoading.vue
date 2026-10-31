<script setup lang="ts">
import { useRouter } from 'vue-router';
defineProps<{ error?: Error }>();
const router = useRouter();
</script>

<template>
  <div class="relation-load-mask" role="dialog" aria-modal="true" aria-label="全局联查">
    <div class="relation-load-card">
      <p :role="error ? 'alert' : 'status'">
        {{ error ? '全局联查打开失败，请刷新后重试' : '正在打开全局联查…' }}
      </p>
      <button type="button" @click="router.replace({ hash: '' })">关闭</button>
    </div>
  </div>
</template>

<style scoped>
.relation-load-mask {
  position: fixed;
  inset: 0;
  z-index: 2200;
  display: grid;
  place-items: center;
  background: #0006;
}
.relation-load-card {
  box-sizing: border-box;
  max-width: calc(100vw - 32px);
  padding: 24px 32px;
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised, white);
  color: var(--rd-ink, #172033);
}
.relation-load-card button {
  padding: 6px 16px;
  border: 1px solid var(--rd-line, #dce1e8);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
</style>
