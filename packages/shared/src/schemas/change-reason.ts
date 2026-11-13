import { z } from 'zod';

// SPEC.md §5.1: every audit event records "why (reason — mandatory on changes to approved
// records)". Applied to every edit and status change of a live master record — equipment, rooms,
// material lots, spare parts, calibration agencies, users — none of which has a draft state, so
// every change to them is a change to an in-use record. Blank or whitespace-only reasons are
// rejected at the edge (Iron Rule 7); the value lands in the audit event's `reason`.
export const CHANGE_REASON_REQUIRED_MESSAGE = 'A reason for this change is required.';

export const changeReasonSchema = z.string().trim().min(1, CHANGE_REASON_REQUIRED_MESSAGE).max(1000);
