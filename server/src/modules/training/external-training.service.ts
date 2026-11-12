import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AuditAction, ErrorCode, type CreateExternalTrainingRecordRequest, type ExternalTrainingRecordData } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { FILE_STORAGE, type FileStorage } from '../../common/storage/file-storage.interface';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { EXTERNAL_TRAINING_RECORD_ENTITY_TYPE } from './training-entity-types';
import { ExternalTrainingRecord, ExternalTrainingRecordDocument } from './schemas/external-training-record.schema';

export interface ExternalTrainingActor {
  userId: string;
  fullName: string;
}

export interface UploadedCertificateFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const ALLOWED_CERTIFICATE_CONTENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const MAX_CERTIFICATE_SIZE_BYTES = 20 * 1024 * 1024;

// TRN-7 (SPEC.md §7.2): classroom/external training records — a sub-concern of the Training
// module, deliberately independent of TrainingService/TrainingAssignment (no document/version
// linkage exists for these events at all), same "own model, no cross-service dependency needed"
// shape as CalibrationAgencyService's relationship to the rest of Equipment where no circular
// risk exists. No e-signature: SPEC's one-line TRN-7 requirement never mentions one (same reading
// applied to EQP-8's qualification recording) — a plain training:edit-gated manual entry.
@Injectable()
export class ExternalTrainingService {
  constructor(
    @InjectModel(ExternalTrainingRecord.name) private readonly recordModel: Model<ExternalTrainingRecordDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly auditService: AuditService,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
  ) {}

  async recordExternalTraining(
    tenantId: string,
    userId: string,
    actor: ExternalTrainingActor,
    dto: CreateExternalTrainingRecordRequest,
    certificate: UploadedCertificateFile,
  ): Promise<ExternalTrainingRecordData> {
    await this.assertEmployeeExists(tenantId, userId);
    this.assertValidCertificate(certificate);

    // Constructed (not .create()) so the required certificateFileKey is set — from the record's
    // own _id — before the first save, same pattern as Qualification/CalibrationRecord.
    const record = new this.recordModel({
      tenantId,
      userId,
      title: dto.title,
      trainingProvider: dto.trainingProvider,
      trainingDate: new Date(dto.trainingDate),
      certificateFileKey: '',
      certificateFileName: certificate.originalname,
      certificateContentType: certificate.mimetype,
      notes: dto.notes ?? null,
      recordedByUserId: actor.userId,
    });
    record.certificateFileKey = `training/${tenantId}/external-records/${record._id.toString()}/certificate-${certificate.originalname}`;
    await this.fileStorage.put(record.certificateFileKey, certificate.buffer, certificate.mimetype);
    await record.save();

    await this.auditService.record({
      tenantId,
      actor,
      entityType: EXTERNAL_TRAINING_RECORD_ENTITY_TYPE,
      entityId: record._id.toString(),
      action: AuditAction.EXTERNAL_TRAINING_RECORDED,
      before: null,
      after: { userId, title: record.title, trainingProvider: record.trainingProvider, trainingDate: record.trainingDate },
    });

    return toExternalTrainingRecordData(record);
  }

  async listForUser(tenantId: string, userId: string): Promise<ExternalTrainingRecordData[]> {
    await this.assertEmployeeExists(tenantId, userId);
    const records = await this.recordModel.find({ tenantId, userId }).sort({ trainingDate: -1 });
    return records.map(toExternalTrainingRecordData);
  }

  async getCertificate(tenantId: string, userId: string, recordId: string): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const record = await this.recordModel.findOne({ _id: recordId, tenantId, userId });
    if (!record) {
      throw new AppException(ErrorCode.NOT_FOUND, 'External training record not found.', HttpStatus.NOT_FOUND);
    }
    const stored = await this.fileStorage.get(record.certificateFileKey);
    return { buffer: stored.buffer, contentType: stored.contentType, fileName: record.certificateFileName };
  }

  private async assertEmployeeExists(tenantId: string, userId: string): Promise<void> {
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Employee not found.', HttpStatus.NOT_FOUND);
    }
  }

  private assertValidCertificate(file: UploadedCertificateFile): void {
    if (!file) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'A certificate file is required.', HttpStatus.BAD_REQUEST);
    }
    if (!ALLOWED_CERTIFICATE_CONTENT_TYPES.has(file.mimetype)) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Only PDF, JPEG, or PNG files are accepted for the certificate.', HttpStatus.BAD_REQUEST);
    }
    if (file.size > MAX_CERTIFICATE_SIZE_BYTES) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'The certificate file exceeds the 20 MB limit.', HttpStatus.BAD_REQUEST);
    }
  }
}

function toExternalTrainingRecordData(doc: ExternalTrainingRecordDocument): ExternalTrainingRecordData {
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId.toString(),
    userId: doc.userId,
    title: doc.title,
    trainingProvider: doc.trainingProvider,
    trainingDate: doc.trainingDate.toISOString(),
    certificateFileName: doc.certificateFileName,
    certificateContentType: doc.certificateContentType,
    notes: doc.notes,
    recordedByUserId: doc.recordedByUserId,
    createdAt: (doc as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}
