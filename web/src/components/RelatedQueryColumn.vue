<script setup lang="ts">
import { useResponsive } from '../composables/useResponsive';
import RelatedQueryButton from './RelatedQueryButton.vue';

defineProps<{ entityType?: string; idField?: string; typeField?: string }>();
const { isMobile } = useResponsive();
</script>

<template>
  <el-table-column label="联查" width="108" :fixed="isMobile ? false : 'right'" align="center">
    <template #default="{ row }">
      <RelatedQueryButton
        :entity-type="typeField ? row[typeField] : (entityType ?? '')"
        :entity-id="row[idField ?? 'id']"
      />
    </template>
  </el-table-column>
</template>
