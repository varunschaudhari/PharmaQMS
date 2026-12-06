import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const clientRoot = resolve(__dirname, '..', '..');

interface ManifestIcon {
  src: string;
  sizes: string;
  purpose?: string;
}

// SPEC.md §6: "PWA manifest for add-to-homescreen" — shop-floor phones open QR scans from a home
// screen icon, with no install step and no offline mode (SPEC §3 Non-Goals).
describe('PLT-7 PWA manifest (SPEC §6 add-to-homescreen)', () => {
  const manifest = JSON.parse(readFileSync(resolve(clientRoot, 'public', 'manifest.webmanifest'), 'utf8')) as {
    name: string;
    start_url: string;
    display: string;
    icons: ManifestIcon[];
  };

  it('PLT-7: index.html links the manifest', () => {
    const html = readFileSync(resolve(clientRoot, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  });

  it('PLT-7: the manifest has what home-screen installation needs (name, start URL, standalone, 192 + 512 icons, maskable)', () => {
    expect(manifest.name).toBe('PharmaEQMS');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    const sizes = manifest.icons.map((icon) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
  });

  it('PLT-7: every icon the manifest references exists in public/', () => {
    for (const icon of manifest.icons) {
      expect(existsSync(resolve(clientRoot, 'public', icon.src.replace(/^\//, '')))).toBe(true);
    }
  });
});
