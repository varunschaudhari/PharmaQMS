import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// RTL's own auto-cleanup only registers when it detects a GLOBAL afterEach; our vitest config
// uses `globals: false`, so it never fires without this explicit registration.
afterEach(() => {
  cleanup();
});

// jsdom doesn't implement matchMedia at all — needed by useMediaQuery (the desktop shell's
// tablet-breakpoint sidebar collapse). Defaults every query to non-matching (i.e. "desktop-size"
// viewport) unless a test explicitly overrides it.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}
