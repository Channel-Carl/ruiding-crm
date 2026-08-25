<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  cancelContract,
  completeContract,
  createReceipt,
  getContract,
  putInstallments,
  putItems,
  putParties,
  reverseReceipt,
  signContract,
  startPerformance,
  voidReceipt,
} from '../../api/contract';
import type { InstallmentWithDerived, ReceiptPublic } from '@ruiding/shared';
import { listReceipts } from '../../api/contract';
import { generateAssetsFromContractItem } from '../../api/asset';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));
const canEditAsset = computed(() => auth.canEdit('asset'));
const canGenerateAssets = computed(
  () =>
    canEditAsset.value &&
    detail.value &&
    ['signed', 'performing', 'completed'].includes(detail.value.status),
);

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '履约中',
  completed: '已完成',
  cancelled: '已作废',
};

const ROLE_LABELS: Record<string, string> = {
  seller: '销售方',
  buyer: '购买方',
  payer: '付款方',
  invoice_party: '开票方',
  end_user: '最终用户',
  receiver: '收货方',
};

const detail = ref<Awaited<ReturnType<typeof getContract>> | null>(null);
const installments = ref<InstallmentWithDerived[]>([]);
const receiptsByInstallment = ref<Record<number, ReceiptPublic[]>>({});
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);

const partiesText = ref('');
const itemsText = ref('');
const installmentsText = ref('');

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  try {
    detail.value = await getContract(Number(route.params.id));
    const feed = await import('../../api/contract').then((module) => module.listInstallments(detail.value!.id));
    installments.value = feed.items;
    for (const installment of installments.value) {
      receiptsByInstallment.value[incrementKey(installment.id)] = (await listReceipts(installment.id)).items;
    }
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载合同详情';
  } finally {
    loading.value = false;
  }
}

function incrementKey(id: number): number {
  return id;
}

onMounted(load);

function yuan(cents: number): string {
  return (cents / 100).toLocaleString();
}

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function promptInput(title: string, pattern?: RegExp, message?: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt(message ?? '请输入：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    ...(pattern ? { inputPattern: pattern, inputErrorMessage: '格式不正确' } : {}),
  });
  return value;
}

async function onSign() {
  if (!detail.value) return;
  const date = await promptInput('签署日期（YYYY-MM-DD）：', /^\d{4}-\d{2}-\d{2}$/);
  if (date === null) return;
  await run(
    () => signContract(detail.value!.id, { signDate: date, markLinkedOpportunitiesWon: true, rowVersion: detail.value!.rowVersion }),
    '已签署并联动商机成交',
  );
}

async function onStart() {
  if (!detail.value) return;
  await run(() => startPerformance(detail.value!.id, detail.value!.rowVersion), '已开始履约');
}

async function onComplete() {
  if (!detail.value) return;
  const note = await promptInput('完成说明（提前完成必须填写原因）：');
  if (note === null) return;
  await run(() => completeContract(detail.value!.id, { rowVersion: detail.value!.rowVersion, completionNote: note }), '已完成');
}

async function onCancel() {
  if (!detail.value) return;
  const reason = await promptInput('作废原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  await run(
    () => cancelContract(detail.value!.id, { rowVersion: detail.value!.rowVersion, reason }),
    '已作废',
  );
}

async function onSaveParties() {
  if (!detail.value) return;
  const parties = partiesText.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [organizationUnitId, role, nameSnapshot] = line.split(',').map((part) => part.trim());
      return { organizationUnitId: Number(organizationUnitId), role, nameSnapshot };
    });
  await run(() => putParties(detail.value!.id, parties, detail.value!.rowVersion), '合同方已保存');
}

async function onSaveItems() {
  if (!detail.value) return;
  const items = itemsText.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [seqNo, brand, model, description, quantity, unitYuan] = line.split(',').map((part) => part.trim());
      const quantityN = Number(quantity);
      const unitCents = Math.round(Number(unitYuan) * 100);
      return {
        seqNo: Number(seqNo),
        brandSnapshot: brand,
        modelSnapshot: model,
        description,
        quantity: quantityN,
        unitPriceCents: unitCents,
        amountCents: quantityN * unitCents,
      };
    });
  await run(() => putItems(detail.value!.id, items, detail.value!.rowVersion), '明细已保存');
}

async function onSaveInstallments() {
  if (!detail.value) return;
  const parsed = installmentsText.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', dueDate = '', yuanAmount = '0'] = line.split(',').map((part) => part.trim());
      return { seqNo: installments.value.length + 1, name, dueDate, amountCents: Math.round(Number(yuanAmount) * 100) };
    });
  await run(() => putInstallments(detail.value!.id, parsed, detail.value!.rowVersion), '回款计划已保存');
}

const expandedReceipts = ref<number | null>(null);

const shownReceipts = computed(() => {
  if (expandedReceipts.value === null) return {};
  const entry = receiptsByInstallment.value[expandedReceipts.value];
  return entry ? { [expandedReceipts.value]: entry } : {};
});

async function toggleReceipts(installmentId: number) {
  if (expandedReceipts.value === installmentId) {
    expandedReceipts.value = null;
    return;
  }
  expandedReceipts.value = installmentId;
  if (!receiptsByInstallment.value[installmentId]) {
    receiptsByInstallment.value[installmentId] = (await listReceipts(installmentId)).items;
  }
}

async function onRegisterReceipt(installment: InstallmentWithDerived) {  const raw = await promptInput(
    '登记回款',
    /^\d{4}-\d{2}-\d{2},\d+(\.\d+)?,(bank_transfer|cash|other)$/,
    '格式：日期(YYYY-MM-DD),金额(元),方式(bank_transfer/cash/other)',
  );
  if (raw === null || !detail.value) return;
  const [receivedDate, yuanAmount, method] = raw.split(',').map((part) => part.trim());
  await run(
    () =>
      createReceipt(installment.id, {
        receivedDate,
        amountCents: Math.round(Number(yuanAmount) * 100),
        method,
      }),
    '回款已登记',
  );
  await toggleReceipts(installment.id);
  await toggleReceipts(installment.id);
}

function receiptById(installmentId: number, receiptId: number): ReceiptPublic | null {
  return receiptsByInstallment.value[installmentId]?.find((receipt) => receipt.id === receiptId) ?? null;
}

async function onVoidReceipt(receipt: ReceiptPublic | null, installmentId: number) {
  if (!receipt) return;
  const reason = await promptInput('作废原因（不可恢复为未作废）：', /.+/, '必须填写原因');
  if (reason === null) return;
  await run(() => voidReceipt(receipt.id, reason), '已作废');
  receiptsByInstallment.value[installmentId] = (await listReceipts(installmentId)).items;
}

async function onReverseReceipt(receipt: ReceiptPublic | null, installmentId: number) {
  if (!receipt) return;
  const date = await promptInput('冲正日期（YYYY-MM-DD）：', /^\d{4}-\d{2}-\d{2}$/);
  if (date === null) return;
  await run(() => reverseReceipt(receipt.id, { receivedDate: date }), '已冲正');
  receiptsByInstallment.value[installmentId] = (await listReceipts(installmentId)).items;
}

async function onGenerateAssets(item: { id: number; quantity: number }) {
  if (!detail.value) return;
  const endUser = detail.value.parties.find((party) => party.role === 'end_user');
  if (!endUser) {
    ElMessage.error('合同缺少最终用户，无法生成设备');
    return;
  }
  const raw = await promptInput(
    '生成设备',
    /^\d+,(per_unit|batch)$/,
    `格式：数量(≤${item.quantity}),模式(per_unit|batch)`,
  );
  if (raw === null) return;
  const [quantityText, mode] = raw.split(',').map((part) => part.trim());
  const quantity = Number(quantityText);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > item.quantity) {
    ElMessage.error('数量无效');
    return;
  }
  try {
    const result = await generateAssetsFromContractItem(item.id, {
      quantity,
      mode: mode as 'per_unit' | 'batch',
      confirmEndUserOrganizationId: endUser.organizationUnitId,
    });
    ElMessage.success(`已生成 ${result.createdIds.length} 条设备记录`);
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '生成失败');
  }
}
</script>

<template>
  <el-card v-loading="loading">
    <template #header>
      <div class="header-row">
        <span>合同详情 {{ detail?.contractNo }}</span>
        <div v-if="canEdit && detail && !detail.archivedAt">
          <el-button v-if="detail.status === 'draft'" type="success" @click="onSign">签署</el-button>
          <el-button v-if="detail.status === 'signed'" @click="onStart">开始履约</el-button>
          <el-button v-if="detail.status === 'performing'" type="primary" plain @click="onComplete">完成</el-button>
          <el-button v-if="!['completed','cancelled'].includes(detail.status)" type="danger" plain @click="onCancel">作废</el-button>
          <el-button @click="router.back()">返回</el-button>
        </div>
        <el-button v-else @click="router.back()">返回</el-button>
      </div>
    </template>
    <el-empty v-if="notFound" description="合同不存在或已归档" />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <template v-else-if="detail">
      <el-alert
        v-for="(warning, index) in detail.warnings"
        :key="index"
        :title="warning"
        type="warning"
        :closable="false"
        show-icon
      />

      <section class="block">
        <h4>概览</h4>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="标题">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="状态">{{ STATUS_LABELS[detail.status] ?? detail.status }}</el-descriptions-item>
          <el-descriptions-item label="金额">{{ yuan(detail.amountCents) }} 元</el-descriptions-item>
          <el-descriptions-item label="签约/生效">{{ detail.signDate ?? '—' }} / {{ detail.effectiveDate ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="明细合计">{{ yuan(detail.derived.itemTotalCents) }} 元</el-descriptions-item>
          <el-descriptions-item label="计划/实收/未收">
            {{ yuan(detail.derived.plannedTotalCents) }} / {{ yuan(detail.derived.receivedTotalCents) }} /
            {{ yuan(detail.derived.outstandingCents) }} 元
          </el-descriptions-item>
          <el-descriptions-item label="付款条款">{{ detail.paymentTerms ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="关联商机">{{ detail.opportunityIds.join(', ') || '无' }}</el-descriptions-item>
        </el-descriptions>
      </section>

      <section class="block">
        <h4>合同方</h4>
        <el-table :data="detail.parties" size="small">
          <el-table-column label="角色" width="110">
            <template #default="{ row }">{{ ROLE_LABELS[row.role as string] ?? row.role }}</template>
          </el-table-column>
          <el-table-column prop="nameSnapshot" label="名称快照" />
        </el-table>
        <template v-if="canEdit && detail.status === 'draft'">
          <el-input v-model="partiesText" type="textarea" :rows="2" placeholder="每行：组织ID,角色(seller/buyer/end_user/payer/invoice_party/receiver),名称快照" />
          <el-button class="mt" size="small" type="primary" @click="onSaveParties">保存合同方</el-button>
        </template>
      </section>

      <section class="block">
        <h4>产品明细</h4>
        <el-table :data="detail.items" size="small">
          <el-table-column prop="seqNo" label="#" width="60" />
          <el-table-column prop="brandSnapshot" label="品牌" width="100" />
          <el-table-column prop="modelSnapshot" label="型号" width="100" />
          <el-table-column prop="description" label="描述" />
          <el-table-column prop="quantity" label="数量" width="70" />
          <el-table-column label="单价（元）" width="110">
            <template #default="{ row }">{{ yuan(row.unitPriceCents) }}</template>
          </el-table-column>
          <el-table-column label="行金额（元）" width="120">
            <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
          </el-table-column>
          <el-table-column v-if="canGenerateAssets" label="设备" width="110">
            <template #default="{ row }">
              <el-button
                size="small"
                link
                type="primary"
                data-testid="generate-assets"
                @click="onGenerateAssets(row)"
              >
                生成设备
              </el-button>
            </template>
          </el-table-column>
        </el-table>
        <template v-if="canEdit && detail.status === 'draft'">
          <el-input v-model="itemsText" type="textarea" :rows="2" placeholder="每行：序号,品牌,型号,描述,数量,单价（元）" />
          <el-button class="mt" size="small" type="primary" @click="onSaveItems">保存明细</el-button>
        </template>
      </section>

      <section class="block">
        <h4>回款计划与记录</h4>
        <el-table :data="installments" size="small">
          <el-table-column prop="seqNo" label="#" width="60" />
          <el-table-column prop="name" label="期次" />
          <el-table-column prop="dueDate" label="到期日" width="120" />
          <el-table-column label="应收（元）" width="110">
            <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">{{ row.status }}</template>
          </el-table-column>
          <el-table-column label="实收（元）" width="110">
            <template #default="{ row }">{{ yuan(row.receivedCents) }}</template>
          </el-table-column>
          <el-table-column v-if="canEdit && !['completed','cancelled'].includes(detail?.status ?? '')" label="操作" width="180">
            <template #default="{ row }">
              <el-button size="small" link type="primary" data-testid="register-receipt" @click="onRegisterReceipt(row)">登记</el-button>
              <el-button size="small" link @click="toggleReceipts(row.id)">明细</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-for="(receipts, installmentId) in shownReceipts" :key="installmentId">
          <el-table :data="receipts" size="small" class="mt">
            <el-table-column prop="receivedDate" label="日期" width="110" />
            <el-table-column label="金额（元）" width="110">
              <template #default="{ row }">{{ yuan(row.amountCents) }}{{ row.reversalOfReceiptId ? '（冲正）' : '' }}</template>
            </el-table-column>
            <el-table-column prop="method" label="方式" width="120" />
            <el-table-column label="状态" width="80">
              <template #default="{ row }">{{ row.voidedAt ? '已作废' : '有效' }}</template>
            </el-table-column>
            <el-table-column v-if="canEdit" label="操作" width="140">
              <template #default="{ row: receiptRow }">
                <template v-if="!receiptRow.voidedAt && !receiptRow.reversalOfReceiptId">
                  <el-button size="small" link type="warning" @click="onVoidReceipt(receiptById(Number(installmentId), receiptRow.id), Number(installmentId))">作废</el-button>
                  <el-button size="small" link type="danger" @click="onReverseReceipt(receiptById(Number(installmentId), receiptRow.id), Number(installmentId))">冲正</el-button>
                </template>
              </template>
            </el-table-column>
          </el-table>
        </div>
        <template v-if="canEdit && detail.status === 'draft'">
          <el-input v-model="installmentsText" type="textarea" :rows="2" placeholder="每行追加一期：名称,到期日(YYYY-MM-DD),金额（元）" />
          <el-button class="mt" size="small" type="primary" @click="onSaveInstallments">保存回款计划</el-button>
        </template>
      </section>
    </template>
  </el-card>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0;
}
.block {
  margin-top: 16px;
}
.mt {
  margin-top: 8px;
}
</style>
