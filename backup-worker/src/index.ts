import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { buildBackupObjectKey, buildScheduledWorkflowId, requestD1Export } from './d1-export';

type BackupEnv = {
  BACKUP_WORKFLOW: Workflow;
  BACKUP_BUCKET: R2Bucket;
  D1_REST_API_TOKEN: string;
  ACCOUNT_ID: string;
  DATABASE_ID: string;
  DATABASE_NAME: string;
  ENVIRONMENT: string;
};

type BackupResult = {
  key: string;
  size: number;
  etag: string;
  bookmark: string;
};

export class D1BackupWorkflow extends WorkflowEntrypoint<BackupEnv> {
  override async run(event: WorkflowEvent<unknown>, step: WorkflowStep): Promise<BackupResult> {
    const request = {
      accountId: this.env.ACCOUNT_ID,
      databaseId: this.env.DATABASE_ID,
      apiToken: this.env.D1_REST_API_TOKEN,
    };

    const bookmark = await step.do(
      '启动 D1 完整导出',
      {
        retries: { limit: 5, delay: '10 seconds', backoff: 'exponential' },
        timeout: '2 minutes',
        sensitive: 'output',
      },
      async () => {
        const state = await requestD1Export(request);
        if (!state.bookmark) throw new Error('D1 导出未返回恢复书签。');
        return state.bookmark;
      },
    );

    const download = await step.do(
      '轮询 D1 导出状态',
      {
        retries: { limit: 30, delay: '10 seconds', backoff: 'constant' },
        timeout: '10 minutes',
        sensitive: 'output',
      },
      async () => {
        const state = await requestD1Export({ ...request, bookmark });
        if (state.status === 'error') {
          throw new NonRetryableError('Cloudflare D1 导出任务失败。');
        }
        if (!state.signedUrl) throw new Error('D1 导出仍在处理中。');
        return { signedUrl: state.signedUrl, filename: state.filename };
      },
    );

    return step.do(
      '保存完整 SQL 到私有 R2',
      {
        retries: { limit: 5, delay: '10 seconds', backoff: 'exponential' },
        timeout: '10 minutes',
      },
      async () => {
        const key = buildBackupObjectKey({
          environment: this.env.ENVIRONMENT,
          databaseName: this.env.DATABASE_NAME,
          timestamp: event.schedule ? new Date(event.schedule.scheduledTime) : event.timestamp,
          bookmark,
        });

        const existing = await this.env.BACKUP_BUCKET.head(key);
        if (existing) {
          return { key, size: existing.size, etag: existing.etag, bookmark };
        }

        const dumpResponse = await fetch(download.signedUrl);
        if (!dumpResponse.ok || !dumpResponse.body) {
          throw new Error(`下载 D1 SQL 失败（HTTP ${dumpResponse.status}）。`);
        }

        const stored = await this.env.BACKUP_BUCKET.put(key, dumpResponse.body, {
          httpMetadata: {
            contentType: 'application/sql; charset=utf-8',
            contentDisposition: `attachment; filename="${download.filename ?? `${this.env.DATABASE_NAME}.sql`}"`,
          },
          customMetadata: {
            database: this.env.DATABASE_NAME,
            environment: this.env.ENVIRONMENT,
            bookmark,
            createdAt: event.timestamp.toISOString(),
          },
        });
        if (!stored) throw new Error('R2 未返回已保存对象。');

        const result = { key, size: stored.size, etag: stored.etag, bookmark };
        console.log(JSON.stringify({ event: 'd1_backup_complete', ...result }));
        return result;
      },
    );
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response('Not found', { status: 404 });
  },

  async scheduled(controller: ScheduledController, env: BackupEnv): Promise<void> {
    const id = buildScheduledWorkflowId(controller.scheduledTime);

    try {
      await env.BACKUP_WORKFLOW.create({
        id,
        retention: {
          successRetention: '1 day',
          errorRetention: '3 days',
        },
      });
      console.log(JSON.stringify({ event: 'd1_backup_scheduled', workflowInstanceId: id }));
    } catch (error) {
      const existing = await env.BACKUP_WORKFLOW.get(id);
      const status = await existing.status();
      if (status.status === 'unknown') throw error;

      console.log(
        JSON.stringify({
          event: 'd1_backup_schedule_duplicate',
          workflowInstanceId: id,
          status: status.status,
        }),
      );
    }
  },
} satisfies ExportedHandler<BackupEnv>;
