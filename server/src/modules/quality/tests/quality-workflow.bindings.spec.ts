import { WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import type { CapaService } from '../capa.service';
import type { ChangeRequestService } from '../change-request.service';
import type { DeviationService } from '../deviation.service';
import { CapaWorkflowBinding, ChangeRequestWorkflowBinding, DeviationWorkflowBinding, qualityOutcome } from '../quality-workflow.bindings';

describe('DEV-6 CAPA-3 CHG-3 quality record ↔ PLT-4 workflow binding', () => {
  it('DEV-6 / CAPA-3 / CHG-3: only the final approval and a rejection back to the author change the record; moving between steps does not', () => {
    expect(qualityOutcome({ action: WorkflowAction.APPROVE, toStatus: WorkflowInstanceStatus.APPROVED })).toBe('approved');
    expect(qualityOutcome({ action: WorkflowAction.REJECT, toStatus: WorkflowInstanceStatus.DRAFT })).toBe('rejected');
    expect(qualityOutcome({ action: WorkflowAction.APPROVE, toStatus: WorkflowInstanceStatus.IN_PROGRESS })).toBeNull();
    expect(qualityOutcome({ action: WorkflowAction.REJECT, toStatus: WorkflowInstanceStatus.IN_PROGRESS })).toBeNull();
  });

  it('PLT-4 / DEV-6 / CAPA-3 / CHG-3: an effective date sent with a quality record approval is refused before anything is signed, not ignored', async () => {
    const lookup = jest.fn();
    const bindings = [
      new DeviationWorkflowBinding({ findOrThrow: lookup } as unknown as DeviationService),
      new CapaWorkflowBinding({ findOrThrow: lookup } as unknown as CapaService),
      new ChangeRequestWorkflowBinding({ findOrThrow: lookup } as unknown as ChangeRequestService),
    ];
    const change = {
      tenantId: 't1', entityType: 'Capa', entityId: 'rec-1', action: WorkflowAction.APPROVE as const,
      fromStatus: WorkflowInstanceStatus.IN_PROGRESS, toStatus: WorkflowInstanceStatus.APPROVED, fromStepIndex: 0, toStepIndex: 0, stepCount: 1,
      actor: { userId: 'qa-1', fullName: 'Quinn' }, comment: null, effectiveDate: '2027-01-01', decidedAt: new Date(),
    };
    for (const binding of bindings) {
      await expect(binding.assertCanApply(change)).rejects.toThrow('This record does not take an effective date.');
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});
