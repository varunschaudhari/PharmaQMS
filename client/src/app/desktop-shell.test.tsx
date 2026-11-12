import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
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

function renderShell() {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: [] }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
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

    expect(screen.getByText('PharmaQMS')).toBeInTheDocument();
    expect(screen.getByText('Documents')).toBeInTheDocument();
    expect(screen.getByText('Home')).toBeInTheDocument();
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
  });
});
