import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useAuthStore = defineStore('auth', () => {
  const accountId = ref<number | null>(null);
  return { accountId };
});
