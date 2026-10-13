<script setup lang="ts">
import type { ProductPublic } from '@ruiding/shared';
defineProps<{ candidates: ProductPublic[]; reason: string }>();
defineEmits<{ 'update:reason': [value: string]; select: [product: ProductPublic] }>();
</script>
<template>
  <section v-if="candidates.length" class="product-review">
    <el-alert type="warning" title="请核对以下已有产品，再决定是否新建" :closable="false" />
    <el-table :data="candidates" max-height="260" size="small">
      <el-table-column prop="brand" label="品牌" />
      <el-table-column prop="model" label="型号" />
      <el-table-column label="规格/配置"
        ><template #default="{ row }">{{
          row.specification || '未注明'
        }}</template></el-table-column
      >
      <el-table-column prop="name" label="名称" />
      <el-table-column label="操作" width="120"
        ><template #default="{ row }">
          <el-button link type="primary" @click="$emit('select', row)">使用已有</el-button>
          <span v-if="!row.isActive">（已停用）</span>
          <span v-else-if="!row.inventoryMode">（待配置）</span>
        </template></el-table-column
      >
    </el-table>
    <p>若已有档案不适用，请注明差异后再次保存。同品牌、同型号需要填写不同的规格/配置。</p>
    <el-input
      :model-value="reason"
      type="textarea"
      maxlength="1000"
      show-word-limit
      placeholder="坚持新建的说明，例如配置、量程或附件组合不同"
      @update:model-value="$emit('update:reason', $event)"
    />
  </section>
</template>
<style scoped>
.product-review {
  margin: 16px 0;
}
p {
  font-size: 13px;
  line-height: 1.6;
}
</style>
