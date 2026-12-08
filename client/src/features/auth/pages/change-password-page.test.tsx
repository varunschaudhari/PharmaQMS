import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProtectedRoute } from '../../../app/protected-route';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../context/auth-context';
import { ChangePasswordPage } from './change-password-page';

const { changePasswordRequest, logoutRequest } = vi.hoisted(() => ({
  changePasswordRequest: vi.fn(),
  logoutRequest: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../api/auth-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/auth-api')>()),
  changePasswordRequest,
  logoutRequest,
}));

function LoginStub() {
  const location = useLocation();
  return <p>Login page {location.search}</p>;
}

function renderAt(path: string) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginStub />} />
          <Route path="/documents" element={<ProtectedRoute><p>Documents</p></ProtectedRoute>} />
          <Route path="/account/password" element={<ProtectedRoute><ChangePasswordPage /></ProtectedRoute>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('PLT-1 change password', () => {
  beforeEach(() => {
    localStorage.clear();
    changePasswordRequest.mockReset();
  });

  it('PLT-1: with an expired or temporary password, every page sends the user to change it first', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ fullName: 'Olive Operator', pcr: true }));
    renderAt('/documents');
    expect(await screen.findByText('Your password has expired or was set by an administrator. Choose a new one to continue.')).toBeInTheDocument();
    expect(screen.queryByText('Documents')).not.toBeInTheDocument();
    expect(screen.getByText('Signed in as Olive Operator')).toBeInTheDocument();
  });

  it('PLT-1: a user without that flag reaches pages normally', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ pcr: false }));
    renderAt('/documents');
    expect(await screen.findByText('Documents')).toBeInTheDocument();
  });

  it('PLT-1: changing the password needs matching new passwords, then signs out and asks to sign in again', async () => {
    const user = userEvent.setup();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ pcr: true }));
    changePasswordRequest.mockResolvedValue(undefined);
    renderAt('/account/password');

    await user.type(await screen.findByLabelText('Current password'), 'Temp0rary!');
    await user.type(screen.getByLabelText('New password'), 'Renewed1!');
    await user.type(screen.getByLabelText('Confirm new password'), 'Renewed2!');
    expect(screen.getByText('The new passwords do not match.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change password' })).toBeDisabled();

    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'Renewed1!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    await waitFor(() => expect(changePasswordRequest).toHaveBeenCalledWith({ currentPassword: 'Temp0rary!', newPassword: 'Renewed1!' }));
    expect(await screen.findByText('Login page ?reason=password-changed')).toBeInTheDocument();
    expect(localStorage.getItem('pharmaqms.accessToken')).toBeNull();
  });

  it('PLT-1 PLT-7: a scanned target is carried through the change to the new sign-in; an outside address is dropped', async () => {
    const user = userEvent.setup();
    changePasswordRequest.mockResolvedValue(undefined);
    for (const [redirect, expected] of [
      ['/s/ABCDE23456', `Login page ?reason=password-changed&redirect=${encodeURIComponent('/s/ABCDE23456')}`],
      ['//evil.example', 'Login page ?reason=password-changed'],
    ] as const) {
      localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ pcr: true }));
      const view = renderAt(`/account/password?redirect=${encodeURIComponent(redirect)}`);
      // eslint-disable-next-line no-await-in-loop
      await user.type(await screen.findByLabelText('Current password'), 'Temp0rary!');
      // eslint-disable-next-line no-await-in-loop
      await user.type(screen.getByLabelText('New password'), 'Renewed1!');
      // eslint-disable-next-line no-await-in-loop
      await user.type(screen.getByLabelText('Confirm new password'), 'Renewed1!');
      // eslint-disable-next-line no-await-in-loop
      await user.click(screen.getByRole('button', { name: 'Change password' }));
      // eslint-disable-next-line no-await-in-loop
      expect(await screen.findByText(expected)).toBeInTheDocument();
      view.unmount();
    }
  });

  it('PLT-1: the server explains a refusal (e.g. the new password matches the current one)', async () => {
    const user = userEvent.setup();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ pcr: true }));
    changePasswordRequest.mockRejectedValue({ isAxiosError: true, response: { data: { error: { message: 'Choose a password different from your current one.' } } } });
    renderAt('/account/password');

    await user.type(await screen.findByLabelText('Current password'), 'Same1!');
    await user.type(screen.getByLabelText('New password'), 'Same1!');
    await user.type(screen.getByLabelText('Confirm new password'), 'Same1!');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Choose a password different from your current one.')).toBeInTheDocument();
  });
});
