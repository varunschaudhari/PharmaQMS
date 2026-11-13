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
