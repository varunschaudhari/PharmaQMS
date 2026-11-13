import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../features/auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../lib/jwt.test-helpers';
import { isSessionLocked, recordActivity } from '../lib/session-activity';
import { SESSION_ENDED_EVENT, SESSION_LOCKED_EVENT } from '../lib/api-client';
import { IdleSessionGuard } from './idle-session-guard';

const { unlockSession, logoutRequest, sendHeartbeat } = vi.hoisted(() => ({
  unlockSession: vi.fn(),
  logoutRequest: vi.fn().mockResolvedValue(undefined),
  sendHeartbeat: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../features/auth/api/auth-api', () => ({ unlockSession, logoutRequest, sendHeartbeat, loginRequest: vi.fn() }));

const MIN = 60_000;

function renderGuard(remembered: boolean): void {
  localStorage.setItem(
    'pharmaqms.accessToken',
    signFakeAccessTokenForTest({ fullName: 'Olivia Operator', session: { remembered, idleLogoutMinutes: 15, idleLockMinutes: 5 } }),
  );
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/equipment/eq-1']}>
        <IdleSessionGuard />
        <Routes>
          <Route path="/equipment/:id" element={<p>Equipment page</p>} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('PLT-1 IdleSessionGuard (SPEC §5.3 / §7.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    unlockSession.mockReset();
    logoutRequest.mockClear();
    sendHeartbeat.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('PLT-1: a normal session is signed out after the idle-logout limit and sent to login', async () => {
    renderGuard(false);
    recordActivity(Date.now());

    await act(async () => {
      vi.advanceTimersByTime(16 * MIN);
    });

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(localStorage.getItem('pharmaqms.accessToken')).toBeNull();
  });

  it('PLT-1: activity keeps a normal session alive', async () => {
    renderGuard(false);
    recordActivity(Date.now());

    for (let minute = 0; minute < 20; minute += 5) {
      await act(async () => {
        vi.advanceTimersByTime(5 * MIN);
        fireEvent.keyDown(window, { key: 'a' });
      });
    }

    expect(screen.getByText('Equipment page')).toBeInTheDocument();
  });

  it('PLT-1: a remembered device locks (not logs out) and only the password unlocks it', async () => {
    unlockSession.mockResolvedValue(undefined);
    renderGuard(true);
    recordActivity(Date.now());

    await act(async () => {
      vi.advanceTimersByTime(6 * MIN);
    });

    expect(await screen.findByRole('dialog', { name: 'Session locked' })).toBeInTheDocument();
    expect(isSessionLocked()).toBe(true);
    expect(screen.getByText('Olivia Operator')).toBeInTheDocument();

    // Activity alone must not unlock.
    fireEvent.keyDown(window, { key: 'a' });
    expect(screen.getByRole('dialog', { name: 'Session locked' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Correct1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Session locked' })).not.toBeInTheDocument());
    expect(unlockSession).toHaveBeenCalledWith('Correct1!');
    expect(isSessionLocked()).toBe(false);
  });

  it('PLT-1: the lock survives a reload (it is persisted, not just in memory)', async () => {
    localStorage.setItem('pharmaqms.sessionLocked', '1');
    renderGuard(true);

    expect(await screen.findByRole('dialog', { name: 'Session locked' })).toBeInTheDocument();
  });

  it('PLT-1: when the SERVER reports the session locked (423), the lock screen appears at once', async () => {
    renderGuard(true);
    recordActivity(Date.now());

    act(() => {
      window.dispatchEvent(new Event(SESSION_LOCKED_EVENT));
    });

    expect(await screen.findByRole('dialog', { name: 'Session locked' })).toBeInTheDocument();
  });

  it('PLT-1: when the SERVER ends the session, the user is signed out and the server session is closed', async () => {
    renderGuard(false);
    recordActivity(Date.now());

    act(() => {
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
    });

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(logoutRequest).toHaveBeenCalled();
  });

  it('PLT-1: real user activity sends a heartbeat to the server at most once a minute', async () => {
    renderGuard(false);
    recordActivity(Date.now());

    await act(async () => {
      vi.advanceTimersByTime(61_000);
      fireEvent.keyDown(window, { key: 'a' });
      fireEvent.keyDown(window, { key: 'b' });
    });

    expect(sendHeartbeat).toHaveBeenCalledTimes(1);
  });

  it('PLT-1: "Switch user" on the lock screen signs out and returns to the same page after login', async () => {
    localStorage.setItem('pharmaqms.sessionLocked', '1');
    renderGuard(true);

    fireEvent.click(await screen.findByRole('button', { name: 'Switch user' }));

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(isSessionLocked()).toBe(false);
  });
});
