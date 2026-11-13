import type { DocumentType, DocumentVersionState } from '../enums/document';

// Cross-module domain events (CLAUDE.md: business modules never depend on one another directly).
// A module publishes a fact; a consumer keeps a local mirror of what it needs — the same pattern
// as DOCUMENT_TRAINING_TARGET_CHANGED_EVENT (Documents → Training).

// DEV-1 / CHG-1 / CHG-5 / CHG-6 / CAPA-6 / CAPA-7: Documents publishes every version's identity and
// lifecycle state whenever a version is created, changes state, or its document is retitled.
export const DOCUMENT_VERSION_CHANGED_EVENT = 'document.version-changed';

export interface DocumentVersionChangedEvent {
  tenantId: string;
  documentId: string;
  docNumber: string;
  title: string;
  docType: DocumentType;
  versionId: string;
  versionLabel: string;
  state: DocumentVersionState;
  // CHG-6: the change request this revision is linked to, if any.
  changeRequestId: string | null;
  effectiveDate: string | null;
  createdAt: string;
}
