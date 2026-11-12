import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GettingStartedChecklist } from './getting-started-checklist';

const { fetchDocuments } = vi.hoisted(() => ({ fetchDocuments: vi.fn() }));
vi.mock('../../../lib/documents-api', () => ({ fetchDocuments }));

const { fetchEquipmentList } = vi.hoisted(() => ({ fetchEquipmentList: vi.fn() }));
vi.mock('../../../lib/equipment-api', () => ({ fetchEquipmentList }));

const { fetchRoomList } = vi.hoisted(() => ({ fetchRoomList: vi.fn() }));
vi.mock('../../../lib/room-api', () => ({ fetchRoomList }));

const { fetchMaterialLotList } = vi.hoisted(() => ({ fetchMaterialLotList: vi.fn() }));
vi.mock('../../../lib/material-lot-api', () => ({ fetchMaterialLotList }));

function renderChecklist() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <GettingStartedChecklist canViewDocuments canViewEquipment canViewRooms canViewMaterials />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('GettingStartedChecklist', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows the checklist (all steps unchecked) for a genuinely fresh tenant', async () => {
    fetchDocuments.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchRoomList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchMaterialLotList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });

    renderChecklist();

    expect(await screen.findByText('Getting started')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create your first document' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a piece of equipment' })).toBeInTheDocument();
    expect(localStorage.getItem('pharmaqms.getting-started-status')).toBe('active');
  });

  it('never shows for a tenant that already has data', async () => {
    fetchDocuments.mockResolvedValue({ data: [{ id: 'doc-1' }], meta: { page: 1, limit: 1, total: 3 } });
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchRoomList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchMaterialLotList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });

    renderChecklist();

    await waitFor(() => expect(localStorage.getItem('pharmaqms.getting-started-status')).toBe('done'));
    expect(screen.queryByText('Getting started')).not.toBeInTheDocument();
  });

  it('shows partial progress (a completed step struck through) without hiding the whole checklist', async () => {
    fetchDocuments.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchRoomList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchMaterialLotList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    localStorage.setItem('pharmaqms.getting-started-status', 'active');
    fetchDocuments.mockResolvedValue({ data: [{ id: 'doc-1' }], meta: { page: 1, limit: 1, total: 1 } });

    renderChecklist();

    expect(await screen.findByText('Getting started')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Create your first document').tagName).toBe('SPAN'));
    expect(screen.getByRole('link', { name: 'Add a piece of equipment' })).toBeInTheDocument();
  });

  it('dismisses and persists the dismissal', async () => {
    const user = userEvent.setup();
    fetchDocuments.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchRoomList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });
    fetchMaterialLotList.mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } });

    renderChecklist();
    expect(await screen.findByText('Getting started')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /dismiss getting-started checklist/i }));

    expect(screen.queryByText('Getting started')).not.toBeInTheDocument();
    expect(localStorage.getItem('pharmaqms.getting-started-status')).toBe('done');
  });
});
