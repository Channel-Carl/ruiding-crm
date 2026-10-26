<script setup lang="ts">
import { computed } from 'vue';
import { useAuthStore } from '../../stores/auth';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import ReleaseNotesPanel from '../../components/ReleaseNotesPanel.vue';
import { getSystemTabs } from './system-tabs';
const auth = useAuthStore();
const tabs = computed(() => getSystemTabs(auth.isAdmin));
</script>
<template>
  <section class="page">
    <ModuleNavTabs :tabs="tabs" /><el-card
      ><h2>更新日志</h2>
      <ReleaseNotesPanel
    /></el-card>
  </section>
</template>
