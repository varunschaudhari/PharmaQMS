import { useEffect, useId, type MouseEvent, type ReactNode } from 'react';

export interface ModalProps {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  widthClassName?: string;
}

// Replaces every hand-rolled `role="dialog"` overlay in the app (12 independent copies found
// across signature-dialog and equipment/materials/rooms/training panels and mobile cards) with
// one implementation. Adds Escape-to-close and click-outside-to-close, both missing everywhere
// today — `onClose` is always wired to the caller's existing cancel handler, so this is additive
// dismissal, not a behavior change to what confirms/submits the dialog.
export function Modal({ title, description, onClose, children, widthClassName = 'max-w-sm' }: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function handleOverlayMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 flex items-center justify-center bg-black/40"
      onMouseDown={handleOverlayMouseDown}
    >
      <div className={`w-full ${widthClassName} space-y-4 rounded-lg bg-surface p-6 shadow-lg`}>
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
