import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  QUALIFICATION_RECORDED_EVENT,
  QualificationResult,
  TRAINING_ASSIGNMENT_CHANGED_EVENT,
  TrainingAssignmentStatus,
  type QualificationRecordedEvent,
  type TrainingAssignmentChangedEvent,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { QualificationMirror, QualificationMirrorDocument } from './qualification-mirror.schema';
import { TrainingAssignmentMirror, TrainingAssignmentMirrorDocument } from './training-assignment-mirror.schema';

// CHG-7 / CHG-8 / CAPA-6: the Quality module's view of training assignments and equipment
// qualification records, kept from the Training and Equipment modules' events.
@Injectable()
export class RecordDirectoryService {
  private readonly logger = new Logger(RecordDirectoryService.name);

  constructor(
    @InjectModel(TrainingAssignmentMirror.name) private readonly assignmentModel: Model<TrainingAssignmentMirrorDocument>,
    @InjectModel(QualificationMirror.name) private readonly qualificationModel: Model<QualificationMirrorDocument>,
  ) {}

  @OnEvent(TRAINING_ASSIGNMENT_CHANGED_EVENT)
  async handleAssignmentChanged(event: TrainingAssignmentChangedEvent): Promise<void> {
    try {
      await this.applyAssignment(event);
    } catch (error) {
      this.logger.error(`Failed to mirror training assignment ${event.assignmentId}`, error instanceof Error ? error.stack : String(error));
    }
  }

  @OnEvent(QUALIFICATION_RECORDED_EVENT)
  async handleQualificationRecorded(event: QualificationRecordedEvent): Promise<void> {
    try {
      await this.applyQualification(event);
    } catch (error) {
      this.logger.error(`Failed to mirror qualification record ${event.recordId}`, error instanceof Error ? error.stack : String(error));
    }
  }

  async applyAssignment(event: TrainingAssignmentChangedEvent): Promise<void> {
    await this.assignmentModel.updateOne(
      { tenantId: event.tenantId, assignmentId: event.assignmentId },
      {
        $set: {
          userId: event.userId,
          documentId: event.documentId,
          versionId: event.versionId,
          status: event.status,
          assignedAt: new Date(event.assignedAt),
          completedAt: event.completedAt ? new Date(event.completedAt) : null,
        },
      },
      { upsert: true },
    );
  }

  async applyQualification(event: QualificationRecordedEvent): Promise<void> {
    await this.qualificationModel.updateOne(
      { tenantId: event.tenantId, recordId: event.recordId },
      {
        $set: {
          equipmentId: event.equipmentId,
          qualificationType: event.qualificationType,
          performedDate: new Date(event.performedDate),
          result: event.result,
        },
      },
      { upsert: true },
    );
  }

  // CHG-7: how many people are assigned to train on each version, and how many have completed.
  async trainingCounts(tenantId: string, versionIds: string[]): Promise<Map<string, { assigned: number; completed: number }>> {
    const counts = new Map<string, { assigned: number; completed: number }>();
    if (versionIds.length === 0) return counts;
    const rows = await this.assignmentModel.find({ tenantId, versionId: { $in: versionIds } }, { versionId: 1, status: 1 });
    for (const row of rows) {
      // TRN-1/TRN-5: training the system closed as not required is no longer anyone's obligation.
      if (row.status === TrainingAssignmentStatus.NOT_REQUIRED) continue;
      const entry = counts.get(row.versionId) ?? { assigned: 0, completed: 0 };
      entry.assigned += 1;
      if (row.status === TrainingAssignmentStatus.COMPLETED) entry.completed += 1;
      counts.set(row.versionId, entry);
    }
    return counts;
  }

  // CAPA-6: which of these users completed training on the version at or after `since`.
  async usersTrainedSince(tenantId: string, versionId: string, userIds: string[], since: Date): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await this.assignmentModel.find(
      { tenantId, versionId, userId: { $in: userIds }, status: TrainingAssignmentStatus.COMPLETED, completedAt: { $gte: since } },
      { userId: 1 },
    );
    return new Set(rows.map((row) => row.userId));
  }

  // CHG-8: the latest PASSING qualification of the equipment performed on or after `since`
  // (calendar day), or null.
  async passingQualificationSince(tenantId: string, equipmentId: string, since: Date): Promise<Date | null> {
    const sinceDay = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));
    const record = await this.qualificationModel
      .findOne({ tenantId, equipmentId, result: QualificationResult.PASS, performedDate: { $gte: sinceDay } })
      .sort({ performedDate: -1 });
    return record ? record.performedDate : null;
  }
}
