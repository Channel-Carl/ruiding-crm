import { VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './app/App.vue';
import { prefetchBoot } from './lib/prefetch';
import { router } from './router';
import { queryClient } from './api/query-client';
import 'element-plus/es/components/message/style/css';
import 'element-plus/es/components/message-box/style/css';
import './styles/base.css';
import { recordTrace } from './lib/feedback-trace';

window.addEventListener('error', (event) => {
  if (event instanceof ErrorEvent)
    recordTrace({ kind: 'runtime_error', at: new Date().toISOString() });
});
window.addEventListener('unhandledrejection', () =>
  recordTrace({ kind: 'unhandled_rejection', at: new Date().toISOString() }),
);

prefetchBoot(router, window.location.pathname);

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(VueQueryPlugin, { queryClient });
app.mount('#app');
