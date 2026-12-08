# PharmaQMS — System Description & Architecture

SPEC.md §5.5 deliverable. Describes the system as built; requirement IDs refer to SPEC.md.

## 1. Purpose and scope

PharmaQMS is a multi-tenant, 21 CFR Part 11 / EU Annex 11-capable electronic quality management
system for pharmaceutical manufacturers. It manages:

| Module | Requirements | Scope |
|---|---|---|
| Platform | PLT-1 … PLT-8 | Authentication and role-based access, audit trail, electronic signatures, approval workflows, entity numbering, notifications (email, WhatsApp), QR codes and labels, tenant / user / department administration |
| Documents | DOC-1 … DOC-9 | Controlled document lifecycle, versioning, review/approval, controlled copies with QR version check, periodic review, obsolescence, distribution lists |
| Training | TRN-1 … TRN-8 | Training matrix, read-and-understood e-signatures, retraining on new versions, employee training record, overdue tracking, assessments, external training records, QR attendance |
| Equipment | EQP-1 … EQP-12 | Equipment master and QR status card, calibration and out-of-tolerance handling, digital logbook, maintenance, qualification (IQ/OQ/PQ), preventive maintenance, history report, calibration agencies, spare parts, utilization |
| Rooms & materials | QRX-1, QRX-2 | Room cleaning via QR; material lot status labels |
| Quality (Phase 2) | DEV-1 … DEV-9, CAPA-1 … CAPA-8, CHG-1 … CHG-9 | Deviations (reporting, including from QR scans and failed calibrations; triage; investigation; QA closure), CAPA (action plans, owner-signed completion, retraining and document-revision actions, effectiveness checks) and Change Control (impact assessment, risk-based approval, implementation tasks, closure verification, document-revision gate). Registers, metrics and exports for all three |
| Site settings | PLT-8, DEV-3, CHG-2, CHG-6, TRN-6 | Tenant administrators' Settings screen (time zone, signing credential, idle limits, training grace period, quiz pass mark and attempts, deviation due-date defaults, change-control document types and impacted functions, equipment options) |

Out of scope (SPEC.md §3, §8): LIMS/instrument integration, inventory, eBMR, offline mode, native apps,
and the Phase 3 modules (audits, complaints, NCR/OOS, supplier quality).

**Phase 2 status.** The Quality module's requirements (SPEC.md §7.5–7.7) are provisional until the
design partner confirms them against their SOPs; see *phase2-readiness.md*.

## 2. Architecture

```
 Browser (desktop app + mobile /s/:code scan pages, installable PWA)
        │  HTTPS
        ▼
 client  — nginx serving the React SPA; reverse-proxies /api/* to the server
        │
        ▼
 server  — NestJS REST API (/api/v1), stateless; JWT auth
        │            │                 │
        ▼            ▼                 ▼
   MongoDB 7     Redis 7 (BullMQ)   File storage (documents, certificates, photos)
   (all data)    (background jobs)  + Puppeteer/Chromium for server-side PDFs
        │
        ▼
 backup  — nightly mongodump + checksums + restore verification (see backup doc)
```

| Layer | Technology |
|---|---|
| Client | React 18, Vite, Tailwind, TanStack Query, React Router |
| Server | Node.js 20 or later, NestJS 10, Mongoose, zod validation, Puppeteer (PDF), `qrcode` |
| Data | MongoDB 7, with authentication on staging and production: the application's account can only read and insert in the audit trail and the other append-only collections (SPEC §5.1), and cannot create collections or indexes. A db-indexes step creates them as the administrator before each release starts, and the server checks the database at start-up and refuses to start if anything is missing or the account's rights are wrong; Redis 7 for BullMQ job queues: notification delivery, the daily due-date scans, and scheduled tasks every 5 minutes (document effective-date release; daily re-send of the data other modules copy; daily closing of training that is no longer required) |
| Shared | `packages/shared` — types, enums, zod schemas and state-transition maps used by both client and server |
| Deployment | Docker Compose (`mongo`, `redis`, `server`, `client`, `backup`, and the opt-in `backup-offsite`); optional Cloudflare tunnel overlay. Host ports bind to 127.0.0.1 only. |

## 3. Key design controls

| Control | Where it is enforced |
|---|---|
| Tenant isolation | Every collection carries `tenantId`; the tenant is taken only from the authenticated JWT (never from request bodies or params, except at the login boundary); every compound index starts with `tenantId`. Tested per module ("Iron Rule 5" tests). |
| Input validation | Every request body and query is validated by a zod schema from `packages/shared` at the controller edge. |
| Authorization | Global guards (JWT → server session and current account → tenant → permission). The account is re-read on every request, so deactivation and role or permission changes apply at once; an expired or temporary password blocks everything except changing it. Role permissions form a per-module matrix (view / create / edit / review / approve / admin), editable by tenant administrators. Reading an audit trail needs permission to view that kind of record. Only four endpoints are public, plus the signed WhatsApp delivery webhook: health, login, refresh and the DOC-5 version check. |
| State machines | Lifecycle transitions (documents, equipment, rooms, lots, workflows, agencies, spare parts, training assignments, training assessments, deviations, CAPAs, change requests) are explicit transition maps in `packages/shared`; an invalid transition is rejected. |
| Module independence | Business modules never read each other's data. A module publishes facts as events (document versions, training assignments, qualification records, change-request status, retraining requests) and the receiving module keeps a local read-only copy, indexed by tenant. The owning module remains the system of record and keeps the audit trail. Each owning module re-sends its current data once a day (and after a restart), so a lost update is restored; receivers only update their copy. |
| Approval workflows | The PLT-4 engine is the approval authority. For document versions, deviations, CAPAs and change requests, the record's module binds it to the engine: each approve or reject step moves the record inside the same request; a step the record cannot follow is refused before anything is signed; approvers sign a snapshot built on the server; these records are submitted only through their own module; and a record's originator may not approve it. See *audit-trail-and-esignature-design.md* §2–3. |
| No hard deletes | Regulated records are never deleted; they move to Obsolete, Retired or Cancelled. Closed deviations are read-only; corrections are appended as addenda. |
| Site settings | Tenant administrators change only a defined set of settings (admin:edit, mandatory reason, audited field by field). Token lifetimes and notification-provider configuration are changed by platform support only, also with a reason, recorded in that site's own audit trail. Password complexity, expiry and lockout are platform-wide. |
| Audit trail, e-signatures, session controls | See *audit-trail-and-esignature-design.md*. |
| Time | Server UTC timestamps only; times are shown in the tenant's timezone (default Asia/Kolkata) on screens, PDFs and notifications. |
| Backups | See *backup-and-disaster-recovery.md*. |

## 4. Environments and change control

- **Development:** local Docker Compose plus `npm run dev`.
- **CI:** GitHub Actions (`.github/workflows/ci.yml`) runs lint, typecheck, all server and client tests, and the traceability matrix on every push and pull request. Its test reports are the per-release test evidence (*test-evidence.md*).
- **Every release** gets a row in `validation-pack/CHANGELOG.md` with an impact assessment.
- **Tests** embed requirement IDs in their names; `scripts/generate-traceability.js` builds the requirement → test matrix from them.
