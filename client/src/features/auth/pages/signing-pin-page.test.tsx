import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SigningPinPage } from './signing-pin-page';

const { fetchSigningPinStatus, setSigningPin } = vi.hoisted(() => ({ fetchSigningPinStatus: vi.fn(), setSigningPin: vi.fn() }));
vi.mock('../api/auth-api', () => ({ fetchSigningPinStatus, setSigningPin }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SigningPinPage />
    </QueryClientProvider>,
  );
}

async function fill(current: string, pin: string, confirm: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/Current password/), current);
  await user.type(screen.getByLabelText(/New 6-digit PIN/), pin);
  await user.type(screen.getByLabelText(/Confirm PIN/), confirm);
  await user.click(screen.getByRole('button', { name: 'Save PIN' }));
}

describe('PLT-3 SigningPinPage (SPEC §5.2 password-or-PIN)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchSigningPinStatus.mockResolvedValue({ isSet: false, setAt: null, signatureCredential: 'pin' });
  });

  it('PLT-3: shows that no PIN is set and that the organisation signs with PINs', async () => {
    renderPage();
    expect(await screen.findByText('Your organisation signs with PINs.')).toBeInTheDocument();
    expect(screen.getByText(/You have not set a signing PIN yet/)).toBeInTheDocument();
  });

  it('PLT-3: trivial or mismatched PINs are rejected before anything is sent', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Your organisation signs with PINs.');

    await fill('Correct1!', '111111', '111111');
    expect(await screen.findByText(/less predictable PIN/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/New 6-digit PIN/));
    await user.clear(screen.getByLabelText(/Confirm PIN/));
    await user.type(screen.getByLabelText(/New 6-digit PIN/), '480213');
    await user.type(screen.getByLabelText(/Confirm PIN/), '480214');
    await user.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByText('The two PIN entries do not match.')).toBeInTheDocument();

    expect(setSigningPin).not.toHaveBeenCalled();
  });

  it('PLT-3: a valid PIN is saved together with the current password', async () => {
    setSigningPin.mockResolvedValue({ isSet: true, setAt: '2026-11-13T05:00:00.000Z', signatureCredential: 'pin' });
    renderPage();
    await screen.findByText(/You have not set a signing PIN yet/);

    await fill('Correct1!', '480213', '480213');

    await waitFor(() => expect(setSigningPin).toHaveBeenCalledWith({ currentPassword: 'Correct1!', pin: '480213' }));
    expect(await screen.findByText('Your signing PIN has been saved.')).toBeInTheDocument();
  });
});
