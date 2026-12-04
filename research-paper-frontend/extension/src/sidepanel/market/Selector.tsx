import { useEffect, useMemo, useRef, useState } from 'react';
import type { UniverseUnderlying } from '@ocl/shared';

const FAVOURITES_KEY = 'market-selector-favourites';
const RECENTS_KEY = 'market-selector-recents';

function readKeys(key: string): string[] {
  try {
    const value = localStorage.getItem(key);
    if (value === null) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function writeKeys(key: string, values: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // Local preferences are optional; selectors remain usable when storage is unavailable.
  }
}

export function underlyingKey(item: UniverseUnderlying): string {
  return `${item.exchange}:${item.symbol}`;
}

export function sortExpiriesNearestFirst(
  expiries: readonly UniverseUnderlying['expiries'][number][],
): UniverseUnderlying['expiries'] {
  return [...expiries].sort((left, right) => left.date.localeCompare(right.date));
}

export function UnderlyingExpirySelectors({
  underlyings,
  underlying,
  expiry,
  onUnderlyingChange,
  onExpiryChange,
}: {
  underlyings: readonly UniverseUnderlying[];
  underlying: string;
  expiry: string;
  onUnderlyingChange: (key: string) => void;
  onExpiryChange: (date: string) => void;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [favourites, setFavourites] = useState<string[]>(() => readKeys(FAVOURITES_KEY));
  const [recent, setRecent] = useState<string[]>(() => readKeys(RECENTS_KEY));
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = underlyings.find((item) => underlyingKey(item) === underlying) ?? null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const matches = underlyings.filter((item) => {
      const key = underlyingKey(item);
      return needle === '' || item.symbol.toLocaleLowerCase().includes(needle) || key.toLocaleLowerCase().includes(needle);
    });

    return [
      ...matches.filter((item) => favourites.includes(underlyingKey(item))),
      ...matches.filter(
        (item) => !favourites.includes(underlyingKey(item)) && recent.includes(underlyingKey(item)),
      ),
      ...matches.filter(
        (item) =>
          item.kind === 'INDEX' &&
          !favourites.includes(underlyingKey(item)) &&
          !recent.includes(underlyingKey(item)),
      ),
      ...matches.filter(
        (item) =>
          item.kind === 'STOCK' &&
          !favourites.includes(underlyingKey(item)) &&
          !recent.includes(underlyingKey(item)),
      ),
    ].filter((item, index, items) => items.findIndex((candidate) => underlyingKey(candidate) === underlyingKey(item)) === index);
  }, [favourites, query, recent, underlyings]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(Math.max(0, filtered.length - 1));
  }, [activeIndex, filtered.length]);

  const selectUnderlying = (key: string): void => {
    onUnderlyingChange(key);
    setRecent((current) => {
      const next = [key, ...current.filter((item) => item !== key)].slice(0, 8);
      writeKeys(RECENTS_KEY, next);
      return next;
    });
    setQuery('');
    setOpen(false);
  };

  const toggleFavourite = (): void => {
    if (underlying === '') return;
    setFavourites((current) => {
      const next = current.includes(underlying)
        ? current.filter((item) => item !== underlying)
        : [underlying, ...current];
      writeKeys(FAVOURITES_KEY, next);
      return next;
    });
  };

  const expiries = selected === null ? [] : sortExpiriesNearestFirst(selected.expiries);

  return (
    <div className="selector-row">
      <div className="underlying-picker">
        <label htmlFor="underlying-search">Underlying</label>
        <div className="underlying-control">
          <input
            ref={inputRef}
            id="underlying-search"
            className="input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls="underlying-options"
            aria-activedescendant={
              open && filtered[activeIndex] !== undefined
                ? `underlying-option-${activeIndex}`
                : undefined
            }
            value={open ? query : selected === null ? '' : `${selected.exchange}:${selected.symbol}`}
            placeholder="Search underlying"
            onFocus={() => {
              setOpen(true);
              setQuery('');
            }}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActiveIndex(0);
              setOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) => (filtered.length === 0 ? 0 : (current + 1) % filtered.length));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setOpen(true);
                setActiveIndex((current) =>
                  filtered.length === 0 ? 0 : (current - 1 + filtered.length) % filtered.length,
                );
              } else if (event.key === 'Enter') {
                event.preventDefault();
                const choice = filtered[activeIndex];
                if (choice !== undefined) selectUnderlying(underlyingKey(choice));
              } else if (event.key === 'Escape') {
                setOpen(false);
                setQuery('');
              }
            }}
          />
          <button
            type="button"
            className="icon-button"
            aria-pressed={favourites.includes(underlying)}
            aria-label={favourites.includes(underlying) ? 'Remove underlying from favourites' : 'Add underlying to favourites'}
            disabled={underlying === ''}
            onClick={toggleFavourite}
          >
            {favourites.includes(underlying) ? '★' : '☆'}
          </button>
        </div>
        {open ? (
          <div
            id="underlying-options"
            className="underlying-options"
            role="listbox"
            aria-label="Underlyings"
            onPointerDown={(event) => event.preventDefault()}
          >
            {filtered.length === 0 ? (
              <p className="muted" role="status">No matching underlyings.</p>
            ) : (
              filtered.map((item, index) => {
                const key = underlyingKey(item);
                const favourite = favourites.includes(key);
                const isRecent = recent.includes(key);
                return (
                  <button
                    key={key}
                    id={`underlying-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={key === underlying}
                    className={index === activeIndex ? 'underlying-option active' : 'underlying-option'}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectUnderlying(key)}
                  >
                    <span>{key}</span>
                    <span className="muted">
                      {item.kind === 'INDEX' ? 'Index' : 'Stock'}
                      {favourite ? ' · Favourite' : isRecent ? ' · Recent' : ''}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        ) : null}
      </div>

      <label>
        Expiry
        <select
          className="select"
          aria-label="Expiry"
          value={expiry}
          disabled={expiries.length === 0}
          onChange={(event) => onExpiryChange(event.currentTarget.value)}
        >
          {expiries.map((item) => (
            <option key={item.date} value={item.date}>
              {item.date} ({item.kind})
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
