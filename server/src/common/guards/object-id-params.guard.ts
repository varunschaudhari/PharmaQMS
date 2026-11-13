import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@pharmaqms/shared';
import type { Request } from 'express';
import { AppException } from '../exceptions/app.exception';

const OBJECT_ID = /^[0-9a-f]{24}$/i;

// Route params that are free-form strings, not database ids (audit/e-sign entity references, QR
// codes, entity type names).
const FREE_FORM_PARAMS = new Set(['entityId']);

export function isRecordIdParam(name: string): boolean {
  return (name === 'id' || name.endsWith('Id')) && !FREE_FORM_PARAMS.has(name);
}

// Iron Rule 7 (validation at the edge): a record-id route param (`:id`, `:versionId`, `:userId`, …)
// that isn't a well-formed id can't name any record — answer 404 NOT_FOUND here instead of letting
// Mongoose throw a CastError deeper down (a 500). Runs after authentication/permissions, so an
// unauthorised caller still gets 401/403, never a hint about which ids exist.
@Injectable()
export class ObjectIdParamsGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const params = context.switchToHttp().getRequest<Request>().params ?? {};
    for (const [name, value] of Object.entries(params)) {
      if (isRecordIdParam(name) && !OBJECT_ID.test(value)) {
        throw new AppException(ErrorCode.NOT_FOUND, 'Not found.', HttpStatus.NOT_FOUND);
      }
    }
    return true;
  }
}
