import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../../tenant/schemas/tenant.schema';

// PLT-6 (SPEC.md §6 background jobs): work that must happen soon after a moment passes, rather than
// once a day — e.g. DOC-2 making an Approved document version Effective on its effective date —
// and periodic repair work, e.g. re-sending the data other modules keep local copies of.
// Business modules register tasks here (in their module's onModuleInit, like due-date scanners);
// one repeatable BullMQ job runs them every few minutes (JOBS_SCHEDULED_TASKS_CRON).
// Contract for tasks: idempotent (a run may repeat or overlap), and every query scoped to a
// tenant (Iron Rule 5).
export interface ScheduledTask {
  // Unique, stable identifier, namespaced by module: e.g. 'documents.effective-date-release'.
  readonly key: string;
  // Run at most this often (default: every scheduler run). Remembered in memory, so a task with an
  // interval also runs on the first scheduler run after the server starts.
  readonly intervalMinutes?: number;
  // Once per scheduler run (the task handles tenants itself)...
  run?(now: Date): Promise<void>;
  // ...and/or once per active tenant.
  runForTenant?(tenantId: string, now: Date): Promise<void>;
}

// For repair tasks that only need to run once a day.
export const ONCE_A_DAY_MINUTES = 24 * 60;

export interface ScheduledRunSummary {
  ran: number;
  skipped: number;
  failed: number;
}

@Injectable()
export class ScheduledTaskRegistry {
  private readonly logger = new Logger(ScheduledTaskRegistry.name);
  private readonly tasks = new Map<string, ScheduledTask>();
  private readonly lastRunAt = new Map<string, number>();

  constructor(@InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>) {}

  register(task: ScheduledTask): void {
    if (this.tasks.has(task.key)) {
      throw new Error(`A scheduled task with key "${task.key}" is already registered.`);
    }
    this.tasks.set(task.key, task);
  }

  // Runs every task that is due; a failing task (or tenant) is logged and never stops the others.
  async runAll(now: Date = new Date()): Promise<ScheduledRunSummary> {
    const summary: ScheduledRunSummary = { ran: 0, skipped: 0, failed: 0 };
    let tenantIds: string[] | null = null;
    for (const task of this.tasks.values()) {
      const last = this.lastRunAt.get(task.key);
      if (task.intervalMinutes && last !== undefined && now.getTime() - last < task.intervalMinutes * 60_000) {
        summary.skipped += 1;
        continue;
      }
      // Remembered before running, so a slow or failing task is not retried every few minutes.
      this.lastRunAt.set(task.key, now.getTime());
      let failed = false;
      try {
        if (task.run) await task.run(now);
      } catch (error) {
        failed = true;
        this.logger.error(`Scheduled task ${task.key} failed`, error instanceof Error ? error.stack : String(error));
      }
      if (task.runForTenant) {
        tenantIds ??= (await this.tenantModel.find({ isActive: true }, { _id: 1 }).lean()).map((tenant) => tenant._id.toString());
        for (const tenantId of tenantIds) {
          try {
            await task.runForTenant(tenantId, now);
          } catch (error) {
            failed = true;
            this.logger.error(`Scheduled task ${task.key} failed for tenant ${tenantId}`, error instanceof Error ? error.stack : String(error));
          }
        }
      }
      if (failed) summary.failed += 1;
      else summary.ran += 1;
    }
    return summary;
  }
}
