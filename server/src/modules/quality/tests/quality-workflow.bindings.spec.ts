import { WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import { qualityOutcome } from '../quality-workflow.bindings';

describe('DEV-6 CAPA-3 CHG-3 quality record ↔ PLT-4 workflow binding', () => {
  it('DEV-6 / CAPA-3 / CHG-3: only the final approval and a rejection back to the author change the record; moving between steps does not', () => {
    expect(qualityOutcome({ action: WorkflowAction.APPROVE, toStatus: WorkflowInstanceStatus.APPROVED })).toBe('approved');
    expect(qualityOutcome({ action: WorkflowAction.REJECT, toStatus: WorkflowInstanceStatus.DRAFT })).toBe('rejected');
    expect(qualityOutcome({ action: WorkflowAction.APPROVE, toStatus: WorkflowInstanceStatus.IN_PROGRESS })).toBeNull();
    expect(qualityOutcome({ action: WorkflowAction.REJECT, toStatus: WorkflowInstanceStatus.IN_PROGRESS })).toBeNull();
  });
});
