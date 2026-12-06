import { useEffect, useId, type MouseEvent, type ReactNode } from 'react';

export interface ModalProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  widthClassName?: string;
  // When false, Escape and click-outside do nothing — callers set this while an irreversible
  // request is in flight (PLT-3: an e-signature must never complete after the user "cancelled").
  dismissible?: boolean;
}

// Replaces every hand-rolled `role="dialog"` overlay in the app (12 independent copies found
// across signature-dialog and equipment/materials/rooms/training panels and mobile cards) with
// one implementation. Adds Escape-to-close and click-outside-to-close, both missing everywhere
// today — `onClose` is always wired to the caller's existing cancel handler, so this is additive
// dismissal, not a behavior change to what confirms/submits the dialog.
export function Modal({ title, description, onClose, children, widthClassName = 'max-w-sm', dismissible = true }: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!dismissible) return undefined;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, dismissible]);

  function handleOverlayMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (dismissible && event.target === event.currentTarget) onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[2px]"
      onMouseDown={handleOverlayMouseDown}
    >
      <div className={`w-full ${widthClassName} space-y-4 rounded-xl border border-neutral-200 bg-surface p-6 shadow-overlay`}>
        <div>
          <h2 id={titleId} className="text-base font-semibold text-neutral-900">
            {title}
          </h2>
          {description && <p className="mt-1 text-sm text-neutral-600">{description}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}
