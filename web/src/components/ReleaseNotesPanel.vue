<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { getReleases, readReleases } from '../api/release-notes';
import { formatApiError } from '../lib/api-error';
import { useAuthStore } from '../stores/auth';
const props = defineProps<{ pending?: boolean }>();
const emit = defineEmits<{ confirmed: [] }>();
const auth = useAuthStore();
const queryClient = useQueryClient();
const page = ref(1);
const saving = ref(false);
const saveError = ref('');
const query = useQuery({
  queryKey: computed(() => ['releases', auth.account?.id, !!props.pending, page.value]),
  queryFn: ({ signal }) => getReleases(page.value, !!props.pending, signal),
  retry: false,
  refetchOnMount: props.pending ? false : true,
});
const rows = computed(() => query.data.value?.items ?? []);
const unread = computed(() => rows.value.filter((r) => !r.read).map((r) => r.releaseId));
const labels = { feature: '新增', fix: '修复', optimize: '优化' };
async function confirm() {
  saving.value = true;
  saveError.value = '';
  try {
    await readReleases(unread.value);
    emit('confirmed');
    await queryClient.invalidateQueries({ queryKey: ['releases'] });
  } catch (error) {
    saveError.value = formatApiError(error, '没有保存成功，请重试');
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <div v-loading="query.isFetching.value" class="release-panel">
    <el-alert
      v-if="query.isError.value"
      :title="formatApiError(query.error.value, '更新记录加载失败')"
      type="error"
      :closable="false"
      ><el-button link @click="query.refetch()">重新加载</el-button></el-alert
    >
    <el-empty v-else-if="query.isSuccess.value && !rows.length" description="暂无可查看的更新" />
    <el-timeline v-else>
      <el-timeline-item
        v-for="release in rows"
        :key="release.releaseId"
        :timestamp="
          new Date(release.releasedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
        "
        placement="top"
      >
        <h3>
          {{ release.title }} · {{ release.releaseId }}
          <el-tag v-if="!release.read" size="small">未读</el-tag>
        </h3>
        <p v-for="item in release.items" :key="item.id">
          <el-tag size="small" type="info">{{ labels[item.category] }}</el-tag> {{ item.content }}
        </p>
      </el-timeline-item>
    </el-timeline>
    <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" />
    <div class="release-footer">
      <el-pagination
        v-if="query.data.value && query.data.value.total > 20"
        v-model:current-page="page"
        layout="prev, pager, next"
        :page-size="20"
        :total="query.data.value.total"
        :disabled="saving"
      />
      <el-button
        v-if="unread.length"
        type="primary"
        :disabled="query.isFetching.value"
        :loading="saving"
        @click="confirm"
        >{{ pending ? '我知道了' : '确认本页已读' }}</el-button
      >
    </div>
  </div>
</template>
<style scoped>
.release-panel {
  min-height: 100px;
}
h3 {
  margin: 0 0 12px;
  font-size: 16px;
}
p {
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.release-footer {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 16px;
}
</style>
