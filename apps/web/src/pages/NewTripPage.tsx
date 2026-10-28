import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { addDays, MAX_TRIP_DAYS, tripLength } from '@itinera/shared';
import { Logo } from '../components/Logo';
import { PlaceSearch, type PlaceSelection } from '../components/PlaceSearch';
import { Button } from '../components/ui/Button';
import { api, errorMessage } from '../lib/api';
import { keys, useConfig } from '../lib/queries';

const isoToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export function NewTripPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const config = useConfig();
  const [destination, setDestination] = useState<PlaceSelection | null>(null);
  const [startDate, setStartDate] = useState(() => addDays(isoToday(), 14));
  const [endDate, setEndDate] = useState(() => addDays(isoToday(), 17));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const length = startDate && endDate ? tripLength(startDate, endDate) : 0;
  const datesValid = length >= 1 && length <= MAX_TRIP_DAYS;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!destination) return setError('Bitte ein Reiseziel wählen');
    if (!datesValid) return setError(`Der Zeitraum muss zwischen 1 und ${MAX_TRIP_DAYS} Tagen liegen`);
    setBusy(true);
    setError(null);
    try {
      const { trip } = await api.createTrip({
        destinationPlaceId: destination.suggestion.placeId,
        sessionToken: destination.sessionToken,
        startDate,
        endDate,
      });
      queryClient.setQueryData(keys.trip(trip.id), trip);
      void queryClient.invalidateQueries({ queryKey: keys.trips });
      navigate(`/trips/${trip.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-full bg-canvas">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-4">
          <Logo />
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-12">
        <Link to="/" className="mb-6 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Meine Reisen
        </Link>
        <h1 className="mb-8 text-center text-4xl font-extrabold">Neue Reise planen</h1>
        {config.data?.placesProvider === 'disabled' && (
          <p className="mb-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Google Maps ist nicht konfiguriert. Setze <code>GOOGLE_MAPS_API_KEY</code> (oder <code>PLACES_PROVIDER=mock</code> für
            Testdaten), damit die Ortssuche funktioniert.
          </p>
        )}
        <form onSubmit={submit} className="space-y-6 rounded-2xl bg-white p-6 shadow-card">
          <div>
            <label className="label">Wohin?</label>
            {destination ? (
              <div className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2">
                <MapPin className="h-4 w-4 text-brand-500" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{destination.suggestion.primaryText}</div>
                  <div className="truncate text-xs text-ink-muted">{destination.suggestion.secondaryText}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setDestination(null)}
                  aria-label="Ziel entfernen"
                  className="text-ink-soft hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <PlaceSearch
                scope="regions"
                placeholder="z. B. Lissabon, Japan, Toskana"
                onSelect={setDestination}
                autoFocus
                inputClassName="h-12 text-base"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="start">
                Von
              </label>
              <input
                id="start"
                type="date"
                className="input"
                value={startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  // Keep the trip length when the start moves past the end.
                  if (next && endDate && next > endDate) setEndDate(addDays(next, Math.max(0, length - 1)));
                  setStartDate(next);
                }}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="end">
                Bis
              </label>
              <input
                id="end"
                type="date"
                className="input"
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>
          </div>
          {datesValid && <p className="-mt-3 text-sm text-ink-muted">{length === 1 ? '1 Tag' : `${length} Tage`}</p>}
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" loading={busy} className="w-full" disabled={!destination}>
            Planung starten
          </Button>
        </form>
      </main>
    </div>
  );
}
