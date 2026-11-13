# PharmaQMS — Audit Trail, Electronic Signature & Session Control Design

SPEC.md §5.5 deliverable, covering §5.1 (audit trail), §5.2 (electronic signatures), §5.3 (access
control and identity) and §5.4 (data integrity). References are to SPEC.md requirement IDs and to
the source code.

## 1. Audit trail (PLT-2, SPEC §5.1)

**What is recorded.** Every create, update and status change on a regulated record writes one
`auditEvents` document through the single writer, `AuditService.record()`. Each event holds:

- tenant
- actor (user id and full name)
- entity type and id
- action
- field-level changes (old → new) computed from before/after snapshots
- reason
- server UTC timestamp (`occurredAt`)

Password hashes are never included.

**Append-only.** The `auditEvents` collection has a schema-level append-only plugin
(`applyAppendOnly`) that rejects `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`,
`deleteMany`, `findOneAndDelete` and any non-insert `save()`. The same plugin protects `signatures`
and `logbookEntries`. No API endpoint or service method can modify or delete an audit event.

**Reason for change.** A reason is mandatory, rejected at the API edge if blank, and stored on the
audit event for every edit or status change of a live master record:

- equipment
- rooms
- material lots (the QA disposition note, which is also stored on the e-signature)
- spare parts
- calibration agencies
- users

Document changes follow the document workflow: rejections and approvals carry comments, and every
new version requires a change summary (DOC-8).

**Authentication events.** Every login success, login failure, account lock, failed
re-authentication (signature or unlock) and session unlock is audited against the user's record.

**Review and export.**
- Every regulated record's detail page has a History tab with the full per-record trail.
- Each record's trail, and each record type's trail, can be exported:
  - **PDF** for inspections: times shown in the tenant's timezone with the zone stated; field-level old → new; reasons; letterhead and page numbers.
  - **CSV** (machine-readable): timestamps in UTC ISO 8601.
- Endpoint: `GET /api/v1/audit/{type}/{id}/history/export?format=pdf|csv`.

## 2. Electronic signatures (PLT-3, SPEC §5.2)

**Re-authentication at the moment of signing.** A valid session is never enough to sign.
1. The signer re-enters their password (`POST /esign/challenge`).
2. The server issues a signing token that is short-lived (2 minutes at most) and single-use; its
   `jti` is consumed atomically, so a replay fails.
3. Every signing endpoint requires that token, through `SignatureGuard` or, for workflow
   approvals, the equivalent in-process check.

**Lockout applies to signing.** A wrong password at the signature prompt counts toward the same
consecutive-failure lockout as login and is audited (`credential_reauth_failed`). A locked account
can neither sign nor log in. The client never resends a wrong-credential response, so one wrong
attempt counts exactly once.

**What a signature stores.**
- signer (user id and full name)
- server UTC timestamp
- meaning, from a fixed list: Reviewed by, Approved by, Trained — read and understood, Verified by, QA Disposition, PM Completed by
- reason or comment
- SHA-256 hash of the signed record snapshot

Signature records are append-only. `verifySnapshot()` detects any later change to signed content,
which can only be changed by creating a new version.

**Signature manifest.** Name, meaning and timestamp in the tenant's timezone, plus the leading
characters of the record hash, appear:

| Output | Where the manifest appears |
|---|---|
| Screen | The record's signature panel |
| Controlled copies (DOC-4) | A manifest page appended to every stamped PDF copy, carrying the same header, watermark and version-check QR; on the cover sheet for Word-sourced documents |
| Employee training record (TRN-4) | Against each completed training |
| Equipment history report (EQP-10) | A manifest section covering calibration verification, out-of-tolerance disposition, PM completion and maintenance verification |

**Dismissing a signature dialog.** A signature dialog cannot be closed (Escape, click outside, or
Cancel) while the signature request is in flight, so a signature can never complete after the user
believes they cancelled.

**Known limitation.** PIN-based signing (SPEC §5.2 "password or PIN, configurable per tenant") is
not implemented. A tenant configured for PIN is rejected with an explicit error. This is pending
SPEC §11 open question #4.

## 3. Access control and sessions (PLT-1, PLT-8, SPEC §5.3)

**Accounts.** User accounts are unique and are deactivated, never deleted. A persistent "Logged in
as {name}" banner and a fast "Switch user" button appear on the shop-floor scan pages.

**Passwords.** Complexity (minimum length, upper and lower case, number, special character) and
expiry (default 90 days) are configurable. Expired passwords force a change at login.

**Lockout.** After N consecutive failed attempts (default 5) the account locks for M minutes
(default 30). Failures are counted across login, signature challenge, change-password and session
unlock. Locking invalidates outstanding refresh tokens, and every failure and lock is audited.

**Session lifetimes.** All of these are per-tenant settings:

| Setting | Default |
|---|---|
| Access token | 15 minutes |
| Refresh token | 12 hours |
| Refresh token on a remembered device | 30 days |
| Idle logout, normal session | 15 minutes |
| Idle lock, remembered device | 5 minutes |

**Idle sessions.**
- A normal session is signed out after the idle-logout time.
- A remembered (registered shop-floor) device keeps its session (SPEC §7.3) but locks after the
  idle-lock time. The lock screen accepts only the signed-in user's password, through
  `POST /auth/unlock` (lockout-aware and audited, so every resumed session is attributable), or
  "Switch user".
- The lock survives a page reload.
- **Limitation:** idle detection and the lock screen are enforced by the client. The server
  independently enforces token expiry and requires re-authentication for every signature.

**Roles.** Roles carry a per-module permission matrix.

**Known gap:** roles are created at tenant provisioning or by seed. There is not yet an API or
screen for editing a role's permission matrix (SPEC §5.3 "roles are tenant-configurable from a
permission matrix").

## 4. Time and data integrity (SPEC §5.4)

**Server time only.** All timestamps come from the server clock and are stored in UTC. Client
timestamps are never trusted.

**Display in the tenant's timezone.** Times are shown in the tenant's timezone everywhere: screens
(via the `tz` access-token claim), PDFs, notifications, and the public scan page (the zone comes
with the response).
- User-entered calendar dates (stored as UTC midnight) are shown as entered.
- Instants are converted to the tenant's timezone.
- Date-times typed into forms are read as plant-local time, whatever timezone the browser is in.
- The CSV audit export keeps UTC ISO timestamps so the data stays unambiguous.

**Validated timezone.** The tenant timezone must be a valid IANA zone (validated on save).
