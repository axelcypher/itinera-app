import { useState } from 'react';
import { ArrowLeft, Bookmark, ExternalLink, Search, Star, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { SavedPlace } from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { PlaceSearch } from '../components/PlaceSearch';
import { UserMenu } from '../components/UserMenu';
import { IconButton } from '../components/ui/Button';
import { InlineText } from '../components/ui/InlineText';
import { PlacePhoto } from '../components/ui/PlacePhoto';
import { useToast } from '../components/ui/Toast';
import { errorMessage } from '../lib/api';
import { formatCount, formatRating } from '../lib/format';
import { groupByCountry, useSavedPlaceActions, useSavedPlaces } from '../features/saved/savedPlaces';

/** Above this many places the list gets a filter field. */
const FILTER_FROM = 6;

const matches = (entry: SavedPlace, query: string) =>
  [entry.place.name, entry.place.address, entry.place.category, entry.notes].some((text) =>
    text?.toLocaleLowerCase('de').includes(query),
  );

function SavedPlaceCard({ entry, actions }: { entry: SavedPlace; actions: ReturnType<typeof useSavedPlaceActions> }) {
  const { place } = entry;
  return (
    <li className="flex gap-3 rounded-2xl bg-white p-3 shadow-card">
      <PlacePhoto photoName={place.photoName} alt={place.name} width={200} className="h-24 w-24 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-bold">{place.name}</h3>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
              {place.category && <span>{place.category}</span>}
              {place.rating !== null && (
                <span className="inline-flex items-center gap-0.5">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                  {formatRating(place.rating)}
                  {place.ratingCount !== null && <span className="text-ink-soft">({formatCount(place.ratingCount)})</span>}
                </span>
              )}
            </p>
          </div>
          {place.googleMapsUri && (
            <a
              href={place.googleMapsUri}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`${place.name} in Google Maps öffnen`}
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-gray-100 hover:text-ink"
            >
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
          )}
          <IconButton
            label={`${place.name} von der Merkliste nehmen`}
            onClick={() => void actions.remove(entry)}
            className="h-8 w-8"
          >
            <Trash2 className="h-4 w-4" />
          </IconButton>
        </div>
        {place.address && <p className="mt-0.5 truncate text-xs text-ink-soft">{place.address}</p>}
        <InlineText
          multiline
          value={entry.notes}
          placeholder="Notiz: warum, wann, mit wem …"
          ariaLabel={`Notiz zu ${place.name}`}
          maxLength={10_000}
          onSave={(notes) => void actions.updateNotes(entry, notes)}
          className="mt-1.5 text-sm"
        />
      </div>
    </li>
  );
}

/** The Merkliste: places to visit one day, apart from any trip. Trips near them offer them for planning. */
export function SavedPlacesPage() {
  const saved = useSavedPlaces();
  const actions = useSavedPlaceActions();
  const toast = useToast();
  const [filter, setFilter] = useState('');

  const add = async (placeId: string, sessionToken: string, name: string) => {
    const known = saved.data?.some((s) => s.place.placeId === placeId);
    const result = await actions.save(placeId, { sessionToken });
    if (result)
      toast.success(known ? `„${result.place.name}“ ist schon auf der Merkliste` : `„${result.place.name || name}“ gemerkt`);
  };

  const list = saved.data ?? [];
  // The field shows from FILTER_FROM places on; below that (e.g. after removing one) no filter applies.
  const query = list.length >= FILTER_FROM ? filter.trim().toLocaleLowerCase('de') : '';
  const shown = query ? list.filter((entry) => matches(entry, query)) : list;

  return (
    <div className="min-h-full bg-canvas">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/"
              aria-label="Zurück zu meinen Reisen"
              className="rounded-full p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <Logo />
          </div>
          <UserMenu />
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8">
        <h1 className="flex items-center gap-2 text-3xl font-extrabold">
          <Bookmark className="h-7 w-7 text-brand-500" aria-hidden /> Merkliste
        </h1>
        <p className="mt-2 max-w-2xl text-ink-muted">
          Orte, die du irgendwann besuchen möchtest – ohne Reise. Planst du eine Reise in der Nähe, schlägt sie dir diese Orte
          vor.
        </p>
        <PlaceSearch
          className="mt-6"
          ariaLabel="Ort zur Merkliste hinzufügen"
          placeholder="Ort suchen und merken …"
          onSelect={({ suggestion, sessionToken }) => void add(suggestion.placeId, sessionToken, suggestion.primaryText)}
        />

        {saved.isPending ? (
          <FullPageSpinner />
        ) : saved.isError ? (
          <p role="alert" className="mt-6 text-red-600">
            {errorMessage(saved.error)}
          </p>
        ) : list.length === 0 ? (
          <div className="mt-10 rounded-2xl bg-white p-8 text-center shadow-card">
            <p className="font-semibold">Noch nichts gemerkt.</p>
            <p className="mt-1 text-sm text-ink-muted">
              Suche oben nach einem Ort – oder setze Orte aus einer Reise über ihr Menü „…“ auf die Merkliste.
            </p>
          </div>
        ) : (
          <>
            {list.length >= FILTER_FROM && (
              <label className="relative mt-6 block">
                <span className="sr-only">Merkliste durchsuchen</span>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-soft"
                  aria-hidden
                />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Merkliste durchsuchen (Name, Ort, Notiz)"
                  className="input pl-9"
                />
              </label>
            )}
            <p className="mt-6 text-sm text-ink-muted" role="status">
              {query
                ? `${shown.length} von ${list.length} Orten`
                : list.length === 1
                  ? '1 Ort gemerkt'
                  : `${list.length} Orte gemerkt`}
            </p>
            {query && shown.length === 0 && (
              <p className="mt-4 rounded-2xl bg-white p-6 text-center text-sm text-ink-muted shadow-card">
                Nichts gefunden für „{filter.trim()}“.
              </p>
            )}
            {groupByCountry(shown).map(({ country, places }) => (
              <section key={country ?? '-'} className="mt-6" aria-label={country ?? 'Ohne Land'}>
                <h2 className="mb-3 text-lg font-extrabold">
                  {country ?? 'Ohne Land'} <span className="font-normal text-ink-muted">({places.length})</span>
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {places.map((entry) => (
                    <SavedPlaceCard key={entry.id} entry={entry} actions={actions} />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  );
}
