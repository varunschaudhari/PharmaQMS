import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('PLT-0 scaffold smoke test', () => {
  it('renders the PharmaEQMS shell', () => {
    render(<App />);
    // Signed out, so this is the login page: the brand appears in the brand panel and again above
    // the form (each shown at a different screen width).
    expect(screen.getAllByText('PharmaEQMS').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});
