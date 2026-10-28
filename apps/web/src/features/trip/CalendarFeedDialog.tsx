import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import type { TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { useTripMutation } from '../../lib/queries';

/**
 * Calendar subscription: a secret link calendar apps poll, so changes to the plan show up there by
 * themselves. The server only keeps a hash of it, so the link can be shown just once, right after
 * it was made; a new one replaces the old.
 */
export function CalendarFeedDialog({ trip, open, onClose }: { trip: TripDetail; open: boolean; onClose: () => void }) {
  const mutate = useTripMutation(trip.id);
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copyButton = useRef<HTMLButtonElement>(null);

  // The button that made the link is gone now: move focus to what comes next.
  useEffect(() => {
    if (url) copyButton.current?.focus();
  }, [url]);

  const close = () => {
    setUrl(null);
    onClose();
  };
  const create = async () => {
    if (
      trip.calendarFeedActive &&
      !window.confirm('Neuen Link erstellen? Kalender mit dem alten Link bekommen dann keine Änderungen mehr.')
    ) {
      return;
    }
    setBusy(true);
    const result = await mutate(() => api.createCalendarFeed(trip.id));
    setBusy(false);
    if (result) setUrl(new URL(result.path, window.location.origin).href);
  };
  const revoke = async () => {
    if (!window.confirm('Kalender-Abo beenden? Der Link funktioniert dann nicht mehr.')) return;
    setBusy(true);
    const result = await mutate(() => api.deleteCalendarFeed(trip.id));
    setBusy(false);
    if (result) {
      setUrl(null);
      toast.success('Kalender-Abo beendet – der alte Link funktioniert nicht mehr.');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url!);
      toast.success('Link kopiert');
    } catch {
      toast.error('Kopieren nicht möglich – bitte den Link markieren und kopieren.');
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Kalender abonnieren"
      footer={
        <>
          {trip.calendarFeedActive && (
            <Button variant="ghost" className="mr-auto text-red-600" onClick={() => void revoke()} disabled={busy}>
              Abo beenden
            </Button>
          )}
          {url ? (
            <Button onClick={close}>Fertig</Button>
          ) : (
            <Button onClick={() => void create()} loading={busy}>
              {trip.calendarFeedActive ? 'Neuen Link erstellen' : 'Link erstellen'}
            </Button>
          )}
        </>
      }
    >
      {/* Stays mounted, so screen readers hear when the link appears. */}
      <p role="status" className="sr-only">
        {url ? 'Abo-Link erstellt.' : ''}
      </p>
      {url ? (
        <div className="space-y-3 text-sm">
          <p>
            Diesen Link in der Kalender-App als Abo hinzufügen. Er wird nur jetzt angezeigt – wer ihn kennt, kann den Plan lesen.
          </p>
          <div className="flex gap-2">
            <input
              readOnly
              value={url}
              aria-label="Abo-Link"
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs"
            />
            <Button ref={copyButton} variant="secondary" onClick={() => void copy()}>
              <Copy className="h-4 w-4" aria-hidden />
              Kopieren
            </Button>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-ink-muted">
            <li>
              <a className="font-semibold text-brand-600 hover:underline" href={url.replace(/^https?:/, 'webcal:')}>
                In Apple Kalender oder Outlook öffnen
              </a>
            </li>
            <li>Google Kalender: „Weitere Kalender“ → „Per URL“ → Link einfügen.</li>
          </ul>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            Mit einem Abo zeigt deine Kalender-App „{trip.title}“ an und übernimmt Änderungen am Plan von selbst (je nach App nach
            einigen Minuten bis Stunden).
          </p>
          <p>
            Das Abo enthält Tage, Orte, Uhrzeiten, Buchungen und deine Notizen zu Reise und Orten – aber keine Buchungsnummern und
            keine Notizen zu Buchungen. Der Kalenderanbieter (z. B. Google) speichert diese Daten.
          </p>
          {trip.calendarFeedActive ? (
            <p className="text-ink-muted">
              Ein Abo-Link ist aktiv. Er wird aus Sicherheitsgründen nicht erneut angezeigt; ein neuer Link ersetzt ihn.
            </p>
          ) : (
            <p className="text-ink-muted">
              Der Link ist geheim: Wer ihn kennt, kann den Plan lesen. Du kannst ihn jederzeit beenden.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
