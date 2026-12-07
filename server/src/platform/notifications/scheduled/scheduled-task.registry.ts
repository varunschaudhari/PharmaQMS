import { Injectable, Logger } from '@nestjs/common';

// PLT-6 (SPEC.md §6 background jobs): work that must happen soon after a moment passes, rather than
// once a day — e.g. DOC-2 making an Approved document version Effective on its effective date.
// Business modules register tasks here (in their module's onModuleInit, like due-date scanners);
// one repeatable BullMQ job runs them all every few minutes (JOBS_SCHEDULED_TASKS_CRON).
// Contract for tasks: idempotent (a run may repeat or overlap), and every query scoped to a
// tenant (Iron Rule 5).
export interface ScheduledTask {
  // Unique, stable identifier, namespaced by module: e.g. 'documents.effective-date-release'.
  readonly key: string;
  run(now: Date): Promise<void>;
}

@Injectable()
export class ScheduledTaskRegistry {
  private readonly logger = new Logger(ScheduledTaskRegistry.name);
  private readonly tasks = new Map<string, ScheduledTask>();

  register(task: ScheduledTask): void {
    if (this.tasks.has(task.key)) {
      throw new Error(`A scheduled task with key "${task.key}" is already registered.`);
    }
    this.tasks.set(task.key, task);
  }

  // Runs every task; one failing task is logged and never stops the others.
  async runAll(now: Date = new Date()): Promise<{ ran: number; failed: number }> {
    let ran = 0;
    let failed = 0;
    for (const task of this.tasks.values()) {
      try {
        await task.run(now);
        ran += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(`Scheduled task ${task.key} failed`, error instanceof Error ? error.stack : String(error));
      }
    }
    return { ran, failed };
  }
}
