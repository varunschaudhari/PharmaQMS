# PharmaQMS Phase 2 Readiness — Deviations, CAPA, Change Control

Date: 2026-12-06. Code under review: branch `feature/trn-7-8-eqp-12`, commits `4ce2949` (DEV, CAPA),
`80971c0` (follow-ups) and `6e476fc` (Change Control, CAPA-6/7). Scope: the Phase 2 modules in
SPEC.md §7.5–7.7 and the platform changes they required. This record follows the structure of
*v1-readiness.md*, which remains the record for Phase 1.

**Status of the requirements.** SPEC.md §7.5–7.7 are **provisional**. Field lists, classification
definitions and due-date defaults are to be confirmed against the design partner's SOPs (SPEC.md
§10). Decisions taken during the build are recorded in SPEC.md §7.5–7.7 and in
`validation-pack/CHANGELOG.md`; they need the design partner's confirmation before go-live.

## 1. Test suite status

| Suite | Result |
|---|---|
| Server (Jest + Supertest, in-memory MongoDB) | 106 suites, 679 tests, all passing |
| Client (Vitest + React Testing Library) | 62 files, 201 tests, all passing |
| Lint (server, client, shared) | 0 errors; the remaining warnings pre-date Phase 2 |

These are local runs (Node.js 24, `npm run test`, `npm run lint`) on the commits above plus the
record-PDF change and the added tests of 2026-12-06. **CI has
not yet run on this branch** because it has not been pushed; the formal evidence for this release is
the CI artifact described in *test-evidence.md*, to be archived once CI passes.

## 2. Requirement traceability

`node scripts/generate-traceability.js` regenerated `traceability/traceability-matrix.md` from 167
test files:

- 66 requirements in SPEC.md §6.1 and §7; all **47 P0 requirements** have at least one test naming
  them, so there are **no P0 gaps**. The Phase 2 P0 set is DEV-1…7, CAPA-1…5 and CHG-1…6.
- Every Phase 2 P1 requirement is built and tested: DEV-8, DEV-9, CAPA-6, CAPA-7, CAPA-8, CHG-7,
  CHG-8, CHG-9.
- The only requirement without tests is DOC-10, which is not built (out of scope).

## 3. Authorization review

The Quality module exposes 65 routes under `/api/v1/quality/` (deviations 17, CAPA 17, change
requests 28, lookups 3). None is public. Every route requires a signed-in user of the tenant (global
JWT, session and tenant guards).

- **32 routes** carry a permission check (`@RequirePermission`), for example the registers and
  exports (`*:view`), triage and due-date extensions (`deviations:approve`, `capa:approve`), CAPA
  creation and plan editing (`capa:create`, `capa:edit`), impact-assessment coordination
  (`change_control:review`) and change closure (`change_control:approve`).
- **33 routes** are deliberately open to people without a module permission, because SPEC.md gives
  them to a named person rather than a role. Each one enforces that person in code:

| Who | Routes | Check |
|---|---|---|
| Anyone signed in (DEV-1, DEV-2) | Report a deviation; the "change in progress" banner for a record (CHG-8 — number, title and status only) | None beyond sign-in, by design |
| The reporter, or a deviation editor | Read, edit, log or cancel their own draft or report | `assertCanView` / `assertReporterOrEditor` (deviations controller) |
| The assigned investigator, or a deviation editor | Record the investigation, attach evidence, submit for closure | `assertInvestigatorOrEditor` |
| A CAPA owner or action owner | Read the CAPA and its evidence | `assertCanView` (CAPA controller) |
| The action owner | Upload evidence, e-sign completion (CAPA-2) | Service check against the action owner |
| The action owner, or a CAPA editor | Link the implementing revision (CAPA-7) | Service check |
| The initiator, or a change-control editor | Edit the draft, links, cancel, submit for assessment, revise, start implementation, submit for closure | `assertInitiatorOrEditor` (change-requests controller) |
| The assigned assessor | E-sign their function's impact (CHG-2) | Service check against the assessor |
| The task owner | Upload evidence, complete the task (CHG-4) | Service check against the task owner |
| The person themselves | "Assigned to me" lists (deviations, CAPAs, change requests) | Query filtered by the caller's user id |
| Raisers and editors of change requests | Search equipment / rooms / lots to link | Controller check for `change_control:create` or `edit` |
| Anyone signed in | Pick-lists (departments); the user and role lists only for people who assign work | Controller check |

Tested denials include: the deviation register and triage refused without permission; editing,
logging or cancelling a deviation draft by someone who is neither its reporter nor a deviation
editor; investigation by someone other than the investigator; evidence upload and signed completion
of a CAPA action by someone other than its owner (a valid signature from a CAPA approver is refused);
revision linking by an outsider; every initiator-or-editor change-request action (edit, links,
cancel, submit for assessment, revise, start implementation, submit for closure) by someone who is
neither, including a user who may raise changes but did not raise this one; assessor assignment
without `change_control:review`; impact signing by someone other than the assessor; task completion
by someone other than the owner; closure without `change_control:approve`; raising a change without
`change_control:create`; searching equipment, rooms and lots to link without `change_control:create`
or `edit`; settings changes without `admin:edit`. Each named-person check is also tested from the
allowed side (for example, an initiator holding only `change_control:create` works on their own
request). The new denial tests were confirmed to fail when the check they cover is removed.

## 4. Tenant isolation (Iron Rule 5)

- Every new collection carries `tenantId`, and every compound index starts with it:
  `deviations`, `capas`, `changeRequests`, and the local mirrors `qualityDocumentVersions`,
  `qualityTrainingAssignments`, `qualityQualificationRecords` and `documentChangeRequests`.
- The tenant always comes from the authenticated user. Cross-module events carry the tenant, and
  every mirror reads and writes by tenant.
- Tests with a second tenant prove that another tenant cannot read, list or change deviations, CAPAs
  or change requests; that a document version from another tenant cannot be linked to a deviation;
  that another tenant's users never appear in pick-lists or entity searches; and that each tenant
  sees and changes only its own settings.
- For CAPA-6/7 specifically: a retraining or document-revision action cannot name another tenant's
  document, document version, user or role; a revision held only in another tenant's mirror cannot
  be linked, even under the same document id; another tenant cannot reach the action to link or
  sign it; and training completed in another tenant never counts towards retraining progress.
- A qualification recorded in the Equipment module reaches only its own tenant's Quality mirror.

## 5. Records are never deleted (Iron Rule 3)

No deviation, CAPA or change request can be deleted; drafts that are abandoned are **Cancelled**
with a mandatory reason. The only removals are plan lines that were never approved: a CAPA action
while the CAPA is a draft, and a change-request task or link before the request is approved. Each
removal is audited with the removed content as the "before" value. Closed deviations are read-only;
corrections are appended as addenda.

## 6. Audit trail and electronic signatures

- Every create, update and status change goes through `AuditService.record()`; e2e tests assert the
  real audit events (deviation, change-request and document histories, the retraining request, the
  settings change and the role grant).
- E-signed steps, each needing a fresh credential (tests include refusal without a signing token):

| Step | Meaning |
|---|---|
| DEV-3 deviation triage | Reviewed by |
| DEV-6 deviation closure (PLT-4 workflow) | Per workflow step (seeded as Approved by) |
| CAPA-3 plan approval (PLT-4 workflow) | Per workflow step |
| CAPA-2 action completion, by the action owner | Action completed by |
| CAPA-4 effectiveness verdict | Verified by |
| CHG-2 impact assessment, by the assigned assessor | Reviewed by |
| CHG-3 change approval (PLT-4 workflow, template chosen by risk) | Per workflow step |
| CHG-5 closure verification | Verified by |

- Each record's detail page shows the signature manifest and the History tab, and each record
  downloads as a PDF (`/quality/deviations/{id}/record.pdf`, `/quality/capas/{id}/record.pdf`,
  `/quality/change-requests/{id}/record.pdf`) that prints the full record and ends with its
  signature manifest (SPEC.md §5.2, §7.5–7.7). Only people who may view the record can download it;
  e2e tests render real PDFs and check this, including another tenant getting 404.

## 7. Cross-module integration

Business modules still never read each other's data (CLAUDE.md). Facts cross as events, which the
receiving module keeps in a local, read-only mirror:

| Event | From → to | Used for | Tested end to end |
|---|---|---|---|
| `document.version-changed` | Documents → Quality | Deviation document link (DEV-1), change links (CHG-1), closure check (CHG-5), CAPA-6/7 | Yes (CHG-6 test, real Documents) |
| `change-request.changed` | Quality → Documents | CHG-6 submission gate | Yes (CHG-6 test) |
| `quality.retraining-requested` | Quality → Training | CAPA-6 retraining assignments | Yes (CAPA-6 test, real Training) |
| `training.assignment-changed` | Training → Quality | CAPA-6 progress, CHG-7 counts | Yes (CAPA-6 test) |
| `equipment.qualification-recorded` | Equipment → Quality | CHG-8 requalification check | Yes (CHG-8 test, real Equipment) |

`npm run migrate:phase2 -w server` back-fills the document mirror for versions created before this
release.

**Platform change (PLT-4).** `WorkflowService.submit` accepts an optional template variant (used for
`ChangeRequest:minor` / `ChangeRequest:major`). The instance — and so its signatures, audit trail and
events — stays on the record's own entity type. Behaviour without a variant is unchanged; covered by
a dedicated test.

## 8. Known gaps and follow-ups

Not release blockers for an internal build, but they should be closed or accepted before go-live:

1. **Design-partner confirmation** of the provisional Phase 2 requirements and the build decisions
   recorded in SPEC.md §7.5–7.7.
2. ~~No per-record PDF for deviations, CAPAs or change requests.~~ **Resolved 2026-12-06:** each
   record now downloads as a PDF ending with its signature manifest (§6).
3. **CI evidence**: push the branch, let CI pass, and archive the artifact (*test-evidence.md* §2).
4. ~~Authorization branches without a dedicated test.~~ **Resolved 2026-12-06:** e2e tests now cover
   the deviation-draft and change-request initiator-or-editor checks, CAPA action completion by a
   non-owner on the server, and the entity search (§3).
5. ~~No tenant-isolation test for CAPA-6/7 specifically.~~ **Resolved 2026-12-06** (§4).
6. ~~The Equipment side of `equipment.qualification-recorded` has no test.~~ **Resolved
   2026-12-06:** a test records pass and fail qualifications through the Equipment API and checks
   what the Quality requalification check sees (§7). The CHG-8 closure test still applies the event
   to the mirror directly; the two tests together cover the chain.
7. ~~**Training assignments created before this release are not mirrored**, so CHG-7 counts only
   assignments made after deployment.~~ **Resolved 2026-12-07:** Training re-sends every assignment
   once a day, so Quality's copy also holds assignments created before this release (see §10).
8. **Operator steps per environment**: run `migrate:phase2`; create the `ChangeRequest:minor` and
   `ChangeRequest:major` workflow templates and a `CHANGE_REQUEST` numbering scheme (the demo seed
   creates them); grant Deviations, CAPA and Change Control to the right roles; choose the
   change-controlled document types and impacted functions in Settings.

## 9. Verdict

Phase 2 is functionally complete against SPEC.md §7.5–7.7 with full requirement traceability, and the
Iron Rules hold in the reviewed code and tests. Before go-live: confirm the provisional requirements
with the design partner (§8.1), obtain CI evidence (§8.3) and complete the operator steps (§8.8).
The per-record PDF gap (§8.2) and the test gaps (§8.4–8.6) are resolved.

## 10. Addendum 2026-12-07: approval workflow integrity

A review of how the three modules use the PLT-4 workflow engine found three flaws, all now fixed and
tested. Each is a row in `CHANGELOG.md` dated 2026-12-07.

1. **The generic submit endpoint could bypass the module's checks.** A user with edit permission
   could submit a deviation or CAPA through the generic workflow endpoint, skipping:
   - for a deviation: a complete investigation, and required CAPAs closed;
   - for a CAPA: a complete plan.

   QA's approval was then signed, but the record stayed open and could never be submitted again.
   The generic endpoint now refuses deviations, CAPAs and change requests.
2. **Outcomes could be lost.** They were applied after the approval returned, by an event listener
   that only logged failures. They are now applied inside the approve or reject request. A step the
   record cannot follow is refused before anything is signed.
3. **Approval signatures were not tied to the record's content.** They hashed the record type and
   id sent by the browser. They now hash a snapshot of the record built on the server.

Two further changes in the same review:
- **Originators cannot approve their own records:** a deviation's investigator its closure, a CAPA's
  owner its plan, a change request's initiator the change.
- **Copies kept by other modules are repaired daily:** document versions, training assignments,
  qualification records, change requests and CAPA retraining requests are re-sent once a day.

Test status after these changes: *test-evidence.md* §4.
