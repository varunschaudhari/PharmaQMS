import { HttpStatus } from '@nestjs/common';
import { ErrorCode, formatDateInZone } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import type { UserDocument } from '../../platform/auth/schemas/user.schema';
import type { DepartmentDocument } from '../../platform/tenant/schemas/department.schema';

export interface QualityActor {
  userId: string;
  fullName: string;
}

export interface UploadedQualityFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

// Attachments / evidence: documents, spreadsheets and photos — 20 MB cap, same as certificates.
const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export function badRequest(message: string): AppException {
  return new AppException(ErrorCode.VALIDATION_ERROR, message, HttpStatus.BAD_REQUEST);
}

export function notFound(message: string): AppException {
  return new AppException(ErrorCode.NOT_FOUND, message, HttpStatus.NOT_FOUND);
}

export function forbidden(message: string): AppException {
  return new AppException(ErrorCode.PERMISSION_DENIED, message, HttpStatus.FORBIDDEN);
}

export function assertValidUpload(file: UploadedQualityFile | undefined): UploadedQualityFile {
  if (!file) throw badRequest('A file is required.');
  if (!ALLOWED_CONTENT_TYPES.has(file.mimetype)) throw badRequest('Only PDF, JPEG, PNG, DOCX or XLSX files are accepted.');
  if (file.size > MAX_FILE_BYTES) throw badRequest('The file exceeds the 20 MB limit.');
  return file;
}

// An ACTIVE user of this tenant (investigators, owners). Returns their full name for snapshots.
export async function activeUserName(userModel: Model<UserDocument>, tenantId: string, userId: string, role: string): Promise<string> {
  const user = await userModel.findOne({ _id: userId, tenantId });
  if (!user || !user.isActive) throw badRequest(`The ${role} must be an active user of this organisation.`);
  return user.fullName;
}

export async function departmentCodeOrThrow(departmentModel: Model<DepartmentDocument>, tenantId: string, departmentId: string): Promise<string> {
  const department = await departmentModel.findOne({ _id: departmentId, tenantId });
  if (!department) throw badRequest('Department not found.');
  return department.code;
}

// A calendar date N days after "today" in the tenant's timezone, stored as UTC midnight (the
// convention for calendar dates — never shifted when displayed).
export function calendarDatePlusDays(now: Date, timeZone: string, days: number): Date {
  const [year, month, day] = formatDateInZone(now, timeZone).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days));
}

// A calendar due date is overdue once that whole day has passed.
export function isPastDue(dueDate: Date | null, now: Date = new Date()): boolean {
  return Boolean(dueDate && now.getTime() >= dueDate.getTime() + 24 * 60 * 60 * 1000);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
