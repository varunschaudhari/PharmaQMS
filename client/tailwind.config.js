/** @type {import('tailwindcss').Config} */
const defaultTheme = require('tailwindcss/defaultTheme');

// Every shade below resolves through a CSS custom property (defined for both `:root` and `.dark`
// in client/src/index.css) instead of a literal hex, via Tailwind's documented
// `rgb(var(--x) / <alpha-value>)` pattern — this is what makes `bg-neutral-50`, `text-brand-700`,
// etc. automatically theme-aware with zero changes to the ~50 files that already use these
// semantic tokens. See index.css's own comment for how each dark-mode value was chosen (not a
// blind ramp inversion — see there for why).
function themedColor(name, shades) {
  return Object.fromEntries(shades.map((shade) => [shade, `rgb(var(--color-${name}-${shade}) / <alpha-value>)`]));
}

module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Self-hosted via @fontsource/inter (see client/src/main.tsx) — no external network call
      // at runtime, since this is a validated/GxP deployment context.
      fontFamily: {
        sans: ['Inter', ...defaultTheme.fontFamily.sans],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.06)',
        raised: '0 4px 12px -2px rgb(15 23 42 / 0.08), 0 2px 4px -2px rgb(15 23 42 / 0.06)',
        overlay: '0 20px 40px -12px rgb(11 31 58 / 0.35)',
      },
      colors: {
        // New accent for primary actions/active nav/focus rings — distinct from the semantic
        // tones below (never applied in the same context: brand is a solid surface, info stays a
        // pale status pill).
        brand: themedColor('brand', [50, 100, 500, 600, 700, 800, 900]),
        // PharmaEQMS navy: the desktop sidebar (re-pointed per theme in index.css) and fixed
        // brand surfaces (login panel, mobile banner) that stay navy in both themes.
        sidebar: 'rgb(var(--color-sidebar) / <alpha-value>)',
        // Brand ink: the logo ring and wordmark, and headline text on brand surfaces.
        ink: 'rgb(var(--color-ink) / <alpha-value>)',
        navy: { 700: '#1C3F6E', 800: '#16345C', 900: '#0B1F3A', 950: '#071428' },
        neutral: themedColor('neutral', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        danger: themedColor('danger', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]),
        success: themedColor('success', [50, 100, 300, 500, 600, 700, 800]),
        warning: themedColor('warning', [100, 300, 500, 600, 700]),
        info: themedColor('info', [100, 300, 500, 700]),
        // The one gap a pure token alias didn't cover: literal `bg-white`/`text-white` meant two
        // different things — a page/card *surface* (must flip dark) vs. white text sitting on a
        // colored button/badge (must stay white in both themes). `surface` is the former, renamed
        // from `bg-white` file-by-file (not a blind find/replace — see CLAUDE.md-adjacent premium
        // polish plan) everywhere it meant "surface"; genuine white-text-on-color usages were left
        // as the `white` you already get for free from Tailwind's default palette.
        surface: 'rgb(var(--color-surface) / <alpha-value>)',
      },
    },
  },
  plugins: [],
};
