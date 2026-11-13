import { Injectable } from '@nestjs/common';
import { CapaActionStatus, CapaStatus, NotificationEvent } from '@pharmaqms/shared';
import type { DueDateFinding, DueDateScanContext, DueDateScanner } from '../../platform/notifications/due-date/due-date-scanner.interface';
import { CapaService } from './capa.service';
import { dueEvent } from './quality-due.util';
import { CAPA_ENTITY_TYPE } from './quality-entity-types';

// CAPA-5: registered into the PLT-6 due-date scanner framework (QualityModule.onModuleInit).
// Three clocks: the CAPA target date and effectiveness-check date (CAPA owner) and each open
// action's due date (action owner; the CAPA owner too once it is overdue).
@Injectable()
export class CapaOverdueScanner implements DueDateScanner {
  readonly key = 'quality.capa-overdue';

  constructor(private readonly capaService: CapaService) {}

  async scan(context: DueDateScanContext): Promise<DueDateFinding[]> {
    const capas = await this.capaService.listActive(context.tenantId);
    const findings: DueDateFinding[] = [];
    for (const capa of capas) {
      const capaId = capa._id.toString();
      const push = (userId: string, event: NotificationEvent.DUE_SOON | NotificationEvent.OVERDUE, what: string, dueDate: Date, key: string) => {
        const overdue = event === NotificationEvent.OVERDUE;
        const dueKey = dueDate.toISOString().slice(0, 10);
        findings.push({
          userId,
          event,
          entityType: CAPA_ENTITY_TYPE,
          entityId: capaId,
          title: `CAPA ${what} ${overdue ? 'overdue' : 'due soon'}: ${capa.capaNumber}`,
          body: `${capa.capaNumber} — ${capa.title}: ${what} is ${overdue ? 'overdue' : 'due soon'} (due ${dueKey}).`,
          dedupeKey: `capa-due:${capaId}:${key}:${dueKey}:${event}`,
        });
      };

      const targetEvent = dueEvent(capa.targetDate, context.now);
      if (targetEvent) push(capa.ownerUserId, targetEvent, 'target date', capa.targetDate, 'target');

      if (capa.status === CapaStatus.IN_PROGRESS) {
        for (const action of capa.actions) {
          if (action.status !== CapaActionStatus.OPEN) continue;
          const event = dueEvent(action.dueDate, context.now);
          if (!event) continue;
          const key = `action-${action._id.toString()}`;
          push(action.ownerUserId, event, 'action', action.dueDate, key);
          if (event === NotificationEvent.OVERDUE && action.ownerUserId !== capa.ownerUserId) push(capa.ownerUserId, event, 'action', action.dueDate, key);
        }
      }

      if (capa.status === CapaStatus.PENDING_EFFECTIVENESS_CHECK && capa.effectivenessCheckDate) {
        const event = dueEvent(capa.effectivenessCheckDate, context.now);
        if (event) push(capa.ownerUserId, event, 'effectiveness check', capa.effectivenessCheckDate, 'effectiveness');
      }
    }
    return findings;
  }
}
