import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { NotificationEvent } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import type { DueDateFinding, DueDateScanContext, DueDateScanner } from '../../platform/notifications/due-date/due-date-scanner.interface';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { DeviationService } from './deviation.service';
import { dueEvent } from './quality-due.util';
import { DEVIATION_ENTITY_TYPE } from './quality-entity-types';

// DEV-7: registered into the PLT-6 due-date scanner framework (QualityModule.onModuleInit). The
// investigator is told when an investigation is due soon or overdue; once overdue, the
// department head is told too.
@Injectable()
export class DeviationOverdueScanner implements DueDateScanner {
  readonly key = 'quality.deviation-overdue';

  constructor(
    private readonly deviationService: DeviationService,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
  ) {}

  async scan(context: DueDateScanContext): Promise<DueDateFinding[]> {
    const deviations = await this.deviationService.listWithDueDates(context.tenantId);
    if (deviations.length === 0) return [];
    const departmentIds = [...new Set(deviations.map((d) => d.departmentId?.toString()).filter((id): id is string => Boolean(id)))];
    const departments = departmentIds.length ? await this.departmentModel.find({ tenantId: context.tenantId, _id: { $in: departmentIds } }) : [];
    const headByDepartment = new Map(departments.map((d) => [d._id.toString(), d.headUserId]));

    const findings: DueDateFinding[] = [];
    for (const deviation of deviations) {
      const event = dueEvent(deviation.dueDate, context.now);
      if (!event || !deviation.dueDate) continue;
      const dueKey = deviation.dueDate.toISOString().slice(0, 10);
      const overdue = event === NotificationEvent.OVERDUE;
      const recipients = new Set<string>();
      if (deviation.investigatorUserId) recipients.add(deviation.investigatorUserId);
      const headUserId = deviation.departmentId ? headByDepartment.get(deviation.departmentId.toString()) : null;
      if (overdue && headUserId) recipients.add(headUserId);
      for (const userId of recipients) {
        findings.push({
          userId,
          event,
          entityType: DEVIATION_ENTITY_TYPE,
          entityId: deviation._id.toString(),
          title: `Deviation ${overdue ? 'overdue' : 'due soon'}: ${deviation.deviationNumber}`,
          body: `${deviation.deviationNumber} — ${deviation.title}: the investigation is ${overdue ? 'overdue' : 'due soon'} (due ${dueKey}).`,
          dedupeKey: `deviation-due:${deviation._id.toString()}:${dueKey}:${event}`,
        });
      }
    }
    return findings;
  }
}
