import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import type { TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { useTripMutation } from '../../lib/queries';

/**
 * A public, read-only link to the trip's presentation, for people without an account. Like the
 * calendar subscription, the server only keeps a hash: the link is shown once, a new one replaces it.
 */
export function ShareDialog({ trip, open, onClose }: { trip: TripDetail; open: boolean; onClose: () => void }) {
  const mutate = useTripMutation(trip.id);
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState(trip.publicShare?.notes ?? false);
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
    if (trip.publicShare && !window.confirm('Neuen Link erstellen? Der bisherige Link funktioniert dann nicht mehr.')) return;
    setBusy(true);
    const result = await mutate(() => api.createShareLink(trip.id, notes));
    setBusy(false);
    if (result) setUrl(new URL(result.path, window.location.origin).href);
  };
  const revoke = async () => {
    if (!window.confirm('Freigabe beenden? Der Link funktioniert dann nicht mehr.')) return;
    setBusy(true);
    const result = await mutate(() => api.deleteShareLink(trip.id));
    setBusy(false);
    if (result) {
      setUrl(null);
      toast.success('Freigabe beendet – der Link funktioniert nicht mehr.');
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
      title="Präsentation teilen"
      footer={
        <>
          {trip.publicShare && (
            <Button variant="ghost" className="mr-auto text-red-600" onClick={() => void revoke()} disabled={busy}>
              Freigabe beenden
            </Button>
          )}
          {url ? (
            <Button onClick={close}>Fertig</Button>
          ) : (
            <Button onClick={() => void create()} loading={busy}>
              {trip.publicShare ? 'Neuen Link erstellen' : 'Link erstellen'}
            </Button>
          )}
        </>
      }
    >
      {/* Stays mounted, so screen readers hear when the link appears. */}
      <p role="status" className="sr-only">
        {url ? 'Link zur Präsentation erstellt.' : ''}
      </p>
      {url ? (
        <div className="space-y-3 text-sm">
          <p>Diesen Link weitergeben. Er wird nur jetzt angezeigt – wer ihn kennt, kann die Präsentation ansehen.</p>
          <div className="flex gap-2">
            <input
              readOnly
              value={url}
              aria-label="Link zur Präsentation"
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs"
            />
            <Button ref={copyButton} variant="secondary" onClick={() => void copy()}>
              <Copy className="h-4 w-4" aria-hidden />
              Kopieren
            </Button>
          </div>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline"
          >
            So sehen es andere <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            Mit einem Link können andere die Präsentation von „{trip.title}“ ansehen – ohne Konto und ohne etwas ändern zu können.
            Sie zeigt immer den aktuellen Stand der Reise.
          </p>
          <p>
            Zu sehen sind die Tage mit ihren Orten und Uhrzeiten, die Infos und Fotos von Google und deine zugeordneten
            Immich-Fotos. Nicht enthalten sind Reservierungen, Buchungsnummern, Ausgaben, Anhänge, Checklisten, Notizen zur Reise
            und Notiz-Einträge.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={notes}
              onChange={(e) => setNotes(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-brand-500"
            />
            <span>
              Notizen zu den Orten mitzeigen
              <span className="block text-ink-muted">
                Gilt für den nächsten Link; ein bestehender bleibt, wie er erstellt wurde.
              </span>
            </span>
          </label>
          {trip.publicShare ? (
            <p className="text-ink-muted">
              Ein Link ist aktiv{trip.publicShare.notes ? ' (mit Notizen zu den Orten)' : ''}. Er wird aus Sicherheitsgründen
              nicht erneut angezeigt; ein neuer Link ersetzt ihn.
            </p>
          ) : (
            <p className="text-ink-muted">
              Der Link ist geheim: Wer ihn kennt, kann die Präsentation ansehen. Du kannst ihn jederzeit beenden.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
