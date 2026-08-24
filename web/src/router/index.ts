import { createRouter, createWebHistory } from 'vue-router';
import FoundationHomePage from '../modules/foundation/FoundationHomePage.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: FoundationHomePage },
    { path: '/:pathMatch(.*)*', name: 'spa-fallback', component: FoundationHomePage },
  ],
});
