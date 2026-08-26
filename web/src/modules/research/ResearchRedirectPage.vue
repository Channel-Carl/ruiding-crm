<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { resolveLegacyNeed } from '../../api/opportunity';

/**
 * slice-06 URL compatibility: old bookmarks under /research/* land here and are
 * forwarded to the unified sales opportunity (or the list) — never a 404 screen.
 */
const route = useRoute();
const router = useRouter();
const resolving = ref(true);

onMounted(async () => {
  const legacyId = Number(route.params.id ?? 0);
  const isNeed = route.path.startsWith('/research/needs');
  if (isNeed && Number.isInteger(legacyId) && legacyId > 0) {
    try {
      const resolved = await resolveLegacyNeed(legacyId);
      if (resolved.opportunityId) {
        void router.replace(`/opportunities/${resolved.opportunityId}`);
        return;
      }
    } catch {
      // fall through to the list
    }
  }
  void router.replace('/opportunities');
});
</script>

<template>
  <el-card v-loading="resolving">
    <el-empty description="正在跳转到销售机会…" />
  </el-card>
</template>
