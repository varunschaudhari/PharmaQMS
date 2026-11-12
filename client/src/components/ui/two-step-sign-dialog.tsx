import type { SignatureMeaning } from '@pharmaqms/shared';
import type { ReactNode } from 'react';
import { Button } from './button';
import { Modal } from './modal';
import { SignatureDialog } from './signature-dialog';

export interface TwoStepSignDialogProps {
  step: 'note' | 'sign';
  onStepChange: (step: 'note' | 'sign') => void;
  title: string;
  meaning: SignatureMeaning;
  noteValid: boolean;
  onSign: (signingToken: string) => Promise<void>;
  onCancel: () => void;
  children: ReactNode;
}

// Centralizes "note step, then a real e-signature challenge — never both dialogs open at once,"
// a pattern independently reimplemented in calibration-panel.tsx/maintenance-task-panel.tsx/
// pm-panel.tsx. Each caller supplies its own note-step fields (an outcome select, a textarea,
// etc.) as children; this component owns only the step transition and dialog chrome, so the
// compliance rule can only be gotten wrong in one place instead of three.
export function TwoStepSignDialog({ step, onStepChange, title, meaning, noteValid, onSign, onCancel, children }: TwoStepSignDialogProps) {
  if (step === 'sign') {
    return <SignatureDialog meaning={meaning} onSign={onSign} onCancel={onCancel} />;
  }

  return (
    <Modal title={title} onClose={onCancel}>
      <div className="space-y-3">
        {children}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="primary" disabled={!noteValid} onClick={() => onStepChange('sign')}>
            Continue to sign
          </Button>
        </div>
      </div>
    </Modal>
  );
}
