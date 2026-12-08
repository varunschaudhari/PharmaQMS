# PharmaQMS — Audit Trail, Electronic Signature & Session Control Design

SPEC.md §5.5 deliverable, covering §5.1 (audit trail), §5.2 (electronic signatures), the approval
workflows that collect them (PLT-4), §5.3 (access control and identity) and §5.4 (data integrity).
References are to SPEC.md requirement IDs and to the source code. Last revised 2026-12-07.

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

**Append-only, enforced twice.**
- **In the application.** The `auditEvents` collection has a schema-level append-only plugin
  (`applyAppendOnly`) that rejects `updateOne`, `updateMany`, `findOneAndUpdate`, `replaceOne`,
  `findOneAndReplace`, `deleteOne`, `deleteMany`, `findOneAndDelete`, any bulk write that is not
  purely inserts, and any non-insert `save()`. The same plugin protects `signatures`,
  `logbookEntries`, `roomCleaningEntries` and `trainingAssessmentAttempts`. No API endpoint or
  service method can modify or delete an audit event.
- **In the database (SPEC §5.1 "insert-only privileges").** On staging and production MongoDB
  requires authentication. The application's account (`pharmaqms_app`, role `pharmaqmsApp`) may
  read and insert in every collection, but update and delete only outside those five collections,
  so even code that bypassed the plugin could not change them. Nor can it create indexes: an index
  with `expireAfterSeconds` (TTL) on the audit trail would make MongoDB delete events by itself.
  Collections and indexes are created before each release starts by the db-indexes step, run as
  the administrator. Backups use a separate account (MongoDB's `backup` role), and the
  administrator account is used only for the db-indexes step and maintenance.
  `ops/mongo/app-role.js` defines the role. `ops/staging/update.sh` runs each release in order:
  db-indexes, the role sync (`ops/staging/sync-db-role.sh`), start, then the sync with `--check`,
  which tries to update, delete and add a TTL index in each protected collection as the
  application account and expects to be refused.
- **At server start-up.** With the restricted account, the server checks the database before it
  starts: every collection and index the release needs exists; the append-only collections give
  the account no right to update, delete, index or drop them; none of them is capped or has an
  index that expires documents; and the other collections can be edited. If any check fails it
  logs the problem and does not start. (Local development runs without database authentication
  and without this check.)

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

Document changes follow the document workflow:
- rejections and approvals carry comments;
- every new version requires a change summary (DOC-8);
- withdrawing a version from review or approval requires a reason;
- cancelling a draft takes an optional reason;
- changing a document's review frequency requires a reason;
- linking a document version to a change request (CHG-6) is audited on the document.

A document's title is part of each version's approved content. It can be corrected in place only
on a first draft that has never been submitted. Otherwise a new version carries the new title, and
the document takes it when that version becomes Effective. That change is audited on the document
with the reason "Version X.Y is now Effective with this title."

A logged deviation is never edited after closure; corrections are appended as addenda, each audited.

**Events without a human actor.** A few events are recorded with no actor, so they are never
attributed to a person who did not act:
- training assignments created or retargeted by the system when a new version becomes Effective
  (a retarget carries the reason "a new Effective version was issued"), or on a CAPA retraining
  request (the reason names the CAPA);
- the one-time Phase 2 permission grant (`migrate:phase2`), recorded on each role it changed, with
  the release as the reason;
- a document version that the final approver dated in the future, becoming Effective on that date
  (reason "Effective date YYYY-MM-DD reached."), and the prior version being superseded with it.

**Authentication events.** Every login success, login failure, account lock, failed
re-authentication (signature or unlock) and session unlock is audited against the user's record.

**Review and export.**
- Every regulated record's detail page has a History tab with the full per-record trail.
- Reading or exporting a trail needs permission to view that kind of record (SPEC §5.3), because
  the trail holds the record's field values. For example, a CAPA's trail needs `capa:view`. Each
  module registers its record types. Anything unregistered (users, roles, site settings,
  departments, numbering schemes, QR codes, workflow templates) needs `admin:view`. Anyone may read
  their own user account's history (their sign-ins and password changes), one record at a time.
- Changes platform support makes to a site (provisioning, settings such as token lifetimes) are
  recorded in that site's own trail with the reason, prefixed "Platform support:".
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

**What an approval signs.** For approvals collected through a workflow, the record's own module
builds the snapshot on the server from the stored record when the signature is created. Whatever
snapshot the browser sends is ignored.

| Record (approval) | The signed snapshot covers |
|---|---|
| Document version (DOC-3 review and approval steps) | Document id, number, title and type; version id and number; change summary; linked change request; file name, type, size and SHA-256 |
| Deviation (DEV-6 closure) | Number, title, description, type, occurrence and discovery dates, department, product/batch reference, linked records, triage (classification, immediate action, initial impact, investigator), root-cause method, analysis and category, product impact assessment, attachments, CAPA links, addenda |
| CAPA (CAPA-3 plan approval) | Number, title, source, problem statement, linked deviations, owner, department, target date, effectiveness criteria and check date, every action (type, kind, description, owner, due date, linked document and version, retraining users and roles) |
| Change request (CHG-3 approval) | Number, title, description, justification, change type, duration, proposed implementation date, initiator, linked records and requalification flags, impact assessments, risk classification and rationale, tasks |

Document obsolescence (DOC-7) and periodic-review reaffirmation (DOC-6) sign the same document
content for the version they act on.

Two other signatures are also built from stored content:
- **Calibration verification (EQP-4) and disposition (EQP-5)** cover the result as recorded: ids,
  performed date, result, tolerance and impact notes, who recorded it, the schedule's parameters and
  tolerance class, and the certificate's name, type and SHA-256. A disposition also covers its
  outcome, note and deviation reference. The certificate's hash is recorded at upload; if the stored
  certificate no longer matches it, signing is refused.
- **Read and understood (TRN-2)** covers the assignment, document and version, and the SHA-256 of the
  version's file when it is the document's Effective version.

**Document files.**
- Each document version records the SHA-256 of its file when it is uploaded.
- When the version is signed, the server hashes the file as stored at that moment and puts that
  hash in the snapshot.
- If the stored file no longer matches the hash recorded at upload, signing is refused and the
  mismatch is logged.
- Versions uploaded before 2026-12-07 have no recorded hash; their file is hashed when they are
  signed.

**Earlier approval signatures.** Approval signatures created before 2026-12-07 hashed only the
record type and id. They remain as they are, but they cannot be checked against record content.

**Who may approve (segregation of duties).** Some users may never approve or reject a record, even
when they hold the step's role:

| Record | Excluded from its approval steps |
|---|---|
| Document version | Its author, and whoever submitted it |
| Deviation (closure) | Its investigator |
| CAPA (plan approval) | Its owner |
| Change request | Its initiator |
| Calibration result (EQP-4 verification, EQP-5 disposition) | Whoever recorded it |
| Maintenance task (EQP-7 verification) | The engineer who completed it |

For quality records, the user who submits the record for approval is not excluded. That is often QA
passing the record on: for example, the QA Head who classifies a change's risk and submits it may
also sign its first approval step.

The workflow engine enforces the rule in four places:
- it refuses an excluded user before the signing token is used or anything is signed;
- it never reassigns a step to an excluded user;
- the record never appears in that user's pending tasks;
- the approval page tells the user that another user must act.

**Signing points in the Quality module (Phase 2).**

| Step | Who signs | Meaning |
|---|---|---|
| Deviation triage (DEV-3) | QA with `deviations:approve` | Reviewed by |
| Deviation closure (DEV-6) | Each step's assignee in the PLT-4 workflow, except the deviation's investigator | The step's meaning |
| CAPA plan approval (CAPA-3) | Each step's assignee in the PLT-4 workflow, except the CAPA's owner | The step's meaning |
| CAPA action completion (CAPA-2, CAPA-6, CAPA-7) | The action's owner only | Action completed by |
| CAPA effectiveness verdict (CAPA-4) | QA with `capa:approve` | Verified by |
| Change impact assessment (CHG-2) | The assessor assigned to that function only | Reviewed by |
| Change approval (CHG-3) | Each step's assignee, except the request's initiator; the template is chosen by risk (`ChangeRequest:minor` / `ChangeRequest:major`) | The step's meaning |
| Change closure verification (CHG-5) | QA with `change_control:approve` | Verified by |

Each signature snapshots what was signed, for example the triage classification and investigator,
the action and its evidence, the function's impact and notes, or the effectiveness verdict and
justification.

**Signing points in the Documents and Training modules.**

| Step | Who signs | Meaning |
|---|---|---|
| Document review and approval (DOC-3) | Each step's assignee in the PLT-4 workflow, except the version's author and submitter | The step's meaning |
| Document obsolescence (DOC-7) | A user with `documents:approve` | QA Disposition |
| Periodic-review reaffirmation (DOC-6) | A user with `documents:approve` | Reviewed by |
| Read and understood (TRN-2) | The trainee | Trained — read and understood |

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

## 3. Approval workflows (PLT-4)

The workflow engine is the approval authority. For document versions, deviations, CAPAs and
change requests, the record's own module binds it to the engine (a record binding).

**The record moves with each step, in the same request.**
- Each approve or reject step changes the record's state inside the same request, before anyone is
  notified.
- Before anything is signed or saved, the module confirms the record can follow the step: it must
  be awaiting that approval. Otherwise the step is refused with a clear error, the signing token is
  not used and nothing is signed. The check and the change use the same server time, read once
  per step, so they cannot disagree (for example about the day, either side of plant midnight).
- If the record still cannot follow a step that has been signed and saved, the step is undone and
  this is audited (`workflow_step_rolled_back`, with the cause). The error reaches the approver,
  who can act again. The signature already given stays on record, because signatures are never
  deleted; the audit event explains it.
- People barred from approving a record (its author, submitter or originator) are left out of that
  record's pending tasks and its "task assigned" notifications, and are refused if they try.

**Submission only through the record's module.** These record types are submitted only through
their own module, which checks the record first: for example, a document version must be a Draft
and meet the CHG-6 change-control gate, and a deviation's investigation must be complete with its
required CAPAs closed. The generic workflow submit endpoint refuses them.

**Outcomes.**

| Record | Final approval | Rejection back to the author | Other steps |
|---|---|---|---|
| Document version | Effective, or Approved until a future effective date | Draft | Under Review until the workflow reaches its final step, then Under Approval |
| Deviation | Closed | Under Investigation | No change |
| CAPA | Plan approved: In Progress; CAPA-6 retraining is requested | Draft | No change |
| Change request | Approved | Rejected, with the mandatory comment | No change |

**Document versions (DOC-2, DOC-3).**
- **Effective date.** The final approver may choose the plant-local day the version becomes
  Effective. Today, or no date, makes it Effective as it is signed. A later day leaves it Approved
  until midnight that day at the plant, when a task that runs every 5 minutes makes it Effective
  and supersedes the prior version, as an audited system event. Past dates, and dates on any step
  but the final one, are refused before anything is signed.
- **Withdraw.** The version's author or submitter can withdraw a version that is Under Review or
  Under Approval back to Draft. A reason is mandatory and is recorded twice: on the version as
  `workflow_withdrawn`, and on the document as the move to Draft. Signatures already given stay on
  record; if the version is resubmitted, every step is signed again.
- **Correcting a rejected draft.** A version's file never changes. A rejected draft is either
  resubmitted unchanged, or cancelled and replaced by a new version.
- **Obsolete documents.** An obsolete document cannot be revised, submitted or approved back into
  use. A document cannot be obsoleted while a newer version is in progress.

## 4. Access control and sessions (PLT-1, PLT-8, SPEC §5.3)

**Accounts.** User accounts are unique and are deactivated, never deleted. A persistent "Logged in
as {name}" banner and a fast "Switch user" button appear on the shop-floor scan pages.

**Passwords.**
- Complexity (minimum length, upper and lower case, number, special character), expiry (default 90
  days) and lockout are platform-wide settings, the same for every site. SPEC §5.3 asks for them to
  be configurable, not per site; this was decided with the developer on 2026-12-08, pending QA
  confirmation.
- An expired password, or a temporary one an administrator set, must be changed before anything
  else: the server refuses every request except changing it, the activity heartbeat and signing out
  (403 `PASSWORD_CHANGE_REQUIRED`), and the app shows the Change password screen. The new password
  must differ from the current one, and the user signs in again after changing it.
- **Temporary passwords (SPEC §5.2).** A password chosen by someone else must not stay in use,
  since it could e-sign as that person. New accounts, a provisioned site's first administrator and
  administrator resets all get a temporary password the user must replace at their next sign-in.
- **Reset.** An administrator (`admin:edit`) can set a temporary password from the Users page, for
  a forgotten or possibly known password. The reset needs a reason and is audited (`password_reset`)
  without the password itself. It ends the user's sessions and clears any lockout. It is refused for
  one's own account, which uses Change password instead.
- **Platform support accounts** can reach every site, so a site administrator cannot reset their
  password or signing PIN, or change their role, status or details (403). Only another platform
  support account can. Platform-support status is re-read on every request, like the role.
- **Signing in to a deactivated account** says so only after the password checks out, so a guess
  never learns whether an account exists; the refusal is audited. A locked account is named before
  the password is checked, because checking it while locked would let an attacker keep guessing.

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
    Unlocking is allowed even when the password must be changed, so a locked shop-floor device
    whose password has expired can unlock and then change it.
- Requests the client makes on its own (notification polling) are marked as background and never
  count as activity. Real user activity that makes no request (reading, scrolling) is reported by a
  heartbeat at most once a minute.
- **Sign out** (desktop sidebar, and Switch user on mobile) ends the server session, so its
  unexpired tokens stop working immediately.
- **The account is checked on every request.** The same guard re-reads the user's account. A
  deactivated account is signed out on its next request (401 `AUTH_ACCOUNT_INACTIVE`). A session
  that began before the password was changed or reset is ended. The role and permissions used are
  the account's current ones, not the token's snapshot, so a role or permission change, approval
  eligibility included, applies to the very next request.

**Roles.** Roles carry a per-module permission matrix (module × view / create / edit / review /
approve / admin), edited by tenant administrators on the Roles page (`/api/v1/admin/roles`).
- Every role creation and edit is audited; edits carry a mandatory reason and record old → new
  permissions.
- Roles are never deleted.
- A change applies to each affected user's next request (the account is re-read every time).
- An edit that would leave the tenant with no ACTIVE user holding `admin:edit` is refused, so a
  tenant can never lock itself out of administration.
- When a release adds permission modules, existing roles hold none of them. The one-time
  `migrate:phase2` grant gives the Deviations, CAPA and Change Control permissions only to roles
  holding `admin:edit`; administrators then grant the rest deliberately. The Roles page flags any
  module that no non-administrator role holds.

## 5. Time and data integrity (SPEC §5.4)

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

**Copies kept by other modules.** Modules never read each other's data. A module publishes facts as
events, and the receiving module keeps a local copy:
- training targets and document versions, from Documents;
- training assignments, from Training;
- qualification records, from Equipment;
- change requests and CAPA retraining requests, from Quality.

Each owning module re-sends its current data once a day, and after a server restart, so an update
that was lost is restored. The receivers only update their copy, and Training never duplicates an
assignment. A re-sent CAPA retraining request leaves alone anyone who has been reassigned, or has
trained on that version, since the request.
