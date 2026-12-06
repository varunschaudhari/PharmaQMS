import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  CHANGE_REQUEST_CHANGED_EVENT,
  CHANGE_REQUEST_STATUSES_ALLOWING_DOCUMENT_REVISION,
  type ChangeRequestChangedEvent,
  type DocumentChangeRequestOptionData,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { ChangeRequestMirror, ChangeRequestMirrorDocument } from './schemas/change-request-mirror.schema';

// CHG-6: what the Documents module knows about change requests (see ChangeRequestMirror).
@Injectable()
export class ChangeRequestDirectoryService {
  private readonly logger = new Logger(ChangeRequestDirectoryService.name);

  constructor(@InjectModel(ChangeRequestMirror.name) private readonly mirrorModel: Model<ChangeRequestMirrorDocument>) {}

  @OnEvent(CHANGE_REQUEST_CHANGED_EVENT)
  async handleChanged(event: ChangeRequestChangedEvent): Promise<void> {
    try {
      await this.apply(event);
    } catch (error) {
      this.logger.error(`Failed to mirror change request ${event.changeRequestId}`, error instanceof Error ? error.stack : String(error));
    }
  }

  async apply(event: ChangeRequestChangedEvent): Promise<void> {
    await this.mirrorModel.updateOne(
      { tenantId: event.tenantId, changeRequestId: event.changeRequestId },
      { $set: { changeNumber: event.changeNumber, title: event.title, status: event.status } },
      { upsert: true },
    );
  }

  async find(tenantId: string, changeRequestId: string): Promise<ChangeRequestMirrorDocument | null> {
    return this.mirrorModel.findOne({ tenantId, changeRequestId });
  }

  // CHG-6: change requests a new document version may reference (approved / being implemented).
  async listLinkable(tenantId: string): Promise<DocumentChangeRequestOptionData[]> {
    const docs = await this.mirrorModel
      .find({ tenantId, status: { $in: [...CHANGE_REQUEST_STATUSES_ALLOWING_DOCUMENT_REVISION] } })
      .sort({ changeNumber: -1 })
      .limit(200);
    return docs.map((doc) => ({ changeRequestId: doc.changeRequestId, changeNumber: doc.changeNumber, title: doc.title, status: doc.status }));
  }

  isLinkable(mirror: ChangeRequestMirrorDocument | null): boolean {
    return Boolean(mirror && (CHANGE_REQUEST_STATUSES_ALLOWING_DOCUMENT_REVISION as readonly string[]).includes(mirror.status));
  }
}
