import { utcToZonedWallTime, zonedWallTimeToUtcIso } from './datetime';

// TRN-8 (decision recorded 2026-12-07 with the developer, pending QA confirmation): attendance can be
// marked from 30 minutes before the scheduled start until the end of that day at the plant. A
// session has only a start time, so the day's end covers a full-day session and a latecomer, while
// a photo of the session QR can no longer be used to check in on a later day.
export const TRAINING_SESSION_CHECK_IN_OPENS_MINUTES_BEFORE = 30;

export interface TrainingSessionCheckInWindow {
  opensAt: Date;
  closesAt: Date;
}

export function trainingSessionCheckInWindow(scheduledAt: Date, timeZone: string): TrainingSessionCheckInWindow {
  const plantDay = utcToZonedWallTime(scheduledAt, timeZone).slice(0, 10);
  return {
    opensAt: new Date(scheduledAt.getTime() - TRAINING_SESSION_CHECK_IN_OPENS_MINUTES_BEFORE * 60_000),
    closesAt: new Date(new Date(zonedWallTimeToUtcIso(`${plantDay}T23:59:59`, timeZone)).getTime() + 999),
  };
}
