import { describe, expect, it, vi } from 'vitest';
import backupWorker, { D1BackupWorkflow } from '../../backup-worker/src/index';

describe('backup execution provenance', () => {
  it('emits a safe terminal failure tied to the workflow instance and preserves the error', async () => {
    const workflow = Object.create(D1BackupWorkflow.prototype) as D1BackupWorkflow;
    Object.defineProperty(workflow, 'env', {
      value: { ENVIRONMENT: 'preview', D1_REST_API_TOKEN: 'private-token' },
    });
    const failure = new Error('signedUrl=private-download&token=private-token');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(
        workflow.run(
          {
            instanceId: 'backup-instance-1',
            timestamp: new Date('2026-10-16T00:00:00Z'),
            payload: {},
          } as Parameters<D1BackupWorkflow['run']>[0],
          {
            do: async () => {
              throw failure;
            },
          } as unknown as Parameters<D1BackupWorkflow['run']>[1],
        ),
      ).rejects.toBe(failure);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          event: 'd1_backup_failed',
          workflowInstanceId: 'backup-instance-1',
          environment: 'preview',
        }),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain('private-token');
    } finally {
      log.mockRestore();
    }
  });
  it('reports scheduling failures when workflow existence cannot be verified', async () => {
    const failure = new Error('scheduler unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const env = {
      BACKUP_WORKFLOW: {
        create: async () => {
          throw failure;
        },
        get: async () => {
          throw new Error('status unavailable');
        },
      },
    };
    try {
      await expect(
        backupWorker.scheduled({ scheduledTime: 1 } as ScheduledController, env as never),
      ).rejects.toBe(failure);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({ event: 'd1_backup_schedule_failed', workflowInstanceId: 'daily-1' }),
      );
    } finally {
      log.mockRestore();
    }
  });
  it('classifies a verified existing workflow as a duplicate', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = {
      BACKUP_WORKFLOW: {
        create: async () => {
          throw new Error('already exists');
        },
        get: async () => ({ status: async () => ({ status: 'running' }) }),
      },
    };
    try {
      await backupWorker.scheduled({ scheduledTime: 2 } as ScheduledController, env as never);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          event: 'd1_backup_schedule_duplicate',
          workflowInstanceId: 'daily-2',
          status: 'running',
        }),
      );
    } finally {
      log.mockRestore();
    }
  });
});
