import { app } from './app';

export default {
  fetch: app.fetch,
  async scheduled(controller, _env, _ctx) {
    console.log(
      JSON.stringify({
        jobName: 'scheduled_dispatch',
        scheduledFor: new Date(controller.scheduledTime).toISOString(),
        status: 'noop',
        note: 'Cron jobs are implemented in slice 4',
      }),
    );
  },
} satisfies ExportedHandler<Env>;
