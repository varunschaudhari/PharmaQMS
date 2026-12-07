import { EquipmentStatus } from '@pharmaqms/shared';
import type { PermissionKey } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { MemoryRouter } from 'react-router-dom';
import { CalibrationPanel } from './calibration-panel';

const {
  fetchCalibrationSchedule,
  fetchCalibrationRecords,
  upsertCalibrationSchedule,
  recordCalibrationResult,
  verifyCalibrationRecord,
  dispositionCalibrationRecord,
} = vi.hoisted(() => ({
  fetchCalibrationSchedule: vi.fn(),
  fetchCalibrationRecords: vi.fn(),
  upsertCalibrationSchedule: vi.fn(),
  recordCalibrationResult: vi.fn(),
  verifyCalibrationRecord: vi.fn(),
  dispositionCalibrationRecord: vi.fn(),
}));
vi.mock('../../../lib/equipment-api', () => ({
  fetchCalibrationSchedule,
  fetchCalibrationRecords,
  upsertCalibrationSchedule,
  recordCalibrationResult,
  verifyCalibrationRecord,
  dispositionCalibrationRecord,
}));

const { challengeSignature } = vi.hoisted(() => ({ challengeSignature: vi.fn() }));
vi.mock('../../../lib/esign-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/esign-api')>()),
  challengeSignature,
}));

function renderPanel(permissions: PermissionKey[], equipmentStatus?: EquipmentStatus) {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        {/* The panel links out (DEV-8 "Raise deviation"), so it needs the router it always has in the app. */}
        <MemoryRouter>
          <CalibrationPanel equipmentId="eq-1" equipmentLabel="EQP-0001 — pH meter" equipmentStatus={equipmentStatus} />
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('EQP-4 EQP-5 CalibrationPanel', () => {
  beforeEach(() => {
    fetchCalibrationSchedule.mockResolvedValue(null);
    fetchCalibrationRecords.mockResolvedValue([]);
    challengeSignature.mockResolvedValue({ signingToken: 'tok-1', expiresAt: '2026-01-01T00:00:00.000Z' });
  });

  it('EQP-4: an operator with no equipment:edit/approve sees records but no schedule/record forms', async () => {
    fetchCalibrationRecords.mockResolvedValue([
      { id: 'rec-1', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-01-01T00:00:00.000Z', result: 'pass', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: null, status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'u1', createdAt: '2026-01-01T00:00:00.000Z' },
    ]);
    renderPanel([]);

    await waitFor(() => expect(screen.getByText(/PASS/)).toBeInTheDocument());
    expect(screen.queryByLabelText(/^Parameters/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'QA verify' })).not.toBeInTheDocument();
  });

  it('EQP-4: an engineer can create a calibration schedule', async () => {
    const user = userEvent.setup();
    upsertCalibrationSchedule.mockResolvedValue({
      id: 'sch-1', tenantId: 't1', equipmentId: 'eq-1', frequencyMonths: 12,
      parameters: 'pH buffers', toleranceClass: 'Class A', agencyType: 'internal', agencyName: null,
      nextDueDate: '2026-01-01T00:00:00.000Z',
    });
    renderPanel(['equipment:edit']);

    await waitFor(() => expect(screen.getByLabelText(/^Parameters/)).toBeInTheDocument());
    await user.type(screen.getByLabelText(/^Frequency/), '12');
    await user.type(screen.getByLabelText(/^Tolerance class/), 'Class A');
    await user.type(screen.getByLabelText(/^Parameters/), 'pH buffers');
    await user.type(screen.getByLabelText(/^Next due date/), '2026-01-01');
    await user.click(screen.getByRole('button', { name: 'Create schedule' }));

    await waitFor(() =>
      expect(upsertCalibrationSchedule).toHaveBeenCalledWith('eq-1', expect.objectContaining({ frequencyMonths: 12, parameters: 'pH buffers' })),
    );
  });

  it('EQP-4: QA can verify a PASS record pending verification', async () => {
    const user = userEvent.setup();
    fetchCalibrationRecords.mockResolvedValue([
      { id: 'rec-1', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-01-01T00:00:00.000Z', result: 'pass', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: null, status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'u1', createdAt: '2026-01-01T00:00:00.000Z' },
    ]);
    verifyCalibrationRecord.mockResolvedValue({});
    renderPanel(['equipment:approve']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'QA verify' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'QA verify' }));
    expect(screen.getByText('Verified by')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() => expect(verifyCalibrationRecord).toHaveBeenCalledWith('eq-1', 'rec-1', 'tok-1'));
  });

  it('EQP-5: QA disposition requires a note before the signature dialog appears', async () => {
    const user = userEvent.setup();
    fetchCalibrationRecords.mockResolvedValue([
      { id: 'rec-2', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-01-01T00:00:00.000Z', result: 'fail', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: 'Drifted out of tolerance.', status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'u1', createdAt: '2026-01-01T00:00:00.000Z' },
    ]);
    dispositionCalibrationRecord.mockResolvedValue({});
    renderPanel(['equipment:approve']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'QA disposition' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'QA disposition' }));

    const continueButton = screen.getByRole('button', { name: 'Continue to sign' });
    expect(continueButton).toBeDisabled();
    await user.type(screen.getByLabelText(/^Disposition note/), 'Risk assessed as acceptable.');
    expect(continueButton).toBeEnabled();
    await user.click(continueButton);

    expect(screen.getByText('QA Disposition')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() =>
      expect(dispositionCalibrationRecord).toHaveBeenCalledWith(
        'eq-1',
        'rec-2',
        expect.objectContaining({ outcome: 'release', note: 'Risk assessed as acceptable.', signingToken: 'tok-1' }),
      ),
    );
  });

  it('DEV-8: a failed calibration offers "Raise deviation", pre-filled with the equipment and linked to the record', async () => {
    fetchCalibrationRecords.mockResolvedValue([
      { id: 'rec-9', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-06-01T00:00:00.000Z', result: 'fail', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: 'Drifted 8%.', status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'u1', createdAt: '2026-06-01T00:00:00.000Z' },
    ]);
    renderPanel([]);
    const link = await screen.findByRole('link', { name: 'Raise deviation' });
    expect(link.getAttribute('href')).toBe(
      `/quality/deviations/new?equipmentId=eq-1&calibrationRecordId=rec-9&linkLabel=${encodeURIComponent('EQP-0001 — pH meter')}`,
    );
  });
  describe('EQP-5 quarantined equipment', () => {
    const passPending = { id: 'rec-2', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-01-10T00:00:00.000Z', result: 'pass', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: null, status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'u9', createdAt: '2026-01-10T00:00:00.000Z' };
    const failDispositioned = { ...passPending, id: 'rec-1', result: 'fail', status: 'dispositioned', impactAssessmentNote: 'Drift.' };

    it('EQP-5: QA is told that verifying a passing calibration also releases quarantined equipment', async () => {
      fetchCalibrationRecords.mockResolvedValue([passPending, failDispositioned]);
      renderPanel(['equipment:approve'], EquipmentStatus.DO_NOT_USE);
      expect(await screen.findByText('Verifying this passing calibration also releases the equipment from Do Not Use.')).toBeInTheDocument();
    });

    it('EQP-5: while a failed result still waits for disposition, QA is told the equipment stays Do Not Use', async () => {
      fetchCalibrationRecords.mockResolvedValue([passPending, { ...failDispositioned, status: 'pending_qa_verification' }]);
      renderPanel(['equipment:approve'], EquipmentStatus.DO_NOT_USE);
      expect(await screen.findByText('The equipment stays Do Not Use until the failed result below is dispositioned.')).toBeInTheDocument();
    });
  });
  it('EQP-4 / EQP-5: whoever recorded a calibration is not offered QA verify or disposition', async () => {
    const own = { id: 'rec-3', tenantId: 't1', equipmentId: 'eq-1', scheduleId: 'sch-1', performedDate: '2026-01-10T00:00:00.000Z', result: 'pass', certificateFileName: 'c.pdf', certificateContentType: 'application/pdf', toleranceNotes: null, impactAssessmentNote: null, status: 'pending_qa_verification', deviationRef: null, recordedByUserId: 'user-1', createdAt: '2026-01-10T00:00:00.000Z' };
    fetchCalibrationRecords.mockResolvedValue([own, { ...own, id: 'rec-4', result: 'fail', impactAssessmentNote: 'Drift.' }]);
    renderPanel(['equipment:approve']);
    expect(await screen.findAllByText('You recorded this calibration, so another user must verify or disposition it.')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'QA verify' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'QA disposition' })).not.toBeInTheDocument();
  });
});
