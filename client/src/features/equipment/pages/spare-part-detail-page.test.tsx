import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SparePartDetailPage } from './spare-part-detail-page';

const { fetchSparePart, updateSparePart, transitionSparePartStatus } = vi.hoisted(() => ({
  fetchSparePart: vi.fn(),
  updateSparePart: vi.fn(),
  transitionSparePartStatus: vi.fn(),
}));
vi.mock('../../../lib/spare-part-api', () => ({
  fetchSparePart,
  updateSparePart,
  transitionSparePartStatus,
}));

const { fetchEquipmentList } = vi.hoisted(() => ({ fetchEquipmentList: vi.fn() }));
vi.mock('../../../lib/equipment-api', () => ({ fetchEquipmentList }));

const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/equipment/spare-parts/part-1']}>
        <Routes>
          <Route path="/equipment/spare-parts/:id" element={<SparePartDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EQP-12 SparePartDetailPage', () => {
  it('EQP-12: shows metadata and discontinues the part', async () => {
    const user = userEvent.setup();
    fetchSparePart.mockResolvedValue({
      id: 'part-1', tenantId: 't1', partNumber: 'SKF-6205-2RS', name: 'Ball bearing', description: null,
      supplier: 'SKF', status: 'active', linkedEquipmentIds: [], createdAt: '2026-08-01T00:00:00.000Z',
    });
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0 } });
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    transitionSparePartStatus.mockResolvedValue({});

    renderPage();

    await waitFor(() => expect(screen.getByText('Ball bearing')).toBeInTheDocument());
    expect(screen.getByText(/Supplier: SKF/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Discontinue' }));
    // SPEC §5.1: nothing is sent until a reason is given.
    expect(transitionSparePartStatus).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason for change/), 'Supplier stopped making it.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(transitionSparePartStatus).toHaveBeenCalledWith('part-1', 'discontinued', 'Supplier stopped making it.'));
  });

  it('EQP-12: links equipment via the checkbox editor and saves', async () => {
    const user = userEvent.setup();
    fetchSparePart.mockResolvedValue({
      id: 'part-1', tenantId: 't1', partNumber: 'SKF-6205-2RS', name: 'Ball bearing', description: null,
      supplier: 'SKF', status: 'active', linkedEquipmentIds: [], createdAt: '2026-08-01T00:00:00.000Z',
    });
    fetchEquipmentList.mockResolvedValue({
      data: [{ id: 'eq-1', equipmentCode: 'EQP-0001', name: 'Autoclave', qr: null }],
      meta: { page: 1, limit: 100, total: 1 },
    });
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    updateSparePart.mockResolvedValue({});

    renderPage();
    await waitFor(() => expect(screen.getByText(/EQP-0001 — Autoclave/)).toBeInTheDocument());

    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Save linked equipment' }));
    await user.type(screen.getByLabelText(/Reason for change/), 'Fits the new press.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateSparePart).toHaveBeenCalledWith('part-1', { linkedEquipmentIds: ['eq-1'], reason: 'Fits the new press.' }));
  });
});
