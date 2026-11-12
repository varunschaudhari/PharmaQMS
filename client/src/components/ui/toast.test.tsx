import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './toast';

function TriggerButtons() {
  const { showToast } = useToast();
  return (
    <>
      <button onClick={() => showToast('Signed successfully')}>Trigger success</button>
      <button onClick={() => showToast('Something failed', 'error')}>Trigger error</button>
    </>
  );
}

describe('Toast', () => {
  it('shows a success toast and auto-dismisses it after the timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    render(
      <ToastProvider>
        <TriggerButtons />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger success' }));
    expect(screen.getByRole('status')).toHaveTextContent('Signed successfully');

    vi.advanceTimersByTime(4000);
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

    vi.useRealTimers();
  });

  it('shows an error toast and can be dismissed manually', async () => {
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <TriggerButtons />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger error' }));
    expect(screen.getByRole('status')).toHaveTextContent('Something failed');

    await user.click(screen.getByRole('button', { name: /dismiss notification/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('throws when useToast is used outside a ToastProvider', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Bare() {
      useToast();
      return null;
    }
    expect(() => render(<Bare />)).toThrow('useToast must be used within a ToastProvider');
    consoleError.mockRestore();
  });
});
