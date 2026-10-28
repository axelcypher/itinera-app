import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, MapPin, Search } from 'lucide-react';
import clsx from 'clsx';
import type { AutocompleteSuggestion, LatLng } from '@itinera/shared';
import { api, errorMessage } from '../lib/api';
import { randomId } from '../lib/browser';
import { useDismiss } from '../lib/useDismiss';

export interface PlaceSelection {
  suggestion: AutocompleteSuggestion;
  /** Google bills autocomplete keystrokes plus the following details lookup as one session. */
  sessionToken: string;
}

interface PlaceSearchProps {
  onSelect: (selection: PlaceSelection) => void;
  placeholder?: string;
  bias?: LatLng;
  scope?: 'all' | 'regions';
  autoFocus?: boolean;
  className?: string;
  inputClassName?: string;
  /** Keep the chosen name in the field (forms) instead of clearing it (quick add). */
  keepSelection?: boolean;
  disabled?: boolean;
  /** Accessible name; several search fields on one page need distinct ones. */
  ariaLabel?: string;
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function PlaceSearch({
  onSelect,
  placeholder = 'Ort hinzufügen',
  bias,
  scope = 'all',
  autoFocus,
  className,
  inputClassName,
  keepSelection,
  disabled,
  ariaLabel,
}: PlaceSearchProps) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [sessionToken, setSessionToken] = useState(randomId);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const query = useDebounced(text.trim(), 250);

  const suggestions = useQuery({
    queryKey: ['autocomplete', query, scope, bias?.lat, bias?.lng],
    queryFn: ({ signal }) => api.autocomplete({ q: query, session: sessionToken, scope, lat: bias?.lat, lng: bias?.lng }, signal),
    enabled: query.length >= 2,
    staleTime: 60_000,
    retry: false,
  });
  const results = query.length >= 2 ? (suggestions.data ?? []) : [];

  const [lastQuery, setLastQuery] = useState(query);
  if (lastQuery !== query) {
    // A new search starts at the top of the list.
    setLastQuery(query);
    setActive(0);
  }
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const choose = (suggestion: AutocompleteSuggestion) => {
    onSelect({ suggestion, sessionToken });
    setSessionToken(randomId());
    setText(keepSelection ? suggestion.primaryText : '');
    setOpen(false);
  };

  const showList = open && query.length >= 2;
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && showList) {
      // Only closes the suggestions; a surrounding dialog stays open.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (!open || results.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = results[active];
      if (pick) choose(pick);
    }
  };

  return (
    <div ref={rootRef} className={clsx('relative', className)}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-soft" />
        <input
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={ariaLabel ?? placeholder}
          aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
          value={text}
          // Busy fields stay read-only rather than disabled, so they keep focus for the next entry.
          readOnly={disabled}
          aria-busy={disabled}
          autoFocus={autoFocus}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className={clsx('input pl-9', inputClassName)}
        />
        {suggestions.isFetching && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-soft" />
        )}
      </div>
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-40 mt-1 w-full overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-pop"
        >
          {suggestions.isError && <li className="px-3 py-2 text-sm text-red-600">{errorMessage(suggestions.error)}</li>}
          {!suggestions.isError && !suggestions.isFetching && results.length === 0 && (
            <li className="px-3 py-2 text-sm text-ink-muted">Keine Treffer</li>
          )}
          {results.map((s, index) => (
            <li
              key={s.placeId}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
              onMouseEnter={() => setActive(index)}
              className={clsx('flex cursor-pointer items-start gap-3 px-3 py-2', index === active && 'bg-gray-50')}
            >
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-ink-soft" />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{s.primaryText}</div>
                {s.secondaryText && <div className="truncate text-xs text-ink-muted">{s.secondaryText}</div>}
              </div>
            </li>
          ))}
          {results.length > 0 && <li className="px-3 pb-1 pt-2 text-right text-[10px] text-ink-soft">powered by Google</li>}
        </ul>
      )}
    </div>
  );
}
