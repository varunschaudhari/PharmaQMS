import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DocumentVersionData } from '@pharmaqms/shared';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeRequestLinkCard } from '../../documents/components/change-request-link-card';
import { ChangeInProgressBanner } from './change-in-progress-banner';

const { fetchOpenChangeRequestsFor } = vi.hoisted(() => ({ fetchOpenChangeRequestsFor: vi.fn() }));
vi.mock('../../../lib/quality-api', () => ({ fetchOpenChangeRequestsFor }));
const docs = vi.hoisted(() => ({ fetchLinkableChangeRequests: vi.fn(), linkVersionChangeRequest: vi.fn() }));
vi.mock('../../../lib/documents-api', () => docs);

function wrap(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const draftVersion = {
  id: 'ver-2',
  tenantId: 't1',
  documentId: 'doc-1',
  majorVersion: 2,
  minorVersion: 0,
  versionLabel: '2.0',
  state: 'draft',
  changeSummary: 'New filter',
  fileName: 'sop.pdf',
  fileContentType: 'application/pdf',
  fileSize: 10,
  effectiveDate: null,
  createdByUserId: 'u1',
  createdAt: '2026-12-01T00:00:00.000Z',
  changeRequestId: null,
  changeRequestNumber: null,
} as unknown as DocumentVersionData;

describe('CHG-6 CHG-8 change linkage on other records', () => {
  beforeEach(() => vi.clearAllMocks());

  it('CHG-8: equipment under an open change shows "change in progress" with the request', async () => {
    fetchOpenChangeRequestsFor.mockResolvedValue([{ id: 'cr-1', changeNumber: 'CC-2026-0001', title: 'Replace dryer housing', status: 'implementation' }]);
    wrap(<ChangeInProgressBanner entityType="Equipment" entityId="eq-1" />);
    expect(await screen.findByRole('status')).toHaveTextContent('Change in progress: CC-2026-0001 Replace dryer housing (implementation)');
    expect(screen.getByRole('link', { name: 'CC-2026-0001' })).toHaveAttribute('href', '/quality/change-control/cr-1');
    expect(fetchOpenChangeRequestsFor).toHaveBeenCalledWith('Equipment', 'eq-1');
  });

  it('CHG-8: no open change, no banner; the shop-floor variant does not link to the request', async () => {
    fetchOpenChangeRequestsFor.mockResolvedValueOnce([]);
    const { container } = wrap(<ChangeInProgressBanner entityType="Equipment" entityId="eq-2" />);
    await waitFor(() => expect(fetchOpenChangeRequestsFor).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();

    fetchOpenChangeRequestsFor.mockResolvedValueOnce([{ id: 'cr-1', changeNumber: 'CC-2026-0001', title: 'X', status: 'approved' }]);
    wrap(<ChangeInProgressBanner entityType="Equipment" entityId="eq-3" linkToRequests={false} />);
    expect(await screen.findByText('CC-2026-0001')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'CC-2026-0001' })).not.toBeInTheDocument();
  });

  it('CHG-6: a draft document version is linked to an approved change request', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    docs.fetchLinkableChangeRequests.mockResolvedValue([{ changeRequestId: 'cr-1', changeNumber: 'CC-2026-0001', title: 'Replace dryer housing', status: 'approved' }]);
    docs.linkVersionChangeRequest.mockResolvedValue({ ...draftVersion, changeRequestId: 'cr-1', changeRequestNumber: 'CC-2026-0001' });
    wrap(<ChangeRequestLinkCard documentId="doc-1" version={{ ...draftVersion }} onChanged={onChanged} />);

    await screen.findByRole('option', { name: 'CC-2026-0001 — Replace dryer housing' });
    await user.selectOptions(screen.getByLabelText('Approved change request'), 'cr-1');
    await user.click(screen.getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(docs.linkVersionChangeRequest).toHaveBeenCalledWith('doc-1', 'ver-2', 'cr-1'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('CHG-6: a linked version shows its change request and can be unlinked', async () => {
    const user = userEvent.setup();
    docs.fetchLinkableChangeRequests.mockResolvedValue([]);
    docs.linkVersionChangeRequest.mockResolvedValue({ ...draftVersion });
    wrap(<ChangeRequestLinkCard documentId="doc-1" version={{ ...draftVersion, changeRequestId: 'cr-1', changeRequestNumber: 'CC-2026-0001' }} onChanged={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'CC-2026-0001' })).toHaveAttribute('href', '/quality/change-control/cr-1');
    await user.click(screen.getByRole('button', { name: 'Remove link' }));
    await waitFor(() => expect(docs.linkVersionChangeRequest).toHaveBeenCalledWith('doc-1', 'ver-2', null));
  });
});
