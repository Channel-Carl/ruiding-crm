<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { ContactPublic } from '@ruiding/shared';
import {
  archiveContact,
  createContact,
  getContact,
  listContacts,
  mergeContact,
  previewContactMerge,
  restoreContact,
  type ContactDetail,
} from '../../api/contact';
import { getOrg, searchOrgs } from '../../api/organization';
import { listOpps } from '../../api/opportunity';
import { createActivity } from '../../api/work';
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
const form = ref({
  name: '',
  phone: '',
  email: '',
  remark: '',
  organizationUnitId: Number(route.query.organizationUnitId || 0) || 0,
  organizationLabel: '',
});

const openContactId = computed(() => Number(route.query.contactId || 0) || null);
const orgFilterLabel = ref('');

const q = computed(() => String(route.query.q ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const includeDescendants = computed(() => route.query.includeDescendants === '1');
const includeArchived = computed(() => route.query.includeArchived === '1');

async function resolveOrgLabel(orgId: number): Promise<string> {
  if (!orgId) return '';
  try {
    const org = await getOrg(orgId);
    return org.path.join(' / ');
  } catch {
    return `机构 #${orgId}`;
  }
}

async function searchOrganization(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / '), id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickOrganization(item: { id: number; value: string }) {
  form.value.organizationUnitId = item.id;
  form.value.organizationLabel = item.value;
}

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
  if (organizationUnitId.value) {
    form.value.organizationUnitId = Number(organizationUnitId.value);
    form.value.organizationLabel = await resolveOrgLabel(form.value.organizationUnitId);
    orgFilterLabel.value = form.value.organizationLabel;
    if (canEdit.value) {
      createOpen.value = true;
    }
  }
  await load();
  if (openContactId.value) {
    await openDetail(openContactId.value);
  }
});
watch([q, organizationUnitId, includeDescendants, includeArchived], () => {
  void load();
});
watch(openContactId, async (id) => {
  if (id) await openDetail(id);
  else detail.value = null;
});

async function openDetail(id: number) {
  detail.value = await getContact(id);
}

async function createWithConfirm(confirmDuplicate = false) {
  return createContact({
    name: form.value.name || undefined,
    phone: form.value.phone || null,
    email: form.value.email || null,
    remark: form.value.remark || null,
    confirmDuplicate,
    affiliation: form.value.organizationUnitId
      ? {
          organizationUnitId: form.value.organizationUnitId,
          isPrimary: true,
        }
      : undefined,
  });
}

async function onCreate() {
  try {
    const created = await createWithConfirm(false);
    createOpen.value = false;
    form.value = {
      name: '',
      phone: '',
      email: '',
      remark: '',
      organizationUnitId: form.value.organizationUnitId,
      organizationLabel: form.value.organizationLabel,
    };
    await load();
    await openDetail(created.id);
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
  const { value } = await ElMessageBox.prompt('搜索并输入要并入的联系人姓名后，请改用列表选择。先输入目标联系人姓名：', '合并联系人');
  const hits = await listContacts({ q: value.trim() });
  const target = hits.items.find((item) => item.id !== detail.value!.id);
  if (!target) {
    ElMessage.error('没有找到可合并的联系人');
    return;
  }
  const preview = await previewContactMerge(detail.value.id, target.id);
  await ElMessageBox.confirm(
    `将 ${preview.sourceName} 合并入 ${preview.targetName}。任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}。组织负责人不会被改写。`,
    '确认合并',
  );
  await mergeContact(detail.value.id, {
    targetId: target.id,
    rowVersion: preview.sourceRowVersion,
    targetRowVersion: preview.targetRowVersion,
    previewHash: preview.previewHash,
    reason: '界面合并',
  });
  await load();
  await openDetail(target.id);
}

function primaryOrgId(contact: ContactDetail): number | null {
  const primary = contact.affiliations.find((item) => item.isPrimary && !item.endDate);
  return primary?.organizationUnitId ?? contact.affiliations[0]?.organizationUnitId ?? null;
}

function onCreateNeed() {
  if (!detail.value) return;
  const orgId = primaryOrgId(detail.value);
  void router.push({
    path: '/opportunities',
    query: {
      create: '1',
      primaryContactId: String(detail.value.id),
      ...(orgId ? { organizationUnitId: String(orgId) } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// 6E: quick follow-up ("记跟进") — write a note, set next date, done.
// ---------------------------------------------------------------------------
const followUpOpen = ref(false);
const followUpForm = ref({ content: '', nextFollowUpAt: '', opportunityId: 0, opportunityLabel: '' });
const followUpOppHits = ref<Array<{ id: number; title: string; organizationUnitId: number }>>([]);

async function onOpenFollowUp() {
  followUpForm.value = { content: '', nextFollowUpAt: '', opportunityId: 0, opportunityLabel: '' };
  followUpOppHits.value = [];
  followUpOpen.value = true;
  const orgId = detail.value ? primaryOrgId(detail.value) : null;
  if (!orgId) return;
  try {
    const data = await listOpps({
      organizationUnitId: orgId,
      status: 'open',
      pageSize: 5,
    });
    followUpOppHits.value = data.items.map((item) => ({
      id: item.id,
      title: item.title,
      organizationUnitId: item.organizationUnitId,
    }));
  } catch {
    followUpOppHits.value = [];
  }
}

async function onSaveFollowUp() {
  if (!detail.value) return;
  try {
    await createActivity({
      type: 'note',
      occurredAt: new Date().toISOString(),
      contactId: detail.value.id,
      organizationUnitId: primaryOrgId(detail.value) ?? undefined,
      opportunityId: followUpForm.value.opportunityId || undefined,
      subject: '跟踪记录',
      content: followUpForm.value.content.trim() || '—',
      createTask: followUpForm.value.nextFollowUpAt
        ? {
            title: `回访：${followUpForm.value.opportunityLabel || detail.value.name}`,
            dueAt: new Date(followUpForm.value.nextFollowUpAt).toISOString(),
          }
        : null,
    });
    followUpOpen.value = false;
    ElMessage.success('跟进已记录');
    await openDetail(detail.value.id);
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '记录失败');
  }
}
</script>

<template>
  <div class="page-split">
    <aside class="page-split__aside page-split__aside--wide">
      <div class="page-split__filters">
        <el-input :model-value="q" placeholder="搜索姓名" @update:model-value="setQuery({ q: $event })" />
        <el-autocomplete
          v-model="orgFilterLabel"
          :fetch-suggestions="searchOrganization"
          placeholder="筛选所属机构"
          clearable
          @select="(item: { id: number; value: string }) => setQuery({ organizationUnitId: String(item.id) })"
          @clear="setQuery({ organizationUnitId: undefined })"
        />
        <el-checkbox :model-value="includeDescendants" @update:model-value="setQuery({ includeDescendants: $event ? '1' : undefined })">含下级</el-checkbox>
        <el-checkbox :model-value="includeArchived" @update:model-value="setQuery({ includeArchived: $event ? '1' : undefined })">含已归档</el-checkbox>
        <el-button v-if="canEdit" type="primary" data-testid="contact-create" @click="createOpen = true">新建联系人</el-button>
      </div>
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
      <el-skeleton v-if="loading" :rows="6" animated />
      <el-empty v-else-if="items.length === 0" description="暂无联系人" />
      <el-table v-else :data="items" data-testid="contact-table" @row-click="(row: ContactPublic) => openDetail(row.id)">
        <el-table-column prop="name" label="姓名" />
        <el-table-column label="所属机构">
          <template #default="{ row }">{{ (row.primaryOrganizationPath ?? []).join(' / ') || '—' }}</template>
        </el-table-column>
        <el-table-column prop="phone" label="电话" />
        <el-table-column prop="email" label="邮箱" />
      </el-table>
      <el-button v-if="nextCursor" :loading="loading" @click="load(nextCursor)">加载更多</el-button>
    </aside>
    <main class="page-split__main">
      <el-empty v-if="!detail" description="选择联系人查看详情" />
      <el-card v-else data-testid="contact-detail">
        <template #header>{{ detail.name }}</template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="电话">{{ detail.phone || '—' }}</el-descriptions-item>
          <el-descriptions-item label="邮箱">{{ detail.email || '—' }}</el-descriptions-item>
          <el-descriptions-item label="备注">{{ detail.remark || '—' }}</el-descriptions-item>
          <el-descriptions-item label="最近联系">{{ detail.lastContactAt || '—' }}</el-descriptions-item>
          <el-descriptions-item label="归档">{{ detail.archivedAt ? '已归档' : '有效' }}</el-descriptions-item>
        </el-descriptions>
        <h4>任职机构</h4>
        <el-table :data="detail.affiliations">
          <el-table-column label="单位">
            <template #default="{ row }">{{ row.organizationPath.join(' / ') }}</template>
          </el-table-column>
          <el-table-column label="主要">
            <template #default="{ row }">{{ row.isPrimary ? '是' : '否' }}</template>
          </el-table-column>
        </el-table>
        <div class="actions">
          <el-button v-if="canEdit" type="primary" data-testid="contact-log-followup" @click="onOpenFollowUp">
            记跟进
          </el-button>
          <el-button v-if="canEdit && auth.canEdit('research')" data-testid="contact-create-need" @click="onCreateNeed">
            新建销售机会
          </el-button>
          <el-button v-if="canArchive" @click="onArchive">{{ detail.archivedAt ? '恢复联系人' : '归档联系人' }}</el-button>
          <el-button v-if="auth.isAdmin" type="danger" @click="onMerge">合并联系人</el-button>
        </div>
      </el-card>
    </main>
    <el-dialog v-model="followUpOpen" title="记跟进" width="420px">
      <el-form label-position="top">
        <el-form-item v-if="followUpOppHits.length" label="关联销售机会（可空）">
          <el-select v-model="followUpForm.opportunityId" placeholder="仅本机构在跟机会" clearable style="width: 100%">
            <el-option
              v-for="item in followUpOppHits"
              :key="item.id"
              :label="item.title"
              :value="item.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="跟进内容"><el-input v-model="followUpForm.content" type="textarea" :rows="3" placeholder="写几句话即可" /></el-form-item>
        <el-form-item label="下次跟踪日期（可空）">
          <el-date-picker
            v-model="followUpForm.nextFollowUpAt"
            type="datetime"
            placeholder="选择日期时间"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="followUpOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-followup-save" @click="onSaveFollowUp">保存</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="createOpen" title="新建联系人" width="480px">
      <el-form label-position="top">
        <el-form-item label="姓名"><el-input v-model="form.name" data-testid="contact-name" /></el-form-item>
        <el-form-item label="所属机构">
          <el-autocomplete
            v-model="form.organizationLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="搜索机构名称"
            style="width: 100%"
            @select="onPickOrganization"
          />
        </el-form-item>
        <el-form-item label="电话"><el-input v-model="form.phone" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="form.email" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="form.remark" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.actions { margin-top: 12px; display: flex; gap: 8px; flex-wrap: wrap; }
h4 { margin: 16px 0 8px; font-size: 14px; font-weight: 600; }
</style>
