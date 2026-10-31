<script setup lang="ts">
import { ref, watch } from 'vue';
import { listContacts } from '../api/contact';

type ContactSuggestion = {
  value: string;
  contactId: number;
};

const props = withDefaults(
  defineProps<{
    modelValue: number | null;
    label: string;
    organizationUnitId?: number | null;
    allowGlobal?: boolean;
    disabled?: boolean;
    placeholder?: string;
  }>(),
  {
    organizationUnitId: null,
    allowGlobal: false,
    disabled: false,
    placeholder: '搜索联系人姓名（可空）',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: number | null];
  'update:label': [value: string];
}>();

const inputLabel = ref(props.label);

watch(
  () => props.label,
  (value) => {
    inputLabel.value = value;
  },
);

function formatLabel(contact: {
  name: string;
  title: string | null;
  primaryOrganizationPath?: string[];
}): string {
  const details = [contact.title, (contact.primaryOrganizationPath ?? []).join(' / ')]
    .filter(Boolean)
    .join(' · ');
  return details ? `${contact.name} — ${details}` : contact.name;
}

async function fetchSuggestions(
  query: string,
  callback: (items: ContactSuggestion[]) => void,
) {
  if (!props.organizationUnitId && !props.allowGlobal) {
    callback([]);
    return;
  }
  try {
    const data = await listContacts({
      q: query.trim() || undefined,
      organizationUnitId: props.organizationUnitId ? String(props.organizationUnitId) : undefined,
      includeDescendants: props.organizationUnitId ? 'true' : undefined,
      pageSize: '20',
    });
    callback(
      data.items.map((contact) => ({
        value: formatLabel(contact),
        contactId: contact.id,
      })),
    );
  } catch {
    callback([]);
  }
}

function onInput(value: string) {
  emit('update:label', value);
  if (props.modelValue !== null) {
    emit('update:modelValue', null);
  }
}

function onSelect(item: ContactSuggestion) {
  inputLabel.value = item.value;
  emit('update:label', item.value);
  emit('update:modelValue', item.contactId);
}

function onClear() {
  inputLabel.value = '';
  emit('update:label', '');
  emit('update:modelValue', null);
}
</script>

<template>
  <el-autocomplete
    v-model="inputLabel"
    :fetch-suggestions="fetchSuggestions"
    :placeholder="organizationUnitId || allowGlobal ? placeholder : '请先选择所属机构'"
    :disabled="disabled || (!organizationUnitId && !allowGlobal)"
    clearable
    style="width: 100%"
    @input="onInput"
    @select="onSelect"
    @clear="onClear"
  />
</template>
