import { CredentialType, SignatureMeaning } from '@pharmaqms/shared';
import { signFakeAccessTokenForTest } from '../../lib/jwt.test-helpers';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SignatureDialog } from './signature-dialog';

const { challengeSignature } = vi.hoisted(() => ({
  challengeSignature: vi.fn(),
}));

vi.mock('../../lib/esign-api', () => ({
  challengeSignature,
}));

describe('PLT-3 SignatureDialog', () => {
  it('PLT-3: shows the signature meaning and hands the caller a signing token after a successful challenge', async () => {
    const user = userEvent.setup();
    challengeSignature.mockResolvedValue({ signingToken: 'signing-token-1', expiresAt: '2026-01-01T00:00:00.000Z' });

    const onSign = vi.fn().mockResolvedValue(undefined);
    render(<SignatureDialog meaning={SignatureMeaning.APPROVED_BY} onSign={onSign} onCancel={vi.fn()} />);

    expect(screen.getByText('Approved by')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() => expect(onSign).toHaveBeenCalledWith('signing-token-1'));
    expect(challengeSignature).toHaveBeenCalledWith('Correct1!');
  });

  it('PLT-3: shows an error message when the credential challenge fails', async () => {
    const user = userEvent.setup();
    challengeSignature.mockRejectedValue({
      isAxiosError: true,
      response: { data: { error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Incorrect password.' } } },
    });

    render(<SignatureDialog meaning={SignatureMeaning.REVIEWED_BY} onSign={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() => expect(screen.getByText('Incorrect password.')).toBeInTheDocument());
  });

  it('PLT-3: Escape and click-outside cannot cancel a signature while it is being submitted', async () => {
    const user = userEvent.setup();
    let resolveChallenge: (value: { signingToken: string; expiresAt: string }) => void = () => undefined;
    challengeSignature.mockReturnValue(
      new Promise((resolve) => {
        resolveChallenge = resolve;
      }),
    );
    const onSign = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    render(<SignatureDialog meaning={SignatureMeaning.APPROVED_BY} onSign={onSign} onCancel={onCancel} />);

    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));
    await waitFor(() => expect(challengeSignature).toHaveBeenCalled());

    await user.keyboard('{Escape}');
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onCancel).not.toHaveBeenCalled();

    resolveChallenge({ signingToken: 'signing-token-2', expiresAt: '2026-01-01T00:00:00.000Z' });
    await waitFor(() => expect(onSign).toHaveBeenCalledWith('signing-token-2'));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('PLT-3 (SPEC §5.2): on a PIN tenant the dialog asks for the 6-digit signing PIN', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ signatureCredential: CredentialType.PIN }));
    const user = userEvent.setup();
    challengeSignature.mockResolvedValue({ signingToken: 'signing-token-3', expiresAt: '2026-01-01T00:00:00.000Z' });
    const onSign = vi.fn().mockResolvedValue(undefined);
    render(<SignatureDialog meaning={SignatureMeaning.APPROVED_BY} onSign={onSign} onCancel={vi.fn()} />);

    const pinInput = screen.getByLabelText('Signing PIN');
    expect(pinInput).toHaveAttribute('inputmode', 'numeric');
    expect(pinInput).toHaveAttribute('maxlength', '6');
    await user.type(pinInput, '480213');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() => expect(challengeSignature).toHaveBeenCalledWith('480213'));
    localStorage.clear();
  });

  it('PLT-3: when the user has no PIN yet, the dialog says so and links to set one', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ signatureCredential: CredentialType.PIN }));
    const user = userEvent.setup();
    challengeSignature.mockRejectedValue({
      isAxiosError: true,
      response: { data: { error: { code: 'SIGNING_PIN_NOT_SET', message: 'You have not set a signing PIN yet.' } } },
    });
    render(<SignatureDialog meaning={SignatureMeaning.APPROVED_BY} onSign={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText('Signing PIN'), '480213');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    expect(await screen.findByRole('link', { name: 'Set your signing PIN' })).toHaveAttribute('href', '/account/signing-pin');
    localStorage.clear();
  });

  it('PLT-3: Escape and click-outside still cancel the dialog when no signature is in flight', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<SignatureDialog meaning={SignatureMeaning.APPROVED_BY} onSign={vi.fn()} onCancel={onCancel} />);

    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
