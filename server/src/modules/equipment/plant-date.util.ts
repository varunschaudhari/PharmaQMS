import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@pharmaqms/shared';
import { AppException } from '../../common/exceptions/app.exception';
import { formatDateInTimezone } from '../../platform/notifications/due-date/due-date-scan.service';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

// SPEC §5.4: the plant-local day of a user-entered date — a calendar date (YYYY-MM-DD) as entered,
// an instant as its day in the tenant's timezone.
export function plantDayOf(value: string, timeZone: string): string {
  return CALENDAR_DATE.test(value) ? value : formatDateInTimezone(new Date(value), timeZone);
}

// EQP-4 / EQP-8 (SPEC §5.4, ALCOA+ accurate): work cannot have been performed after today at the
// plant — a future date would push the next due date past reality and hide an overdue item.
export function assertNotAfterPlantToday(value: string, timeZone: string, what: string): void {
  const today = formatDateInTimezone(new Date(), timeZone);
  if (plantDayOf(value, timeZone) > today) {
    throw new AppException(
      ErrorCode.VALIDATION_ERROR,
      `The ${what} date cannot be in the future (today is ${today} at the plant).`,
      HttpStatus.BAD_REQUEST,
    );
  }
}
