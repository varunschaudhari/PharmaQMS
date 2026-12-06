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
- users and roles
- site settings (changed fields only)
- deviations: cancelling a draft, extending a due date
- CAPAs: cancelling a draft, extending a target, action or effectiveness-check date
- change requests: cancelling a draft, returning a closure submission to implementation

Document changes follow the document workflow: rejections and approvals carry comments, and every
new version requires a change summary (DOC-8). Linking a document version to a change request
(CHG-6) is audited on the document. A logged deviation is never edited after closure; corrections
are appended as addenda, each audited.

**Events without a human actor.** A few events are recorded with no actor, so they are never
attributed to a person who did not act:
- training assignments created or retargeted by the system when a new version becomes Effective
  (a retarget carries the reason "a new Effective version was issued"), or on a CAPA retraining
  request (the reason names the CAPA);
- the one-time Phase 2 permission grant (`migrate:phase2`), recorded on each role it changed, with
  the release as the reason.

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
1. The signer re-enters their credential (`POST /esign/challenge`): the password, or — if the
   tenant signs with PINs — their own signing PIN.
2. The server issues a signing token that is short-lived (2 minutes at most) and single-use; its
   `jti` is consumed atomically, so a replay fails.
3. Every signing endpoint requires that token, through `SignatureGuard` or, for workflow
   approvals, the equivalent in-process check.
4. There is no general endpoint for creating a signature. Each signature is created by the
   business action it belongs to (for example a workflow approval or a calibration verification),
   which checks that action's permission and records its audit event.

**Lockout applies to signing.** A wrong password or PIN at the signature prompt counts toward the same
consecutive-failure lockout as login and is audited (`credential_reauth_failed`). A locked account
can neither sign nor log in. The client never resends a wrong-credential response, so one wrong
attempt counts exactly once.

**What a signature stores.**
- signer (user id and full name)
- server UTC timestamp
- meaning, from a fixed list: Reviewed by, Approved by, Trained — read and understood, Verified by, QA Disposition, PM Completed by, Action completed by
- reason or comment
- SHA-256 hash of the signed record snapshot

Signature records are append-only. `verifySnapshot()` detects any later change to signed content,
which can only be changed by creating a new version.

**Signing points in the Quality module (Phase 2).**

| Step | Who signs | Meaning |
|---|---|---|
| Deviation triage (DEV-3) | QA with `deviations:approve` | Reviewed by |
| Deviation closure (DEV-6) | Each step's assignee in the PLT-4 workflow | The step's meaning |
| CAPA plan approval (CAPA-3) | Each step's assignee in the PLT-4 workflow | The step's meaning |
| CAPA action completion (CAPA-2, CAPA-6, CAPA-7) | The action's owner only | Action completed by |
| CAPA effectiveness verdict (CAPA-4) | QA with `capa:approve` | Verified by |
| Change impact assessment (CHG-2) | The assessor assigned to that function only | Reviewed by |
| Change approval (CHG-3) | Each step's assignee; the template is chosen by risk (`ChangeRequest:minor` / `ChangeRequest:major`) | The step's meaning |
| Change closure verification (CHG-5) | QA with `change_control:approve` | Verified by |

Each signature snapshots what was signed, for example the triage classification and investigator,
the action and its evidence, the function's impact and notes, or the effectiveness verdict and
justification.

**Signature manifest.** Name, meaning and timestamp in the tenant's timezone, plus the leading
characters of the record hash, appear:

| Output | Where the manifest appears |
|---|---|
| Screen | The record's signature panel, including the deviation, CAPA and change request pages |
| Controlled copies (DOC-4) | A manifest page appended to every stamped PDF copy, carrying the same header, watermark and version-check QR; on the cover sheet for Word-sourced documents |
| Employee training record (TRN-4) | Against each completed training |
| Equipment history report (EQP-10) | A manifest section covering calibration verification, out-of-tolerance disposition, PM completion and maintenance verification |
| Deviation, CAPA and change request records (Phase 2) | A manifest section closing each record PDF (`GET …/record.pdf`), which prints the full record as it stands; available to anyone who may view the record |

**Dismissing a signature dialog.** A signature dialog cannot be closed (Escape, click outside, or
Cancel) while the signature request is in flight, so a signature can never complete after the user
believes they cancelled.

**Password or PIN, per tenant (SPEC §5.2).** Each tenant chooses whether signing asks for the
password or the user's own signing PIN; the choice reaches the signature dialog through the access
token.
- Each user sets their own PIN (`POST /auth/signing-pin`) after re-entering their password. It must
  be exactly 6 digits and not trivial (not all one digit, not a straight run such as 123456).
- Only a bcrypt hash is stored; the PIN never appears in an audit event, log or response. Setting
  and changing it are audited (`signing_pin_set`).
- A user without a PIN on a PIN tenant is told to set one; that is not counted as a failed attempt.
- An administrator can reset a user's PIN (audited `signing_pin_reset`, with a mandatory reason);
  the user must then set a new one before signing.
- Login and session unlock always use the password.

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
- **Server-enforced.** Every sign-in creates a server-side session (`authSessions`), and both tokens
  carry its id. A guard checks it on every authenticated request:
  - a normal session idle past its limit is ended and refused (401 `SESSION_EXPIRED`), and a token
    refresh cannot revive it;
  - a remembered-device session idle past its limit is locked (423 `SESSION_LOCKED`); only
    `POST /auth/unlock` (or signing out) is accepted until the user re-enters their password.
- Requests the client makes on its own (notification polling) are marked as background and never
  count as activity. Real user activity that makes no request (reading, scrolling) is reported by a
  heartbeat at most once a minute.
- **Sign out** (desktop sidebar, and Switch user on mobile) ends the server session, so its
  unexpired tokens stop working immediately.

**Roles.** Roles carry a per-module permission matrix (module × view / create / edit / review /
approve / admin), edited by tenant administrators on the Roles page (`/api/v1/admin/roles`).
- Every role creation and edit is audited; edits carry a mandatory reason and record old → new
  permissions.
- Roles are never deleted.
- A change reaches each user at their next token refresh (at most the access-token lifetime,
  15 minutes by default).
- An edit that would leave the tenant with no ACTIVE user holding `admin:edit` is refused, so a
  tenant can never lock itself out of administration.
- When a release adds permission modules, existing roles hold none of them. The one-time
  `migrate:phase2` grant gives the Deviations, CAPA and Change Control permissions only to roles
  holding `admin:edit`; administrators then grant the rest deliberately. The Roles page flags any
  module that no non-administrator role holds.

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
