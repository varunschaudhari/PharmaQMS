import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { EquipmentUtilizationPanel } from './equipment-utilization-panel';

const { fetchEquipmentUtilization } = vi.hoisted(() => ({ fetchEquipmentUtilization: vi.fn() }));
vi.mock('../../../lib/equipment-api', () => ({ fetchEquipmentUtilization }));

const { fetchSpareParts } = vi.hoisted(() => ({ fetchSpareParts: vi.fn() }));
vi.mock('../../../lib/spare-part-api', () => ({ fetchSpareParts }));

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <EquipmentUtilizationPanel equipmentId="eq-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EQP-12 EquipmentUtilizationPanel', () => {
  it('EQP-12: shows all-time/30-day usage totals and the linked spare parts list', async () => {
    fetchEquipmentUtilization.mockResolvedValue({
      equipmentId: 'eq-1',
      equipmentCode: 'EQP-0001',
      name: 'Autoclave',
      totalUsageMinutesAllTime: 125,
      sessionCountAllTime: 3,
      totalUsageMinutesLast30Days: 65,
      sessionCountLast30Days: 1,
      lastUsedAt: '2026-08-01T09:30:00.000Z',
    });
    fetchSpareParts.mockResolvedValue({
      data: [{ id: 'part-1', tenantId: 't1', partNumber: 'SKF-6205-2RS', name: 'Ball bearing', description: null, supplier: 'SKF', status: 'active', linkedEquipmentIds: ['eq-1'], createdAt: '2026-08-01T00:00:00.000Z' }],
      meta: { page: 1, limit: 100, total: 1 },
    });

    renderPanel();

    await waitFor(() => expect(screen.getByText('2h 5m')).toBeInTheDocument());
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('1h 5m')).toBeInTheDocument();
    expect(await screen.findByText('SKF-6205-2RS')).toBeInTheDocument();
    expect(screen.getByText(/Ball bearing/)).toBeInTheDocument();
  });

  it('EQP-12: shows a placeholder when no spare parts are linked yet', async () => {
    fetchEquipmentUtilization.mockResolvedValue({
      equipmentId: 'eq-1', equipmentCode: 'EQP-0001', name: 'Autoclave',
      totalUsageMinutesAllTime: 0, sessionCountAllTime: 0, totalUsageMinutesLast30Days: 0, sessionCountLast30Days: 0, lastUsedAt: null,
    });
    fetchSpareParts.mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0 } });

    renderPanel();

    expect(await screen.findByText('No spare parts linked yet.')).toBeInTheDocument();
  });
});
