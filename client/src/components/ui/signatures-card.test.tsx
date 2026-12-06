import { SignatureMeaning } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SignaturesCard } from './signatures-card';

const { fetchSignatures } = vi.hoisted(() => ({ fetchSignatures: vi.fn() }));
vi.mock('../../lib/esign-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/esign-api')>()),
  fetchSignatures,
}));

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SignaturesCard entityType="Equipment" entityId="eq-1" />
    </QueryClientProvider>,
  );
}

describe('PLT-3 SignaturesCard', () => {
  it('PLT-3: shows the signature manifest (signer, meaning) of the record it is given', async () => {
    fetchSignatures.mockResolvedValue([
      {
        id: 'sig-1', tenantId: 't1', userId: 'u1', userFullName: 'Priya QA', meaning: SignatureMeaning.VERIFIED_BY,
        entityType: 'Equipment', entityId: 'eq-1', snapshotHash: 'h', reason: null, signedAt: '2026-07-11T05:30:00.000Z',
      },
    ]);

    renderCard();

    expect(await screen.findByText('Priya QA')).toBeInTheDocument();
    expect(screen.getByText('Verified by')).toBeInTheDocument();
    expect(fetchSignatures).toHaveBeenCalledWith('Equipment', 'eq-1');
  });

  it('PLT-3: says so when the record has no signatures, and when they cannot be loaded', async () => {
    fetchSignatures.mockResolvedValueOnce([]);
    const { unmount } = renderCard();
    expect(await screen.findByText('No signatures yet.')).toBeInTheDocument();
    unmount();

    fetchSignatures.mockRejectedValueOnce(new Error('network'));
    renderCard();
    expect(await screen.findByText('Could not load signatures.')).toBeInTheDocument();
  });
});
