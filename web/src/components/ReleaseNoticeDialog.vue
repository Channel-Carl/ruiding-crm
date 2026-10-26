<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getReleases } from '../api/release-notes';
import { useAuthStore } from '../stores/auth';
import ReleaseNotesPanel from './ReleaseNotesPanel.vue';
const open = ref(false);
const finished = ref(false);
const auth = useAuthStore();
const pending = useQuery({
  queryKey: computed(() => ['releases', auth.account?.id, true, 1]),
  queryFn: ({ signal }) => getReleases(1, true, signal),
  retry: false,
  enabled: computed(() => !finished.value && !!auth.account && !auth.mustChangePassword),
});
watch(
  pending.data,
  (data) => {
    if (!finished.value && data?.items.length) open.value = true;
  },
  { immediate: true },
);
function confirmed() {
  finished.value = true;
  open.value = false;
}
</script>
<template>
  <el-dialog
    v-model="open"
    title="系统更新"
    width="min(680px, 94vw)"
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    destroy-on-close
  >
    <ReleaseNotesPanel v-if="open" pending @confirmed="confirmed" />
  </el-dialog>
</template>
