import type { QualityDocumentVersionData } from '@pharmaqms/shared';

// DEV-1 / CHG-1 / CAPA-6: "SOP-QA-001 v2.0 — Title", the same label the server stores on links.
export function documentVersionLabel(version: Pick<QualityDocumentVersionData, 'docNumber' | 'versionLabel' | 'title'>): string {
  return `${version.docNumber} v${version.versionLabel} — ${version.title}`;
}
