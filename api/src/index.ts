import { app } from './app';
import { dispatchCronJobs } from './jobs/cron-dispatcher';

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (env.ENVIRONMENT !== 'local' && url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (isApiPath(url.pathname)) {
      return app.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, _ctx) {
    await dispatchCronJobs(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
