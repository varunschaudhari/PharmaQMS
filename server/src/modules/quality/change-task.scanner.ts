import { Injectable } from '@nestjs/common';
import { ChangeTaskStatus, NotificationEvent } from '@pharmaqms/shared';
import type { DueDateFinding, DueDateScanContext, DueDateScanner } from '../../platform/notifications/due-date/due-date-scanner.interface';
import { ChangeRequestService } from './change-request.service';
import { dueEvent } from './quality-due.util';
import { CHANGE_REQUEST_ENTITY_TYPE } from './quality-entity-types';

// CHG-4 (and the §7.5–7.7 "PLT-6 due/overdue notifications" for all three modules): implementation
// task owners are told when a task is due soon or overdue; the initiator too once it is overdue.
@Injectable()
export class ChangeTaskScanner implements DueDateScanner {
  readonly key = 'quality.change-task-due';

  constructor(private readonly changeService: ChangeRequestService) {}

  async scan(context: DueDateScanContext): Promise<DueDateFinding[]> {
    const changes = await this.changeService.listWithOpenTasks(context.tenantId);
    const findings: DueDateFinding[] = [];
    for (const change of changes) {
      for (const task of change.tasks) {
        if (task.status !== ChangeTaskStatus.OPEN) continue;
        const event = dueEvent(task.dueDate, context.now);
        if (!event) continue;
        const overdue = event === NotificationEvent.OVERDUE;
        const dueKey = task.dueDate.toISOString().slice(0, 10);
        const recipients = new Set([task.ownerUserId]);
        if (overdue) recipients.add(change.initiatorUserId);
        for (const userId of recipients) {
          findings.push({
            userId,
            event,
            entityType: CHANGE_REQUEST_ENTITY_TYPE,
            entityId: change._id.toString(),
            title: `Change task ${overdue ? 'overdue' : 'due soon'}: ${change.changeNumber}`,
            body: `${change.changeNumber} — ${task.description} is ${overdue ? 'overdue' : 'due soon'} (due ${dueKey}).`,
            dedupeKey: `change-task:${change._id.toString()}:${task._id.toString()}:${dueKey}:${event}`,
          });
        }
      }
    }
    return findings;
  }
}
