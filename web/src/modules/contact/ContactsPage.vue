<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessageBox } from 'element-plus';
import type { ContactPublic, ResearchTopicPublic } from '@ruiding/shared';
import {
  addAffiliation,
  archiveContact,
  createContact,
  endAffiliation,
  getContact,
  listContacts,
  mergeContact,
  patchAffiliation,
  previewContactMerge,
  putContactTopics,
  restoreContact,
  type ContactDetail,
} from '../../api/contact';
import { getTopicTree } from '../../api/catalog';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('customer_map'));
const canArchive = computed(() =>
  Boolean(auth.account?.isAdmin || auth.account?.permissions.some((item) => item.module === 'customer_map' && item.canArchive)),
);
const items = ref<ContactPublic[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const detail = ref<ContactDetail | null>(null);
const createOpen = ref(false);
const topics = ref<ResearchTopicPublic[]>([]);
const form = ref({
  name: '',
  title: '',
  phone: '',
  email: '',
  organizationUnitId: Number(route.query.organizationUnitId || 0) || 0,
  position: '',
  startDate: '',
});

const q = computed(() => String(route.query.q ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const includeDescendants = computed(() => route.query.includeDescendants === '1');
const title = computed(() => String(route.query.title ?? ''));
const includeArchived = computed(() => route.query.includeArchived === '1');

function flattenTopics(nodes: ResearchTopicPublic[]): ResearchTopicPublic[] {
  return nodes.flatMap((node) => [node, ...flattenTopics(node.children)]);
}

const topicOptions = computed(() => flattenTopics(topics.value));

function setQuery(next: Record<string, string | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (!value) delete query[key];
  }
  void router.replace({ query });
}

async function load(cursor?: string) {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listContacts({
      q: q.value || undefined,
      organizationUnitId: organizationUnitId.value || undefined,
      includeDescendants: includeDescendants.value ? 'true' : undefined,
      title: title.value || undefined,
      includeArchived: includeArchived.value ? 'true' : undefined,
      cursor,
    });
    items.value = cursor ? [...items.value, ...data.items] : data.items;
    nextCursor.value = data.page.nextCursor;
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载联系人';
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  try {
    topics.value = await getTopicTree();
  } catch {
    topics.value = [];
  }
  if (organizationUnitId.value) {
    form.value.organizationUnitId = Number(organizationUnitId.value);
    if (canEdit.value) {
      createOpen.value = true;
    }
  }
  await load();
});
watch([q, organizationUnitId, includeDescendants, title, includeArchived], () => {
  void load();
});

async function openDetail(id: number) {
  detail.value = await getContact(id);
}

async function createWithConfirm(confirmDuplicate = false) {
  return createContact({
    name: form.value.name,
    title: form.value.title || null,
    phone: form.value.phone || null,
    email: form.value.email || null,
    confirmDuplicate,
    affiliation: {
      organizationUnitId: form.value.organizationUnitId,
      position: form.value.position || null,
      startDate: form.value.startDate || null,
      isPrimary: true,
    },
  });
}

async function onCreate() {
  try {
    await createWithConfirm(false);
    createOpen.value = false;
    await load();
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmDuplicate) {
      await ElMessageBox.confirm(`可能重复：${error.envelope.error.fields.similarNames}。仍要创建？`, '重复预警');
      await createWithConfirm(true);
      createOpen.value = false;
      await load();
    } else {
      errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '创建失败';
    }
  }
}

async function onEnd(affiliationId: number) {
  if (!detail.value) return;
  const { value } = await ElMessageBox.prompt('结束日期 YYYY-MM-DD', '结束任职');
  await endAffiliation(detail.value.id, affiliationId, value);
  await openDetail(detail.value.id);
}

async function onSetPrimary(affiliationId: number) {
  if (!detail.value) return;
  await ElMessageBox.confirm('将取消原当前主要任职。确认切换？', '切换主要任职');
  await patchAffiliation(detail.value.id, affiliationId, { isPrimary: true });
  await openDetail(detail.value.id);
  await load();
}

async function onAddAffiliation() {
  if (!detail.value) return;
  const orgId = Number((await ElMessageBox.prompt('机构 ID', '新增任职')).value);
  const start = (await ElMessageBox.prompt('开始日期 YYYY-MM-DD，可空', '新增任职')).value;
  await addAffiliation(detail.value.id, {
    organizationUnitId: orgId,
    startDate: start || null,
    isPrimary: true,
  });
  await openDetail(detail.value.id);
  await load();
}

async function onTopics(topicIds: number[]) {
  if (!detail.value) return;
  const updated = await putContactTopics(detail.value.id, topicIds, detail.value.rowVersion);
  detail.value = updated;
  await load();
}

async function onArchive() {
  if (!detail.value) return;
  if (detail.value.archivedAt) {
    await restoreContact(detail.value.id, detail.value.rowVersion);
  } else {
    await ElMessageBox.confirm('归档后任职和研究方向历史仍会保留。确认归档？', '归档联系人');
    await archiveContact(detail.value.id, detail.value.rowVersion);
  }
  await load();
  detail.value = await getContact(detail.value.id);
}

async function onMerge() {
  if (!detail.value || !auth.isAdmin) return;
  const targetId = Number((await ElMessageBox.prompt('目标联系人 ID', '合并联系人')).value);
  const preview = await previewContactMerge(detail.value.id, targetId);
  await ElMessageBox.confirm(
    `将 ${preview.sourceName} 合并入 ${preview.targetName}。任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}。组织负责人不会被改写。`,
    '确认合并',
  );
  await mergeContact(detail.value.id, {
    targetId,
    rowVersion: preview.sourceRowVersion,
    targetRowVersion: preview.targetRowVersion,
    previewHash: preview.previewHash,
    reason: '界面合并',
  });
  await load();
  await openDetail(targetId);
}
</script>

<template>
  <el-container>
    <el-aside width="460px">
      <div class="filters">
        <el-input :model-value="q" placeholder="搜索姓名" @update:model-value="setQuery({ q: $event })" />
        <el-input :model-value="organizationUnitId" placeholder="机构 ID" @update:model-value="setQuery({ organizationUnitId: $event })" />
        <el-input :model-value="title" placeholder="职称" @update:model-value="setQuery({ title: $event })" />
        <el-checkbox :model-value="includeDescendants" @update:model-value="setQuery({ includeDescendants: $event ? '1' : undefined })">含下级</el-checkbox>
        <el-checkbox :model-value="includeArchived" @update:model-value="setQuery({ includeArchived: $event ? '1' : undefined })">含归档</el-checkbox>
        <el-button v-if="canEdit" type="primary" data-testid="contact-create" @click="createOpen = true">新建联系人</el-button>
      </div>
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
      <el-skeleton v-if="loading" :rows="6" animated />
      <el-empty v-else-if="items.length === 0" description="暂无联系人" />
      <el-table v-else :data="items" data-testid="contact-table" @row-click="(row: ContactPublic) => openDetail(row.id)">
        <el-table-column prop="name" label="姓名" />
        <el-table-column prop="title" label="职称" />
        <el-table-column label="主要单位">
          <template #default="{ row }">{{ (row.primaryOrganizationPath ?? []).join(' / ') }}</template>
        </el-table-column>
        <el-table-column prop="phone" label="电话" />
        <el-table-column prop="email" label="邮箱" />
      </el-table>
      <el-button v-if="nextCursor" :loading="loading" @click="load(nextCursor)">加载更多</el-button>
    </el-aside>
    <el-main>
      <el-empty v-if="!detail" description="选择联系人查看详情" />
      <el-card v-else data-testid="contact-detail">
        <template #header>{{ detail.name }}</template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="电话">{{ detail.phone || '—' }}</el-descriptions-item>
          <el-descriptions-item label="邮箱">{{ detail.email || '—' }}</el-descriptions-item>
          <el-descriptions-item label="最近联系">{{ detail.lastContactAt || '—' }}</el-descriptions-item>
          <el-descriptions-item label="归档">{{ detail.archivedAt ? '已归档' : '有效' }}</el-descriptions-item>
        </el-descriptions>
        <h4>研究方向</h4>
        <el-select
          :model-value="detail.topicIds ?? []"
          multiple
          filterable
          :disabled="!canEdit"
          placeholder="选择研究方向"
          @update:model-value="onTopics"
        >
          <el-option v-for="topic in topicOptions" :key="topic.id" :label="topic.path.join(' / ')" :value="topic.id" />
        </el-select>
        <h4>任职</h4>
        <el-table :data="detail.affiliations">
          <el-table-column label="单位">
            <template #default="{ row }">{{ row.organizationPath.join(' / ') }}</template>
          </el-table-column>
          <el-table-column prop="position" label="职务" />
          <el-table-column label="主要">
            <template #default="{ row }">{{ row.isPrimary ? '是' : '否' }}</template>
          </el-table-column>
          <el-table-column prop="startDate" label="开始" />
          <el-table-column prop="endDate" label="结束" />
          <el-table-column v-if="canEdit" label="操作" width="160">
            <template #default="{ row }">
              <el-button v-if="!row.endDate" link type="primary" @click="onEnd(row.id)">结束任职</el-button>
              <el-button v-if="!row.endDate && !row.isPrimary" link type="primary" @click="onSetPrimary(row.id)">设为主要</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div class="actions">
          <el-button v-if="canEdit" data-testid="contact-add-affiliation" @click="onAddAffiliation">新增任职</el-button>
          <el-button v-if="canArchive" @click="onArchive">{{ detail.archivedAt ? '恢复联系人' : '归档联系人' }}</el-button>
          <el-button v-if="auth.isAdmin" type="danger" @click="onMerge">合并联系人</el-button>
        </div>
      </el-card>
    </el-main>
    <el-dialog v-model="createOpen" title="新建联系人">
      <el-form label-position="top">
        <el-form-item label="姓名"><el-input v-model="form.name" data-testid="contact-name" /></el-form-item>
        <el-form-item label="职称"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="电话"><el-input v-model="form.phone" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="form.email" /></el-form-item>
        <el-form-item label="当前机构 ID"><el-input v-model.number="form.organizationUnitId" data-testid="contact-org-id" /></el-form-item>
        <el-form-item label="职务"><el-input v-model="form.position" /></el-form-item>
        <el-form-item label="任职开始"><el-input v-model="form.startDate" placeholder="YYYY-MM-DD" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
  </el-container>
</template>

<style scoped>
.filters { display: flex; flex-direction: column; gap: 8px; margin: 8px; }
.actions { margin-top: 12px; display: flex; gap: 8px; }
</style>
