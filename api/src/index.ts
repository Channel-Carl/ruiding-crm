import { app } from './app';
import { dispatchCronJobs } from './jobs/cron-dispatcher';

export default {
  fetch: app.fetch,
  async scheduled(controller, env, _ctx) {
    await dispatchCronJobs(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
