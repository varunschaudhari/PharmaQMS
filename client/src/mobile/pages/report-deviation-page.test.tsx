import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../features/auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../../lib/jwt.test-helpers';
import { ReportDeviationPage } from './report-deviation-page';

const { resolveQrCode } = vi.hoisted(() => ({ resolveQrCode: vi.fn() }));
vi.mock('../../lib/qr-api', () => ({ resolveQrCode }));

const { createDeviation, fetchQualityLookups } = vi.hoisted(() => ({ createDeviation: vi.fn(), fetchQualityLookups: vi.fn() }));
vi.mock('../../lib/quality-api', () => ({ createDeviation, fetchQualityLookups }));

function LoginProbe() {
  const location = useLocation();
  return <div>Login redirect={location.search}</div>;
}

function ChangePasswordProbe() {
  const location = useLocation();
  return <div>Change password redirect={location.search}</div>;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/login" element={<LoginProbe />} />
            <Route path="/account/password" element={<ChangePasswordProbe />} />
            <Route path="/s/:code/report-deviation" element={<ReportDeviationPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('DEV-2 shop-floor "Report deviation" (/s/:code/report-deviation)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchQualityLookups.mockResolvedValue({ departments: [], users: [] });
  });

  it('PLT-1 DEV-2: a signed-in user whose password must be changed is sent to change it first, keeping the report form as the target', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ pcr: true }));
    renderAt('/s/ABCDE23456/report-deviation');
    await waitFor(() =>
      expect(screen.getByText(`Change password redirect=?redirect=${encodeURIComponent('/s/ABCDE23456/report-deviation')}`)).toBeInTheDocument(),
    );
    expect(resolveQrCode).not.toHaveBeenCalled();
  });

  it('DEV-2: an unauthenticated scan goes to login and comes back to the report form', async () => {
    renderAt('/s/ABCDE23456/report-deviation');
    await waitFor(() =>
      expect(screen.getByText(`Login redirect=?redirect=${encodeURIComponent('/s/ABCDE23456/report-deviation')}`)).toBeInTheDocument(),
    );
  });

  it('DEV-2: the scanned equipment is pre-filled, the "Logged in as" banner shows, and the report is filed against it', async () => {
    const user = userEvent.setup();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ fullName: 'Omkar Operator' }));
    resolveQrCode.mockResolvedValue({ code: 'ABCDE23456', entityType: 'Equipment', entityId: 'eq-1', entityCode: 'EQP-0007', entityName: 'RMG' });
    createDeviation.mockResolvedValue({ id: 'dev-1', deviationNumber: 'DEV-2026-0003' });

    renderAt('/s/ABCDE23456/report-deviation');
    expect(await screen.findByText('EQP-0007 — RMG')).toBeInTheDocument();
    expect(screen.getByText('Omkar Operator')).toBeInTheDocument();
    // Shop floor: report straight away — no draft option.
    expect(screen.queryByRole('button', { name: 'Save as draft' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/Title/), 'Granulator noise');
    await user.type(screen.getByLabelText(/What happened/), 'Grinding noise from the impeller.');
    await user.type(screen.getByLabelText(/Occurred at/), '2026-11-13T10:00');
    await user.type(screen.getByLabelText(/Discovered on/), '2026-11-13');
    await user.click(screen.getByRole('button', { name: 'Report deviation' }));

    await waitFor(() => expect(createDeviation.mock.calls[0][0]).toMatchObject({ equipmentId: 'eq-1', saveAsDraft: false }));
    expect(await screen.findByText('DEV-2026-0003')).toBeInTheDocument();
  });

  it('DEV-2: codes for other record types cannot be used to report', async () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest());
    resolveQrCode.mockResolvedValue({ code: 'DOCCODE123', entityType: 'TrainingSession', entityId: 's-1', entityCode: 'TRS-0001', entityName: 'GMP' });
    renderAt('/s/DOCCODE123/report-deviation');
    expect(await screen.findByText('Deviations can be reported from equipment, room and lot codes.')).toBeInTheDocument();
  });
});
