import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { SettingsPage } from './settings-page';

const api = vi.hoisted(() => ({ fetchOwnTenantSettings: vi.fn(), updateOwnTenantSettings: vi.fn(), fetchRoles: vi.fn() }));
vi.mock('../../../lib/admin-api', () => api);
const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory, downloadAuditRecordExport: vi.fn(), downloadAuditModuleExport: vi.fn() }));

const SETTINGS = {
  timezone: 'Asia/Kolkata',
  signatureCredentialType: 'password',
  accessTokenTtlMinutes: 15,
  refreshTokenTtlHoursDefault: 12,
  refreshTokenTtlDaysRemembered: 30,
  idleLogoutMinutes: 15,
  idleLockMinutesRemembered: 5,
  notificationEmailMode: 'immediate',
  trainingGracePeriodDays: 7,
  trainingAssessmentPassMarkPercentage: 80,
  trainingAssessmentMaxAttempts: 3,
  deviationDueDaysCritical: 15,
  deviationDueDaysMajor: 30,
  deviationDueDaysMinor: 45,
  changeControlDocTypes: [],
  changeImpactFunctions: ['Quality Assurance', 'Production'],
  blockUsageWhenCalibrationOverdue: true,
  maintenanceRoleId: null,
  requireMaintenanceVerification: true,
  notificationChannels: ['email'],
  whatsappTemplateNames: {},
};

function renderPage(permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <SettingsPage />
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('PLT-8 DEV-3 SettingsPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.fetchOwnTenantSettings.mockResolvedValue(SETTINGS);
    api.fetchRoles.mockResolvedValue([{ id: 'role-m', name: 'Maintenance Engineer' }]);
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('DEV-3: an admin changes a deviation due-date default; only the changed field is sent, with the mandatory reason', async () => {
    const user = userEvent.setup();
    api.updateOwnTenantSettings.mockResolvedValue({ ...SETTINGS, deviationDueDaysMajor: 20 });
    renderPage(['admin:view', 'admin:edit']);

    const major = await screen.findByLabelText('Major');
    expect(major).toHaveValue(30);
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    await user.clear(major);
    await user.type(major, '20');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Changing: deviationDueDaysMajor')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /reason/i }), 'Align with SOP-QA-012.');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(api.updateOwnTenantSettings).toHaveBeenCalledWith({ settings: { deviationDueDaysMajor: 20 }, reason: 'Align with SOP-QA-012.' }),
    );
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
  });

  it('TRN-6: an admin changes the quiz pass mark, with the mandatory reason', async () => {
    const user = userEvent.setup();
    api.updateOwnTenantSettings.mockResolvedValue({ ...SETTINGS, trainingAssessmentPassMarkPercentage: 70 });
    renderPage(['admin:view', 'admin:edit']);

    const passMark = await screen.findByLabelText('Quiz pass mark (%)');
    expect(passMark).toHaveValue(80);
    expect(screen.getByLabelText('Quiz attempts before QA or the department head must allow more')).toHaveValue(3);
    await user.clear(passMark);
    await user.type(passMark, '70');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.type(screen.getByRole('textbox', { name: /reason/i }), 'Per SOP-QA-020 rev 3.');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(api.updateOwnTenantSettings).toHaveBeenCalledWith({ settings: { trainingAssessmentPassMarkPercentage: 70 }, reason: 'Per SOP-QA-020 rev 3.' }),
    );
  });

  it('PLT-1: with admin:view only, settings are read-only', async () => {
    renderPage(['admin:view']);
    expect(await screen.findByLabelText('Major')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('PLT-8: token lifetimes and notification providers are not on the tenant screen', async () => {
    renderPage(['admin:view', 'admin:edit']);
    await screen.findByLabelText('Major');
    expect(screen.queryByText(/token/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/WhatsApp/i)).not.toBeInTheDocument();
  });

  it('CHG-6 / CHG-2: an admin puts SOPs under change control and edits the impacted functions', async () => {
    const user = userEvent.setup();
    api.updateOwnTenantSettings.mockResolvedValue(SETTINGS);
    renderPage(['admin:view', 'admin:edit']);

    await user.click(await screen.findByRole('checkbox', { name: 'SOP' }));
    const functions = screen.getByLabelText(/Impacted functions/);
    expect(functions).toHaveValue('Quality Assurance\nProduction');
    await user.type(functions, '{enter}Engineering');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.type(screen.getByRole('textbox', { name: /reason/i }), 'Put SOPs under change control.');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(api.updateOwnTenantSettings).toHaveBeenCalledWith({
        settings: { changeControlDocTypes: ['sop'], changeImpactFunctions: ['Quality Assurance', 'Production', 'Engineering'] },
        reason: 'Put SOPs under change control.',
      }),
    );
  });
});
