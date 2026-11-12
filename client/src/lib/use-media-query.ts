import { useEffect, useState } from 'react';

// Client-side viewport check (SSR isn't a concern here — this is a Vite SPA, always rendered in
// a real browser). Used to switch the desktop shell's sidebar between full and icon-only at the
// tablet breakpoint, since Tailwind's own responsive classes can't change *behavior* (e.g. what a
// click does), only appearance.
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mediaQueryList = window.matchMedia(query);
    function handleChange(): void {
      setMatches(mediaQueryList.matches);
    }
    handleChange();
    mediaQueryList.addEventListener('change', handleChange);
    return () => mediaQueryList.removeEventListener('change', handleChange);
  }, [query]);

  return matches;
}
