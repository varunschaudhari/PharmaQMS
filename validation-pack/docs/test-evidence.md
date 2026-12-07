# PharmaQMS — Test Evidence per Release

SPEC.md §5.5: "Test evidence per release (automated test reports count)" and "Requirements
traceability matrix (this spec's requirement IDs → test cases)".

## 1. How evidence is produced

Every push and pull request runs `.github/workflows/ci.yml`:

| Step | Evidence |
|---|---|
| Lint and typecheck (server, client, shared) | CI log |
| Server suites: Jest + Supertest against an in-memory MongoDB; e2e tests assert real audit events, never mocks | `test-evidence/server-jest.json` |
| Client suites: Vitest + React Testing Library | `test-evidence/client-vitest.junit.xml` |
| Requirement → test matrix, generated from test names | `validation-pack/traceability/traceability-matrix.md` and `.json` |
| Commit, run URL and finish time | `test-evidence/run-metadata.txt` |

All of these are uploaded as the build artifact `test-evidence-<commit sha>`, kept for 90 days.

Tests embed requirement IDs in their names (for example `it('DOC-2: only one Effective version
per document', …)`). That's how the matrix is generated, and how each test traces back to SPEC.md.

## 2. Archiving evidence for a release

GitHub keeps artifacts for 90 days, so evidence must be archived for each release:

1. Make sure CI passed on the release commit.
2. Download the `test-evidence-<sha>` artifact.
3. Store it under `validation-pack/evidence/<release>/`, or in the customer's document system, next
   to the release's `CHANGELOG.md` row.
4. Record the commit SHA and the CI run URL in that CHANGELOG row.

## 3. Running the same checks locally

```
npm ci
npm run build -w @pharmaqms/shared
npm run lint
npm run test                          # server + client
node scripts/generate-traceability.js
```

## 4. Current status (2026-12-07)

The code on `main` up to commit `6b81079` was pushed and merged on 2026-12-07 (pull request #1,
merge commit `e1b884c`). CI has run since 2026-12-06, but every run failed at "Server tests" even
though every test passed: Jest could not write its report because the `test-evidence` folder did not
exist yet, and exited with code 1. The workflow now creates the folder first. A rehearsal of every
CI step on Ubuntu 24.04 with Node 20 passed. The first passing CI run is the evidence to archive. It includes Phase 2 (deviations, CAPA, change control) and the 2026-12-06/07 approval
workflow, e-signature, data-repair, equipment, training, material-lot and room-cleaning changes, and the fixes from the 2026-12-07 code and security review, recorded in
`CHANGELOG.md`. Local runs (Node.js 24):

| Check | Result |
|---|---|
| Server tests | 113 suites, 805 tests, all passing |
| Client tests | 68 files, 248 tests, all passing |
| Lint | 0 errors; the remaining warnings pre-date these changes |
| Traceability | Generated from 181 test files: 47 of 47 P0 requirements covered, and 65 of the 66 requirements in SPEC.md §6.1 and §7. The exception is DOC-10 (P2, in-app editor), deferred by SPEC: "v1 = file upload only" |

A code review and a security review of these changes were run on 2026-12-07. The security review
found no high-confidence vulnerabilities. The code review's ten findings were fixed, each with
tests and a `CHANGELOG.md` row marked "code review".

Local results are not release evidence. Once the code is pushed and CI passes, archive the CI
artifact as in §2 and record its run URL in the release's CHANGELOG row. Details:
*phase2-readiness.md*.

Earlier status (2026-12-06, branch `feature/trn-7-8-eqp-12`): server 106 suites / 679 tests, client
62 files / 201 tests, all passing.

Note for local runs: the project needs Node.js 20 or later (`package.json` engines).
