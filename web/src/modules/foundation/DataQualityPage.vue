<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import type { FoundationQualityIssue } from '@ruiding/shared';
import { getFoundationQuality } from '../../api/foundation';
import { ApiClientError } from '../../api/client';

const issues = ref<FoundationQualityIssue[]>([]);
const loading = ref(false);
const errorMessage = ref('');

const groups = computed(() => {
  const titles = [
    '无主要任职联系人',
    '缺负责人重点机构',
    '缺联系方式联系人',
    '潜在重复机构',
    '潜在重复联系人',
  ];
  return titles.map((title) => ({
    title,
    items: issues.value.filter((item) => item.title === title),
  }));
});

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    issues.value = (await getFoundationQuality()).issues;
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError ? error.envelope.error.message : '无法加载数据质量';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});
</script>

<template>
  <el-card>
    <template #header>数据质量</template>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="8" animated />
    <el-empty v-else-if="issues.length === 0" description="当前没有数据质量问题" />
    <div v-else>
      <section v-for="group in groups" :key="group.title" class="group">
        <h3>{{ group.title }}</h3>
        <el-empty v-if="group.items.length === 0" :description="`没有${group.title}`" />
        <el-table v-else :data="group.items">
          <el-table-column prop="name" label="对象" />
          <el-table-column prop="summary" label="说明" />
          <el-table-column label="操作">
            <template #default="{ row }">
              <RouterLink :to="row.href">查看</RouterLink>
            </template>
          </el-table-column>
        </el-table>
      </section>
    </div>
  </el-card>
</template>

<style scoped>
.group { margin-bottom: 24px; }
</style>
