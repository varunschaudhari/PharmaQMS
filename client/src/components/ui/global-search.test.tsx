import type { PermissionKey } from '@pharmaqms/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../features/auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../../lib/jwt.test-helpers';
import { GlobalSearch } from './global-search';

const { fetchDocuments } = vi.hoisted(() => ({ fetchDocuments: vi.fn() }));
vi.mock('../../lib/documents-api', () => ({ fetchDocuments }));

const { fetchEquipmentList } = vi.hoisted(() => ({ fetchEquipmentList: vi.fn() }));
vi.mock('../../lib/equipment-api', () => ({ fetchEquipmentList }));

const { fetchRoomList } = vi.hoisted(() => ({ fetchRoomList: vi.fn() }));
vi.mock('../../lib/room-api', () => ({ fetchRoomList }));

const { fetchMaterialLotList } = vi.hoisted(() => ({ fetchMaterialLotList: vi.fn() }));
vi.mock('../../lib/material-lot-api', () => ({ fetchMaterialLotList }));

function renderSearch(permissions: PermissionKey[]) {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions }));
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<GlobalSearch />} />
          <Route path="/equipment/:id" element={<div>Equipment Detail Page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('Global quick-search', () => {
  it('finds and navigates to a matching equipment record, and skips modules the user cannot view', async () => {
    const user = userEvent.setup();
    fetchEquipmentList.mockResolvedValue({
      data: [{ id: 'eq-1', equipmentCode: 'EQP-0005', name: 'Autoclave AC-1' }],
      meta: { page: 1, limit: 5, total: 1 },
    });

    renderSearch(['equipment:view']);

    await user.click(screen.getByRole('button', { name: /search/i }));
    await user.type(screen.getByRole('combobox', { name: /search by number/i }), 'EQP-0005');

    await waitFor(() => expect(screen.getByText('EQP-0005')).toBeInTheDocument());
    expect(screen.getByText('Autoclave AC-1')).toBeInTheDocument();
    // No documents:view/rooms:view/materials:view — those modules must not even be queried.
    expect(fetchDocuments).not.toHaveBeenCalled();
    expect(fetchRoomList).not.toHaveBeenCalled();
    expect(fetchMaterialLotList).not.toHaveBeenCalled();

    await user.click(screen.getByText('EQP-0005'));
    await waitFor(() => expect(screen.getByText('Equipment Detail Page')).toBeInTheDocument());
  });

  it('shows a no-matches message and closes on Escape', async () => {
    const user = userEvent.setup();
    fetchEquipmentList.mockResolvedValue({ data: [], meta: { page: 1, limit: 5, total: 0 } });

    renderSearch(['equipment:view']);

    await user.click(screen.getByRole('button', { name: /search/i }));
    const input = screen.getByRole('combobox', { name: /search by number/i });
    await user.type(input, 'nonexistent');

    await waitFor(() => expect(screen.getByText(/no matches for/i)).toBeInTheDocument());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
