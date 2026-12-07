import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  DOCUMENT_TRAINING_TARGET_CHANGED_EVENT,
  DOCUMENT_VERSION_FILE_OPENED_EVENT,
  type DocumentVersionFileOpenedEvent,
  USER_ROLE_ASSIGNED_EVENT,
  type DocumentTrainingTargetChangedEvent,
  type UserRoleAssignedEvent,
} from '@pharmaqms/shared';
import { TrainingService } from './training.service';

// TRN-1/TRN-3: reacts to Documents' (DOC-9 distribution edits + DOC-3/DOC-6 effective-version
// transitions) and PLT-8's (role/department assignment) events. Training never imports either
// module directly — see the schema comments on DocumentTrainingTarget for why.
@Injectable()
export class TrainingSyncListener {
  private readonly logger = new Logger(TrainingSyncListener.name);

  constructor(private readonly trainingService: TrainingService) {}

  @OnEvent(DOCUMENT_TRAINING_TARGET_CHANGED_EVENT)
  async handleTrainingTargetChanged(event: DocumentTrainingTargetChangedEvent): Promise<void> {
    try {
      await this.trainingService.upsertTrainingTarget(event);
    } catch (error) {
      this.logger.error(
        `Failed to sync training target for document ${event.documentId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // TRN-2: a document file served to a trainee is their opening of it. A failure here must not
  // break the download itself, so it is logged (the trainee can open it again).
  @OnEvent(DOCUMENT_VERSION_FILE_OPENED_EVENT)
  async handleDocumentFileOpened(event: DocumentVersionFileOpenedEvent): Promise<void> {
    try {
      await this.trainingService.recordDocumentOpened(event);
    } catch (error) {
      this.logger.error(
        `Failed to record that user ${event.userId} opened document version ${event.versionId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  @OnEvent(USER_ROLE_ASSIGNED_EVENT)
  async handleUserRoleAssigned(event: UserRoleAssignedEvent): Promise<void> {
    try {
      await this.trainingService.syncAssignmentsForUser(event);
    } catch (error) {
      this.logger.error(
        `Failed to sync training assignments for user ${event.userId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
