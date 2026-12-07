import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DocumentNewVersionPage } from './document-new-version-page';

const { fetchDocument, createDocumentVersion } = vi.hoisted(() => ({
  fetchDocument: vi.fn(),
  createDocumentVersion: vi.fn(),
}));

vi.mock('../../../lib/documents-api', () => ({ fetchDocument, createDocumentVersion }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/documents/doc-1/new-version']}>
        <Routes>
          <Route path="/documents/:id/new-version" element={<DocumentNewVersionPage />} />
          <Route path="/documents/:id" element={<p>Document page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/change summary/i), 'Adds degowning.');
  await user.upload(screen.getByLabelText('File (PDF or DOCX)'), new File(['%PDF-1.7'], 'sop-v2.pdf', { type: 'application/pdf' }));
  await user.click(screen.getByRole('button', { name: /create draft version/i }));
}

describe('DOC-2 DocumentNewVersionPage', () => {
  it('DOC-1 / DOC-2: a new version carries the current title unless the author changes it — only a changed title is sent', async () => {
    fetchDocument.mockResolvedValue({ id: 'doc-1', docNumber: 'SOP-QA-001', title: 'Gowning procedure' });
    createDocumentVersion.mockResolvedValue({ id: 'ver-2' });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByDisplayValue('Gowning procedure')).toBeInTheDocument();
    await fillAndSubmit(user);
    await waitFor(() => expect(createDocumentVersion).toHaveBeenCalledWith('doc-1', expect.objectContaining({ changeSummary: 'Adds degowning.', title: undefined })));
  });

  it('DOC-1 / DOC-2: a new title travels with the version, which brings it into force when Effective', async () => {
    fetchDocument.mockResolvedValue({ id: 'doc-1', docNumber: 'SOP-QA-001', title: 'Gowning procedure' });
    createDocumentVersion.mockClear();
    createDocumentVersion.mockResolvedValue({ id: 'ver-2' });
    const user = userEvent.setup();
    renderPage();

    // Wait for the document's current title before editing it.
    const title = await screen.findByDisplayValue('Gowning procedure');
    await user.clear(title);
    await user.type(title, 'Gowning and degowning');
    expect(screen.getByText('The document takes this title when this version becomes Effective.')).toBeInTheDocument();
    await fillAndSubmit(user);
    await waitFor(() => expect(createDocumentVersion).toHaveBeenCalledWith('doc-1', expect.objectContaining({ title: 'Gowning and degowning' })));
  });
});
