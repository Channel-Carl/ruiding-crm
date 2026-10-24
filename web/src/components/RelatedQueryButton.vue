<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { RELATION_ENTITY_TYPES, type RelationEntityType } from '@ruiding/shared';

const props = withDefaults(
  defineProps<{
    entityType: string;
    entityId: number | string | null | undefined;
    plain?: boolean;
    size?: '' | 'small' | 'default' | 'large';
  }>(),
  {
    plain: false,
    size: undefined,
  },
);
const router = useRouter();
const type = computed(() =>
  props.entityType === 'organization' ? 'organization_unit' : props.entityType,
);
const supported = computed(
  () => props.entityId != null && RELATION_ENTITY_TYPES.includes(type.value as RelationEntityType),
);
function open() {
  void router.push({
    hash: `#relations/${type.value}/${encodeURIComponent(String(props.entityId))}`,
  });
}
</script>

<template>
  <el-button
    v-if="supported"
    :link="!plain"
    :plain="plain"
    :size="size"
    type="primary"
    class="related-query-button"
    @click.stop="open"
    >全局联查</el-button
  >
</template>

<style scoped>
.related-query-button {
  margin-left: 8px;
  font-size: 12px;
  white-space: nowrap;
}
</style>
