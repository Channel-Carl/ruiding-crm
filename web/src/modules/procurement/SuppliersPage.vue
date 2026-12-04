<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: supplierColsAll,
  displayColumns: supplierColsDisplay,
  savePersonalConfig: saveSupplierPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetSupplierDefault,
  saveAsSystemDefault: saveSupplierSystem,
  isSavingSystem: isSupplierSavingSystem,
} = useListColumns('supplier-list', getListDefaultColumns('supplier-list'));
import {
  SUPPORTED_CURRENCIES,
  CURRENCY_CONFIG,
  type CurrencyCode,
  type SupplierPublic,
} from '@ruiding/shared';
import {
  archiveSupplier,
  createSupplier,
  listSuppliers,
  patchSupplier,
  restoreSupplier,
} from '../../api/supplier';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const canEdit = computed(() => auth.canEdit('procurement'));
const canArchive = computed(() => auth.canArchive('procurement'));

const items = ref<SupplierPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const loaded = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const editorOpen = ref(false);
const editing = ref<SupplierPublic | null>(null);
const form = ref({
  name: '',
  countryRegion: 'CN',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  defaultCurrency: 'CNY' as CurrencyCode,
  remark: '',
});

const { setQuery } = useListRouteQuery();

const q = computed(() => String(route.query.q ?? ''));
const defaultCurrency = computed(() => String(route.query.defaultCurrency ?? ''));
const isActive = computed(() => (route.query.isActive !== undefined ? route.query.isActive === '1' : undefined));
const includeArchived = computed(() => route.query.includeArchived === '1');
const page = computed(() => Number(route.query.page ?? '1') || 1);

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await requestTableRows(page.value, 20);
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载供应商列表');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
    loaded.value = true;
  }
}

const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => loaded.value && !loading.value,
  table: listTableRef,
});

onMounted(() => {
  void load();
});

watch(
  () => [q.value, defaultCurrency.value, isActive.value, includeArchived.value, page.value],
  () => {
    void load();
  },
);

function openCreate() {
  editing.value = null;
  form.value = {
    name: '',
    countryRegion: 'CN',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    defaultCurrency: 'CNY',
    remark: '',
  };
  editorOpen.value = true;
}

function openEdit(row: SupplierPublic) {
  editing.value = row;
  form.value = {
    name: row.name,
    countryRegion: row.countryRegion,
    contactName: row.contactName ?? '',
    contactPhone: row.contactPhone ?? '',
    contactEmail: row.contactEmail ?? '',
    defaultCurrency: row.defaultCurrency,
    remark: row.remark ?? '',
  };
  editorOpen.value = true;
}

async function save() {
  if (!form.value.name.trim()) {
    ElMessage.warning('请填写供应商名称');
    return;
  }
  try {
    if (editing.value) {
      await patchSupplier(editing.value.id, {
        name: form.value.name.trim(),
        countryRegion: form.value.countryRegion.trim() || 'CN',
        contactName: form.value.contactName.trim() || null,
        contactPhone: form.value.contactPhone.trim() || null,
        contactEmail: form.value.contactEmail.trim() || null,
        defaultCurrency: form.value.defaultCurrency,
        remark: form.value.remark.trim() || null,
        rowVersion: editing.value.rowVersion,
      });
      ElMessage.success('供应商已更新');
    } else {
      await createSupplier({
        name: form.value.name.trim(),
        countryRegion: form.value.countryRegion.trim() || 'CN',
        contactName: form.value.contactName.trim() || null,
        contactPhone: form.value.contactPhone.trim() || null,
        contactEmail: form.value.contactEmail.trim() || null,
        defaultCurrency: form.value.defaultCurrency,
        remark: form.value.remark.trim() || null,
      });
      ElMessage.success('供应商已创建');
    }
    editorOpen.value = false;
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存失败'));
  }
}

async function onArchive(row: SupplierPublic) {
  try {
    await ElMessageBox.confirm(
      `归档供应商「${row.name}」后，该供应商将不能被新采购单选择，但历史关联依然保留。确认归档？`,
      '归档供应商确认',
      { type: 'warning', confirmButtonText: '确认归档', confirmButtonClass: 'el-button--danger' },
    );
    await archiveSupplier(row.id, row.rowVersion);
    ElMessage.success('供应商已归档');
    await load();
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestore(row: SupplierPublic) {
  try {
    const { value: reason } = await ElMessageBox.prompt(
      '请输入恢复原因（选填）：',
      `恢复供应商「${row.name}」`,
      { confirmButtonText: '确认恢复', cancelButtonText: '取消' },
    );
    await restoreSupplier(row.id, row.rowVersion, reason?.trim() || undefined);
    ElMessage.success('供应商已恢复');
    await load();
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

function goToDetail(id: number) {
  void router.push(`/suppliers/${id}`);
}

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listSuppliers({
    q: q.value || undefined,
    defaultCurrency: (defaultCurrency.value as CurrencyCode) || undefined,
    isActive: isActive.value,
    includeArchived: includeArchived.value || undefined,
    page: requestedPage,
    pageSize: requestedSize,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="suppliers-page">
    <MotionReveal content-key="suppliers-head">
      <div class="page-head">
        <div>
          <h1>供应商管理</h1>
          <p class="hint">维护仪器、耗材及零部件原厂、进口代理与国内渠道商主数据。</p>
        </div>
        <el-button v-if="canEdit" type="primary" :icon="Plus" @click="openCreate">
          新建供应商
        </el-button>
      </div>
    </MotionReveal>

    <MotionReveal content-key="suppliers-filter" :delay="40">
      <el-card shadow="never" class="filter-card">
        <div class="filters">
          <el-input
            :model-value="q"
            placeholder="搜索供应商名称 / 联系人 / 电话"
            clearable
            style="width: 280px"
            @update:model-value="setQuery({ q: $event ? String($event) : undefined, page: 1 })"
          />
          <el-select
            :model-value="defaultCurrency || undefined"
            placeholder="结算币种"
            clearable
            style="width: 140px"
            @update:model-value="setQuery({ defaultCurrency: $event ? String($event) : undefined, page: 1 })"
          >
            <el-option
              v-for="code in SUPPORTED_CURRENCIES"
              :key="code"
              :label="`${code} (${CURRENCY_CONFIG[code].name})`"
              :value="code"
            />
          </el-select>
          <el-select
            :model-value="isActive === undefined ? undefined : isActive ? '1' : '0'"
            placeholder="状态"
            clearable
            style="width: 120px"
            @update:model-value="setQuery({ isActive: $event ? String($event) : undefined, page: 1 })"
          >
            <el-option label="正常" value="1" />
            <el-option label="停用" value="0" />
          </el-select>
          <el-checkbox
            :model-value="includeArchived"
            style="margin-left: 8px"
            @update:model-value="setQuery({ includeArchived: $event ? '1' : undefined, page: 1 })"
          >
            含已归档
          </el-checkbox>
          <ListColumnSettingPopover
            :all-columns="supplierColsAll"
            :is-saving-system="isSupplierSavingSystem"
            @save-personal="saveSupplierPersonal"
            @reset-default="resetSupplierDefault"
            @save-system="saveSupplierSystem"
          />
        </div>
      </el-card>
    </MotionReveal>

    <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`" :delay="80">
      <el-card shadow="never" class="table-card">
        <el-alert
          v-if="errorMessage && !forbiddenEmpty"
          type="error"
          :title="errorMessage"
          show-icon
          :closable="false"
          style="margin-bottom: 12px"
        />

        <el-empty
          v-if="!loading && items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '暂无供应商数据')"
        />

        <ListTable
          table-id="suppliers"
          @update:active="tableViewActive = $event"
          :page-size="20"
          :load-page="loadTablePage"
          :save-width="saveDraggedWidth"
          v-else
          ref="listTableRef"
          v-loading="loading"
          :data="items"
          style="width: 100%"
          @scroll="onTableScroll"
        >
          <template v-for="col in supplierColsDisplay" :key="col.key">
            <ListTableColumn
              field="name"
              v-if="col.key === 'name'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 200"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-link type="primary" @click="goToDetail(row.id)">{{ row.name }}</el-link>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="brands"
              :value="(row) => row.brands?.map((brand: { brand: string }) => brand.brand)"
              v-else-if="col.key === 'brands'"
              :label="col.title"
              :width="col.draggedWidth"
              :min-width="col.width || 200"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <div v-if="row.brands && row.brands.length > 0" class="supplier-brands-cell">
                  <div
                    v-for="b in row.brands.slice(0, 2)"
                    :key="b.brand"
                    class="brand-tag-line"
                  >
                    <span class="brand-name-text">{{ b.brand }}</span>
                    <el-tag
                      :type="b.isDefault ? 'success' : 'info'"
                      size="small"
                      effect="plain"
                      class="brand-role-tag"
                    >
                      {{ b.remark || (b.isDefault ? '直采原厂' : '国内总代') }}
                    </el-tag>
                  </div>
                  <el-popover
                    v-if="row.brands.length > 2"
                    placement="top-start"
                    :width="260"
                    trigger="hover"
                  >
                    <template #reference>
                      <el-link type="primary" :underline="false" style="font-size: 12px; margin-top: 2px">
                        +{{ row.brands.length - 2 }} 个品牌
                      </el-link>
                    </template>
                    <div class="popover-brands-list">
                      <div
                        v-for="b in row.brands"
                        :key="b.brand"
                        class="popover-brand-item"
                      >
                        <span style="font-weight: 500">{{ b.brand }}</span>
                        <el-tag :type="b.isDefault ? 'success' : 'info'" size="small">
                          {{ b.remark || (b.isDefault ? '直采原厂' : '国内总代') }}
                        </el-tag>
                      </div>
                    </div>
                  </el-popover>
                </div>
                <span v-else style="color: var(--rd-muted)">-</span>
              </template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'countryRegion'"
              prop="countryRegion"
              :label="col.title"
              :width="col.width || 100"
              :resize-min-width="col.minWidth"
            />
            <ListTableColumn
              v-else-if="col.key === 'contactName'"
              prop="contactName"
              :label="col.title"
              :width="col.width || 120"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ row.contactName || '-' }}</template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'contactPhone'"
              prop="contactPhone"
              :label="col.title"
              :width="col.width || 140"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">{{ row.contactPhone || '-' }}</template>
            </ListTableColumn>
            <ListTableColumn
              v-else-if="col.key === 'defaultCurrency'"
              prop="defaultCurrency"
              :label="col.title"
              :width="col.width || 100"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag size="small" type="info">{{ row.defaultCurrency }}</el-tag>
              </template>
            </ListTableColumn>
            <ListTableColumn
              field="status"
              :value="(row) => row.archivedAt ? '已归档' : row.isActive ? '正常' : '停用'"
              v-else-if="col.key === 'status'"
              :label="col.title"
              :width="col.width || 95"
              :resize-min-width="col.minWidth"
            >
              <template #default="{ row }">
                <el-tag v-if="row.archivedAt" type="info" size="small">已归档</el-tag>
                <el-tag v-else :type="row.isActive ? 'success' : 'info'" size="small">
                  {{ row.isActive ? '正常' : '停用' }}
                </el-tag>
              </template>
            </ListTableColumn>
          </template>
          <el-table-column v-if="canEdit || canArchive" label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <template v-if="row.archivedAt">
                <el-button v-if="canArchive" link type="primary" @click="onRestore(row)">恢复</el-button>
              </template>
              <template v-else>
                <el-button v-if="canEdit" link type="primary" @click="openEdit(row)">编辑</el-button>
                <el-button v-if="canArchive" link type="danger" @click="onArchive(row)">
                  归档
                </el-button>
              </template>
            </template>
          </el-table-column>
        <RelatedQueryColumn entity-type="supplier" />
        </ListTable>

        <div v-if="total > 0" class="pagination-bar">
          <el-pagination
            v-if="!tableViewActive"
            :current-page="page"
            :page-size="20"
            :total="total"
            layout="total, prev, pager, next"
            @current-change="setQuery({ page: $event })"
          />
        </div>
      </el-card>
    </MotionReveal>

    <el-dialog
      v-model="editorOpen"
      :title="editing ? '编辑供应商' : '新建供应商'"
      width="520px"
      append-to-body
    >
      <el-form label-width="90px">
        <el-form-item label="名称" required>
          <el-input v-model="form.name" placeholder="供应商规范名称" maxlength="100" />
        </el-form-item>
        <el-form-item label="国家/地区">
          <el-input v-model="form.countryRegion" placeholder="例如 CN、US、DE、JP" maxlength="10" />
        </el-form-item>
        <el-form-item label="联系人">
          <el-input v-model="form.contactName" placeholder="对接销售/业务联系人" maxlength="50" />
        </el-form-item>
        <el-form-item label="电话">
          <el-input v-model="form.contactPhone" placeholder="手机或固定电话" maxlength="50" />
        </el-form-item>
        <el-form-item label="邮箱">
          <el-input v-model="form.contactEmail" placeholder="业务邮箱" maxlength="100" />
        </el-form-item>
        <el-form-item label="默认币种" required>
          <el-select v-model="form.defaultCurrency" style="width: 100%">
            <el-option
              v-for="code in SUPPORTED_CURRENCIES"
              :key="code"
              :label="`${code} - ${CURRENCY_CONFIG[code].name} (${CURRENCY_CONFIG[code].symbol})`"
              :value="code"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" type="textarea" :rows="3" maxlength="500" placeholder="供应商合作背景、代理资质等" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.suppliers-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.page-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}
.page-head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}
.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}
.filter-card :deep(.el-card__body) {
  padding: 12px 16px;
}
.filters {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.supplier-brands-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.brand-tag-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.brand-name-text {
  font-size: 13px;
  color: var(--rd-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 120px;
}

.brand-role-tag {
  font-size: 11px;
  padding: 0 4px;
  height: 20px;
  line-height: 18px;
}

.popover-brands-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.popover-brand-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}
</style>
