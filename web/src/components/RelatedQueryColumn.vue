<script setup lang="ts">
import RelatedQueryButton from './RelatedQueryButton.vue';
defineProps<{ entityType?: string; idField?: string; typeField?: string }>();
</script>
<template>
  <el-table-column label="联查" width="108" fixed="right" align="center">
    <template #default="{ row }">
      <RelatedQueryButton
        :entity-type="typeField ? row[typeField] : (entityType ?? '')"
        :entity-id="row[idField ?? 'id']"
      />
    </template>
  </el-table-column>
</template>
