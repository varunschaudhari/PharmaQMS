import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../features/auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../lib/jwt.test-helpers';
import { DesktopShell } from './desktop-shell';

function mockViewportWidth(matchesDesktop: boolean): void {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: matchesDesktop,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function renderShell(path = '/') {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: [] }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <DesktopShell>
            <div>Page content</div>
          </DesktopShell>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('DesktopShell tablet breakpoint', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the full labeled sidebar at desktop width', () => {
    mockViewportWidth(true);
    renderShell();

    expect(screen.getByText('PharmaEQMS')).toBeInTheDocument();
    expect(screen.getByText('Documents')).toBeInTheDocument();
    expect(screen.getByText('Home')).toBeInTheDocument();
  });

  it('groups the navigation into sections and opens only the section of the current page', () => {
    mockViewportWidth(true);
    renderShell();

    for (const section of ['Quality system', 'Operations', 'Administration']) {
      expect(screen.getByText(section)).toBeInTheDocument();
    }
    // The shell renders at "/" (MemoryRouter default), so no group is current: all start closed,
    // and a click opens one.
    expect(screen.getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('All documents')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }));
    expect(screen.getByRole('link', { name: 'All documents' })).toHaveAttribute('href', '/documents');
  });

  it('opens the group of the current page, including pages nested under it', () => {
    mockViewportWidth(true);
    renderShell('/equipment/6b156f884f1325fc4c628bb7');

    expect(screen.getByRole('button', { name: 'Equipment' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Calibration due' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('collapses to an icon-only rail below the tablet breakpoint', () => {
    mockViewportWidth(false);
    renderShell();

    // Group/item text labels are gone, but the group is still reachable via its icon link
    // (titled for accessibility) pointing at its first sub-item.
    expect(screen.queryByText('Documents')).not.toBeInTheDocument();
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
    expect(screen.getByTitle('Documents')).toHaveAttribute('href', '/documents');
    expect(screen.getByTitle('Home')).toHaveAttribute('href', '/');
    // The logo shrinks to the mark alone, still named for assistive technology.
    expect(screen.getByRole('img', { name: 'PharmaEQMS' })).toBeInTheDocument();
  });
});
