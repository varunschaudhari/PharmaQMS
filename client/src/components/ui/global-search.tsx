import { DoorOpen, FileText, Package, Search, Wrench, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../features/auth/context/auth-context';
import { fetchDocuments } from '../../lib/documents-api';
import { fetchEquipmentList } from '../../lib/equipment-api';
import { fetchMaterialLotList } from '../../lib/material-lot-api';
import { fetchRoomList } from '../../lib/room-api';

interface SearchResult {
  id: string;
  code: string;
  label: string;
  to: string;
  group: string;
  icon: LucideIcon;
}

const RESULTS_PER_MODULE = 5;
const DEBOUNCE_MS = 250;

// Jump to any record by number/title/name — Documents, Equipment, Rooms, and Material Lots each
// already have a `search` param on their list endpoint (used by their own list-page filter bars),
// so this reuses those exactly rather than adding a new backend search endpoint. Gated per module
// on the same *:view permission each module's own list page already requires, so this never
// fetches (or reveals results from) a module the user can't otherwise see.
async function search(query: string, permissions: string[]): Promise<SearchResult[]> {
  const tasks: Promise<SearchResult[]>[] = [];

  if (permissions.includes('documents:view')) {
    tasks.push(
      fetchDocuments({ search: query, limit: RESULTS_PER_MODULE }).then((res) =>
        res.data.map((d) => ({ id: d.id, code: d.docNumber, label: d.title, to: `/documents/${d.id}`, group: 'Documents', icon: FileText })),
      ),
    );
  }
  if (permissions.includes('equipment:view')) {
    tasks.push(
      fetchEquipmentList({ search: query, limit: RESULTS_PER_MODULE }).then((res) =>
        res.data.map((e) => ({ id: e.id, code: e.equipmentCode, label: e.name, to: `/equipment/${e.id}`, group: 'Equipment', icon: Wrench })),
      ),
    );
  }
  if (permissions.includes('rooms:view')) {
    tasks.push(
      fetchRoomList({ search: query, limit: RESULTS_PER_MODULE }).then((res) =>
        res.data.map((r) => ({ id: r.id, code: r.roomCode, label: r.name, to: `/rooms/${r.id}`, group: 'Rooms', icon: DoorOpen })),
      ),
    );
  }
  if (permissions.includes('materials:view')) {
    tasks.push(
      fetchMaterialLotList({ search: query, limit: RESULTS_PER_MODULE }).then((res) =>
        res.data.map((l) => ({ id: l.id, code: l.lotCode, label: l.materialName, to: `/materials/${l.id}`, group: 'Materials', icon: Package })),
      ),
    );
  }

  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value : []));
}

function GlobalSearchPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const permissions = user?.permissions ?? [];
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setIsSearching(true);
    const timeoutId = setTimeout(() => {
      void search(query.trim(), permissions).then((found) => {
        setResults(found);
        setHighlightedIndex(0);
        setIsSearching(false);
      });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timeoutId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- permissions is stable per session
  }, [query]);

  function goTo(result: SearchResult): void {
    navigate(result.to);
    onClose();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && results[highlightedIndex]) {
      event.preventDefault();
      goTo(results[highlightedIndex]);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global search"
      // theme-page: the trigger sits in the navy sidebar, but the palette opens over the page.
      className="theme-page fixed inset-0 z-50 flex items-start justify-center bg-navy-950/50 pt-24 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-neutral-200 bg-surface text-neutral-900 shadow-overlay">
        <div className="flex items-center gap-2 border-b border-neutral-200 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-label="Search by number, title, or name"
            placeholder="Search by number, title, or name…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full border-none text-sm text-neutral-900 outline-none placeholder:text-neutral-400 focus-visible:ring-0 focus-visible:ring-offset-0"
          />
        </div>

        {query.trim() && (
          <ul className="max-h-96 overflow-y-auto py-1">
            {isSearching ? (
              <li className="px-4 py-6 text-center text-sm text-neutral-500">Searching…</li>
            ) : results.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-neutral-500">No matches for “{query}”.</li>
            ) : (
              results.map((result, index) => {
                const Icon = result.icon;
                return (
                  <li key={`${result.group}-${result.id}`}>
                    <button
                      type="button"
                      onClick={() => goTo(result)}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm ${
                        index === highlightedIndex ? 'bg-brand-50 text-brand-700' : 'text-neutral-700'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                      <span className="font-medium">{result.code}</span>
                      <span className="truncate text-neutral-500">{result.label}</span>
                      <span className="ml-auto shrink-0 text-xs uppercase tracking-wide text-neutral-400">{result.group}</span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

export interface GlobalSearchProps {
  // Icon-only trigger for the collapsed tablet-width sidebar — the palette it opens is unchanged
  // (it's a centered overlay, not sidebar-width-constrained either way).
  compact?: boolean;
}

// Mounted once in the desktop shell. Ctrl/Cmd+K opens it from anywhere; the visible sidebar
// button is the discoverable entry point for anyone who doesn't know the shortcut yet.
export function GlobalSearch({ compact = false }: GlobalSearchProps) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsOpen(true);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        title="Search"
        className={
          compact
            ? 'flex w-full items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 py-2 text-neutral-500 transition-colors hover:border-neutral-300 hover:text-neutral-700'
            : 'flex w-full items-center gap-2.5 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-[13px] text-neutral-500 transition-colors hover:border-neutral-300 hover:text-neutral-700'
        }
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact && (
          <>
            Search
            <kbd className="ml-auto rounded border border-neutral-300 px-1.5 py-px font-sans text-[10px] text-neutral-400">Ctrl K</kbd>
          </>
        )}
      </button>
      {isOpen && <GlobalSearchPalette onClose={() => setIsOpen(false)} />}
    </>
  );
}
