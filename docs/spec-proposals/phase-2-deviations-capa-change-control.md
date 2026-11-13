**Status: APPROVED 2026-11-13 and merged into SPEC.md §7.5–7.7 (provisional). This file is kept for history; SPEC.md is the source of truth.**

# PROPOSAL — SPEC.md §7.5–7.7: Deviations, CAPA, Change Control (Phase 2)

**Status: DRAFT, not approved. No code may be written against these IDs until they are approved
and merged into SPEC.md** (CLAUDE.md: "If a task is not traceable to a requirement ID, stop and
ask"; "do not invent regulated behavior").

SPEC.md §8 lists Phase 2 as "Deviations, CAPA, Change Control (workflow engine already exists —
these are mostly forms + flows + linkages)" and places it after design-partner go-live. §10 says
the customer's SOPs and forms define the final field lists. Everything below is a starting point
for that conversation.

All three modules reuse the platform:
- PLT-2 audit trail and History tab
- PLT-3 e-signatures with a signature manifest on PDFs
- PLT-4 configurable approval steps
- PLT-5 numbering (e.g. `DEV-2026-0001`)
- PLT-6 due-soon and overdue notifications
- PLT-7 QR

The new rules from this session also apply: a mandatory reason for every change, and times shown
in the tenant's timezone.

---

## 7.5 Deviations (DEV)

**Lifecycle:** `Draft → Logged → Under Investigation → Pending QA Closure → Closed`. Drafts that
were never logged may be `Cancelled`.

| ID | P | Requirement (proposed) |
|---|---|---|
| DEV-1 | P0 | Log a deviation: number (PLT-5), title, description, date/time of occurrence (plant time), date discovered, department, type (planned / unplanned), free-text product/batch reference, reporter (automatic). Optional links to equipment, room, material lot and document version. |
| DEV-2 | P0 | Report from the shop floor: a "Report deviation" action on the QR status cards for equipment, rooms and lots, pre-filled with the scanned entity. |
| DEV-3 | P0 | QA triage: classification (critical / major / minor, with a tenant-configurable definition text), immediate-action / containment note, initial impact assessment, assigned investigator, due date (tenant default per class). Triage is e-signed ("Reviewed by"). |
| DEV-4 | P0 | Investigation: root-cause analysis (method picklist: 5-Why / Fishbone / Other, plus free text), root-cause category, product impact assessment, attachments. |
| DEV-5 | P0 | CAPA linkage: a deviation can raise one or more CAPAs or link existing ones; it can't be closed while a linked CAPA marked "required for closure" is still open. |
| DEV-6 | P0 | Closure: QA closure e-signature ("Approved by") through a PLT-4 workflow (configurable steps, e.g. Dept Head → QA Head). Closed deviations are read-only; corrections need a new linked deviation or an addendum entry. |
| DEV-7 | P0 | Overdue tracking: due-soon and overdue scanner, notifications, QA dashboard widget. Extending a due date is an audited change with a mandatory reason. |
| DEV-8 | P1 | EQP-5 integration: a failed / out-of-tolerance calibration offers "Raise deviation", pre-filled and linked to the calibration record (the reference field SPEC EQP-5 already asks for). |
| DEV-9 | P1 | Deviation register and trend report (by class, department, root-cause category, period), with CSV and PDF export. |

## 7.6 CAPA

**Lifecycle:** `Draft → Open → In Progress → Pending Effectiveness Check → Closed — Effective`, or
`Closed — Not Effective` (which requires a follow-up CAPA).

| ID | P | Requirement (proposed) |
|---|---|---|
| CAPA-1 | P0 | Create a CAPA: number (PLT-5), source (deviation / audit observation / complaint / OOS / management review / other), problem statement, linked source record(s), owner, department, target date. |
| CAPA-2 | P0 | Action plan: one or more actions, each corrective or preventive, with description, owner and due date. Completing an action needs a completion note plus evidence (file upload), and is e-signed by the owner. |
| CAPA-3 | P0 | Plan approval: the action plan is approved through PLT-4 (e.g. Dept Head → QA Head) before work starts. |
| CAPA-4 | P0 | Effectiveness check: criteria and a scheduled date set at plan approval. When due, QA records "effective" or "not effective" with justification (e-signed). Not effective means a new linked CAPA must be raised. |
| CAPA-5 | P0 | Overdue tracking for CAPAs, actions and effectiveness checks (scanner, notifications, dashboard). Due-date extensions need a mandatory reason and QA approval. |
| CAPA-6 | P1 | Training linkage: a CAPA action of type "retraining" creates TRN assignments for the chosen document version and users or roles, and completes when they're all trained. |
| CAPA-7 | P1 | Document linkage: a CAPA action of type "document revision" links to a DOC revision (via CHG when change control applies; see CHG-6). |
| CAPA-8 | P1 | CAPA register and metrics (on-time closure %, effectiveness rate, ageing), with CSV and PDF export. |

## 7.7 Change Control (CHG)

**Lifecycle:** `Draft → Impact Assessment → Pending Approval → Approved → Implementation → Pending
Closure Verification → Closed`, plus `Rejected` and `Cancelled` (drafts).

| ID | P | Requirement (proposed) |
|---|---|---|
| CHG-1 | P0 | Raise a change request: number (PLT-5), title, description, justification, change type (document / equipment / process / facility / supplier / computerized system), temporary or permanent, proposed implementation date, initiator. Links to affected documents, equipment, rooms and materials. |
| CHG-2 | P0 | Impact assessment: each impacted function (QA, QC, Production, Engineering, Regulatory, Validation; tenant-configurable list) records impact yes/no with notes. Risk classification minor / major with rationale. Assessments are e-signed ("Reviewed by"). |
| CHG-3 | P0 | Approval through PLT-4, with steps that can depend on risk (e.g. a major change needs QA Head plus Site Head). E-signed ("Approved by"). Rejection returns the request to the initiator with a mandatory comment. |
| CHG-4 | P0 | Implementation plan: tasks (owner, due date, completion note, evidence). The change can't be closed until every task is complete. |
| CHG-5 | P0 | Closure verification: QA verifies that implementation is complete and that every linked document revision is Effective, then closes with an e-signature ("Verified by"). |
| CHG-6 | P0 | **Link to document revisions (DOC-2/DOC-3):** a new document version can reference an approved change request. When a tenant setting requires it per document type (e.g. SOP, Specification), submitting a new version for approval is **blocked** until it is linked to an *Approved* change request. The change request shows its linked versions and their states, and the version's detail page shows its change request. The DOC-8 change summary is pre-filled from the change request. |
| CHG-7 | P1 | Training impact: when a linked document version becomes Effective, the existing TRN-3 retraining runs as today. The change request shows the training-completion status of its linked versions. |
| CHG-8 | P1 | Equipment and system changes: linking equipment flags its record "change in progress", and closure can require a requalification record (EQP-8). |
| CHG-9 | P1 | Change-control register and ageing report, with CSV and PDF export. |

---

## Decisions needed before these can be merged into SPEC.md

1. **Scope and timing.** SPEC §8 places Phase 2 *after* design-partner go-live, and §10 requires a
   scope, timeline or fee change for additions. Confirm that Phase 2 starts now.
2. **Customer SOPs.** Per §10, get the customer's deviation, CAPA and change-control SOPs and forms.
   Classification definitions, due-date defaults and the impact-function list should come from them.
3. **CHG-6 enforcement.** Should a new document version be blocked without an approved change
   request (configurable per document type, as proposed), or only linked?
4. **Priorities.** Is the P0 set above right for the first Phase 2 release?
5. **Build order.** Recommended: Deviations + CAPA together (DEV-1…7, CAPA-1…5), then Change
   Control (CHG-1…6).
