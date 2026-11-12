import { WorkflowInstanceStatus, type WorkflowInstanceData } from '@pharmaqms/shared';
import { Check } from 'lucide-react';
import { StatusBadge } from './badge';

export interface WorkflowStepperProps {
  instance: WorkflowInstanceData;
}

// PLT-4: visualizes an instance's progress through its template's steps. Deliberately only uses
// data available on the instance itself (currentStep, currentStepIndex, totalSteps) rather than
// fetching the full template — template step names are only visible to admins (GET
// /workflow/templates requires admin:view), but any eligible assignee needs to see this.
export function WorkflowStepper({ instance }: WorkflowStepperProps) {
  if (instance.status === WorkflowInstanceStatus.DRAFT) {
    return <p className="text-sm text-neutral-600">Not yet submitted (or returned to the author for revision).</p>;
  }

  return (
    <div className="space-y-2">
      <ol className="flex flex-wrap items-center gap-2 text-sm">
        {Array.from({ length: instance.totalSteps }, (_, index) => {
          const isApproved = instance.status === WorkflowInstanceStatus.APPROVED;
          const isCompleted = isApproved || index < instance.currentStepIndex;
          const isCurrent = !isApproved && index === instance.currentStepIndex;

          const badgeClass = isCompleted
            ? 'bg-success-800 text-white'
            : isCurrent
              ? 'bg-brand-600 text-white'
              : 'bg-neutral-200 text-neutral-500';

          return (
            <li key={index} className="flex items-center gap-2">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${badgeClass}`}
                aria-label={isCompleted ? `Step ${index + 1} completed` : undefined}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
              </span>
              {index < instance.totalSteps - 1 && <span className="text-neutral-300">→</span>}
            </li>
          );
        })}
        {instance.status === WorkflowInstanceStatus.APPROVED && (
          <li className="ml-2">
            <StatusBadge tone="success" label="Approved" />
          </li>
        )}
      </ol>
      {instance.currentStep && (
        <p className="text-sm font-medium text-neutral-900">
          Step {instance.currentStepIndex + 1} of {instance.totalSteps}: {instance.currentStep.name}
        </p>
      )}
    </div>
  );
}
