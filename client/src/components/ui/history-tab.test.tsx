import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HistoryTab } from './history-tab';

const { downloadAuditRecordExport } = vi.hoisted(() => ({ downloadAuditRecordExport: vi.fn() }));

vi.mock('../../lib/audit-api', () => ({
  fetchAuditHistory: vi.fn().mockResolvedValue({
    data: [
      {
        id: 'event-1',
        tenantId: 'tenant-1',
        actorId: 'user-1',
        actorName: 'QA Head',
        entityType: 'Document',
        entityId: 'doc-1',
        action: 'update',
        changes: [
          { field: 'title', oldValue: 'Old Title', newValue: 'New Title' },
          { field: 'nextDueDate', oldValue: undefined, newValue: '2026-06-01' },
        ],
        reason: 'Corrected typo',
        occurredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    meta: { page: 1, limit: 20, total: 1 },
  }),
  downloadAuditRecordExport,
  downloadAuditModuleExport: vi.fn(),
}));

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('PLT-2 HistoryTab', () => {
  it('PLT-2: renders audit events with actor, action, field-level changes, and reason', async () => {
    renderWithQueryClient(<HistoryTab entityType="Document" entityId="doc-1" />);

    await waitFor(() => expect(screen.getByText('QA Head')).toBeInTheDocument());
    // Readable labels on screen, with the raw audit codes kept as titles.
    expect(screen.getByText('Update')).toHaveAttribute('title', 'update');
    expect(screen.getByText('Corrected typo')).toBeInTheDocument();
    expect(screen.getByText('Title')).toHaveAttribute('title', 'title');
    expect(screen.getByText('Old Title')).toBeInTheDocument();
    expect(screen.getByText('New Title')).toBeInTheDocument();
    // A field that had no value before reads "empty", never "undefined".
    expect(screen.getByText('Next due date')).toHaveAttribute('title', 'nextDueDate');
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
  });

  it('PLT-2: the Export (CSV) button downloads this record\'s history for this entityType/entityId', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<HistoryTab entityType="Document" entityId="doc-1" />);

    await user.click(await screen.findByRole('button', { name: 'Export (CSV)' }));
    expect(downloadAuditRecordExport).toHaveBeenCalledWith('Document', 'doc-1', 'csv');
  });

  it('PLT-2 (SPEC §5.1 "PDF/CSV"): the HistoryTab also offers a PDF export of the same record', async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<HistoryTab entityType="Document" entityId="doc-1" />);

    await user.click(await screen.findByRole('button', { name: 'Export (PDF)' }));
    expect(downloadAuditRecordExport).toHaveBeenCalledWith('Document', 'doc-1', 'pdf');
  });
});
