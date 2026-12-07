import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  ErrorCode,
  formatDateTimeInZone,
  trainingSessionCheckInWindow,
  type CreateTrainingSessionRequest,
  type ListTrainingSessionsQuery,
  type TrainingSessionAttendanceData,
  type TrainingSessionData,
  type TrainingSessionScanViewData,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { QrService } from '../../platform/qr/qr.service';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveTenantTimezone } from '../../platform/tenant/tenant-settings.util';
import { TRAINING_SESSION_ENTITY_TYPE, TRAINING_SESSION_NUMBERING_TYPE } from './training-entity-types';
import { TrainingSession, TrainingSessionDocument } from './schemas/training-session.schema';
import { TrainingSessionAttendance, TrainingSessionAttendanceDocument } from './schemas/training-session-attendance.schema';

const MONGO_DUPLICATE_KEY = 11000;

export interface TrainingSessionActor {
  userId: string;
  fullName: string;
}

// TRN-8 (SPEC.md §7.2): trainer-led sessions with QR-based attendance capture — a sub-concern of
// the Training module, independent of TrainingService/TrainingAssignment (no document/version
// linkage exists for a session at all, same "own model, no cross-service dependency needed" shape
// as ExternalTrainingService). Scheduling is training:create-gated (same permission tier Room/
// Equipment/MaterialLot use for their own master-entity creation); marking attendance needs only
// authentication — the scan itself is the access control, same EQP-6/QRX-1/QRX-2 precedent.
@Injectable()
export class TrainingSessionService {
  constructor(
    @InjectModel(TrainingSession.name) private readonly sessionModel: Model<TrainingSessionDocument>,
    @InjectModel(TrainingSessionAttendance.name) private readonly attendanceModel: Model<TrainingSessionAttendanceDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly numberingService: NumberingService,
    private readonly qrService: QrService,
    private readonly auditService: AuditService,
  ) {}

  // TRN-8: create the session and mint its QR identity in the same call — every session is
  // scannable from the moment it's scheduled (same EQP-1/EQP-2/QRX-1 precedent).
  async create(tenantId: string, actor: TrainingSessionActor, dto: CreateTrainingSessionRequest): Promise<TrainingSessionData> {
    const sessionCode = await this.numberingService.generateNumber(tenantId, TRAINING_SESSION_NUMBERING_TYPE);

    const session = await this.sessionModel.create({
      tenantId,
      sessionCode,
      title: dto.title,
      trainerName: dto.trainerName,
      scheduledAt: new Date(dto.scheduledAt),
      location: dto.location ?? null,
      createdByUserId: actor.userId,
    });

    await this.qrService.getOrCreateForEntity(tenantId, {
      entityType: TRAINING_SESSION_ENTITY_TYPE,
      entityId: session._id.toString(),
      entityCode: sessionCode,
      entityName: dto.title,
    });

    await this.auditService.record({
      tenantId,
      actor,
      entityType: TRAINING_SESSION_ENTITY_TYPE,
      entityId: session._id.toString(),
      action: AuditAction.TRAINING_SESSION_CREATED,
      before: null,
      after: { sessionCode, title: session.title, trainerName: session.trainerName, scheduledAt: session.scheduledAt },
    });

    return this.toData(tenantId, session);
  }

  async list(tenantId: string, options: ListTrainingSessionsQuery): Promise<{ items: TrainingSessionData[]; total: number }> {
    const filter: Record<string, unknown> = { tenantId };
    if (options.search) {
      const pattern = escapeRegex(options.search);
      filter.$or = [
        { title: { $regex: pattern, $options: 'i' } },
        { trainerName: { $regex: pattern, $options: 'i' } },
        { sessionCode: { $regex: pattern, $options: 'i' } },
      ];
    }

    const [docs, total] = await Promise.all([
      this.sessionModel
        .find(filter)
        .sort({ scheduledAt: -1 })
        .skip((options.page - 1) * options.limit)
        .limit(options.limit),
      this.sessionModel.countDocuments(filter),
    ]);
    return { items: await Promise.all(docs.map((doc) => this.toData(tenantId, doc))), total };
  }

  async get(tenantId: string, sessionId: string): Promise<TrainingSessionData> {
    const session = await this.findOrThrow(tenantId, sessionId);
    return this.toData(tenantId, session);
  }

  // TRN-8: the full attendee list for the desktop detail page — "proof of attendance" is the
  // whole point of this requirement, so an auditor can see exactly who checked in and when.
  async listAttendees(tenantId: string, sessionId: string): Promise<TrainingSessionAttendanceData[]> {
    await this.findOrThrow(tenantId, sessionId);
    const attendances = await this.attendanceModel.find({ tenantId, sessionId }).sort({ checkedInAt: 1 });
    if (attendances.length === 0) {
      return [];
    }
    const userIds = [...new Set(attendances.map((a) => a.userId))];
    const users = await this.userModel.find({ tenantId, _id: { $in: userIds } });
    const nameById = new Map(users.map((u) => [u._id.toString(), u.fullName]));
    return attendances.map((a) => ({
      id: a._id.toString(),
      tenantId: a.tenantId.toString(),
      sessionId: a.sessionId,
      userId: a.userId,
      userFullName: nameById.get(a.userId) ?? 'Unknown',
      checkedInAt: a.checkedInAt.toISOString(),
    }));
  }

  // TRN-8: the mobile scan-view — mirrors QRX-1/QRX-2's own scan-view shape (a viewer-scoped read
  // model), narrowed to "have I already checked in" rather than a full admin availableActions set.
  async getScanView(tenantId: string, sessionId: string, viewerUserId: string): Promise<TrainingSessionScanViewData> {
    const session = await this.findOrThrow(tenantId, sessionId);
    const [attendeeCount, viewerAttendance, tenant] = await Promise.all([
      this.attendanceModel.countDocuments({ tenantId, sessionId }),
      this.attendanceModel.findOne({ tenantId, sessionId, userId: viewerUserId }),
      this.tenantModel.findById(tenantId),
    ]);
    const window = trainingSessionCheckInWindow(session.scheduledAt, resolveTenantTimezone(tenant));
    const now = new Date();
    return {
      id: session._id.toString(),
      sessionCode: session.sessionCode,
      title: session.title,
      trainerName: session.trainerName,
      scheduledAt: session.scheduledAt.toISOString(),
      location: session.location,
      attendeeCount,
      hasCheckedIn: Boolean(viewerAttendance),
      checkInOpensAt: window.opensAt.toISOString(),
      checkInClosesAt: window.closesAt.toISOString(),
      checkInOpen: now >= window.opensAt && now <= window.closesAt,
    };
  }

  // TRN-8: "attendee scans session QR to mark presence" — a re-scan is a harmless no-op (the
  // unique (tenantId, sessionId, userId) index is the atomic guard), not a duplicate row or an
  // error, since re-scanning by accident is an expected real-world occurrence, not a bug.
  async markAttendance(tenantId: string, sessionId: string, actor: TrainingSessionActor): Promise<TrainingSessionAttendanceData> {
    const session = await this.findOrThrow(tenantId, sessionId);

    const existing = await this.attendanceModel.findOne({ tenantId, sessionId, userId: actor.userId });
    if (existing) {
      return this.toAttendanceData(existing, actor.fullName);
    }

    // TRN-8: only around the session itself (server time, Iron Rule 6) — a photo of the QR cannot
    // be used to check in another day.
    const timeZone = resolveTenantTimezone(await this.tenantModel.findById(tenantId));
    const window = trainingSessionCheckInWindow(session.scheduledAt, timeZone);
    const now = new Date();
    if (now < window.opensAt || now > window.closesAt) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        now < window.opensAt
          ? `Check-in for this session opens at ${formatDateTimeInZone(window.opensAt, timeZone)}.`
          : `Check-in for this session closed at ${formatDateTimeInZone(window.closesAt, timeZone)}.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    let created: TrainingSessionAttendanceDocument;
    try {
      created = await this.attendanceModel.create({ tenantId, sessionId, userId: actor.userId, checkedInAt: new Date() });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        // A concurrent scan (e.g. double-tap) already created it — return that one.
        const raced = await this.attendanceModel.findOne({ tenantId, sessionId, userId: actor.userId });
        if (raced) {
          return this.toAttendanceData(raced, actor.fullName);
        }
      }
      throw error;
    }

    await this.auditService.record({
      tenantId,
      actor,
      entityType: TRAINING_SESSION_ENTITY_TYPE,
      entityId: sessionId,
      action: AuditAction.TRAINING_SESSION_ATTENDANCE_MARKED,
      before: null,
      after: { userId: actor.userId, checkedInAt: created.checkedInAt },
    });

    return this.toAttendanceData(created, actor.fullName);
  }

  async findOrThrow(tenantId: string, sessionId: string): Promise<TrainingSessionDocument> {
    const session = await this.sessionModel.findOne({ _id: sessionId, tenantId });
    if (!session) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Training session not found.', HttpStatus.NOT_FOUND);
    }
    return session;
  }

  private async toData(tenantId: string, session: TrainingSessionDocument): Promise<TrainingSessionData> {
    const [{ data: qr }, attendeeCount] = await Promise.all([
      this.qrService.getOrCreateForEntity(tenantId, {
        entityType: TRAINING_SESSION_ENTITY_TYPE,
        entityId: session._id.toString(),
        entityCode: session.sessionCode,
        entityName: session.title,
      }),
      this.attendanceModel.countDocuments({ tenantId, sessionId: session._id.toString() }),
    ]);

    return {
      id: session._id.toString(),
      tenantId: session.tenantId.toString(),
      sessionCode: session.sessionCode,
      title: session.title,
      trainerName: session.trainerName,
      scheduledAt: session.scheduledAt.toISOString(),
      location: session.location,
      attendeeCount,
      qr: { code: qr.code, scanUrl: qr.scanUrl },
      createdByUserId: session.createdByUserId,
      createdAt: (session as unknown as { createdAt: Date }).createdAt.toISOString(),
    };
  }

  private toAttendanceData(doc: TrainingSessionAttendanceDocument, userFullName: string): TrainingSessionAttendanceData {
    return {
      id: doc._id.toString(),
      tenantId: doc.tenantId.toString(),
      sessionId: doc.sessionId,
      userId: doc.userId,
      userFullName,
      checkedInAt: doc.checkedInAt.toISOString(),
    };
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === MONGO_DUPLICATE_KEY
  );
}
