import { describe, expect, it } from 'vitest';
import { workflowEntityTypeLabel, workflowRecordLabel } from './workflow-labels';

describe('PLT-4 workflow record labels', () => {
  it('PLT-4: names record types as words', () => {
    expect(workflowEntityTypeLabel('DocumentVersion')).toBe('Document version');
    expect(workflowEntityTypeLabel('ChangeRequest')).toBe('Change request');
    expect(workflowEntityTypeLabel('Deviation')).toBe('Deviation');
    expect(workflowEntityTypeLabel('Capa')).toBe('CAPA');
  });

  it('PLT-4: prefers the record label from the server and falls back to type and id', () => {
    expect(workflowRecordLabel({ entityType: 'DocumentVersion', entityId: 'v1', entityLabel: 'SOP-QA-001 v1.0 — Gowning' })).toBe('SOP-QA-001 v1.0 — Gowning');
    expect(workflowRecordLabel({ entityType: 'DocumentVersion', entityId: 'v1', entityLabel: null })).toBe('Document version v1');
    expect(workflowRecordLabel({ entityType: 'Deviation', entityId: 'd1' })).toBe('Deviation d1');
  });
});
