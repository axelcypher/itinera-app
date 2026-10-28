import { useState } from 'react';
import { CalendarPlus, Download, FileJson, Map as MapIcon, Printer, Rss, Share2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { TripDetail } from '@itinera/shared';
import { Menu } from '../../components/ui/Menu';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type ExportFormat } from '../../lib/api';
import { CalendarFeedDialog } from './CalendarFeedDialog';
import { ShareDialog } from './ShareDialog';

/** Hands a fetched file to the browser as a download. */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const HINTS: Record<ExportFormat, string> = {
  ics: 'Kalenderdatei geladen – in Google, Apple oder Outlook Kalender importieren.',
  kml: 'Karte geladen – in Google Earth öffnen oder in Google My Maps importieren (dort als eine Ebene).',
  json: 'Daten der Reise geladen (ohne Anhänge).',
};

/** The trip's export options: a printable plan (also as PDF), calendar, map and the raw data. */
export function ExportMenu({ trip }: { trip: TripDetail }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [feedOpen, setFeedOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const save = async (format: ExportFormat) => {
    try {
      const { blob, name } = await api.exportFile(trip.id, format);
      saveFile(blob, name ?? `reise.${format}`);
      toast.success(HINTS[format]);
    } catch (error) {
      toast.error(`Export fehlgeschlagen: ${errorMessage(error)}`);
    }
  };
  const get = (format: ExportFormat) => () => void save(format);
  return (
    <>
      <Menu
        header="Reise exportieren"
        items={[
          {
            label: 'Drucken oder als PDF',
            icon: <Printer className="h-4 w-4" />,
            onSelect: () => navigate(`/trips/${trip.id}/print`),
          },
          'divider',
          { label: 'Kalender (.ics)', icon: <CalendarPlus className="h-4 w-4" />, onSelect: get('ics') },
          { label: 'Kalender abonnieren …', icon: <Rss className="h-4 w-4" />, onSelect: () => setFeedOpen(true) },
          {
            label: trip.publicShare ? 'Präsentation geteilt …' : 'Präsentation teilen …',
            icon: <Share2 className="h-4 w-4" />,
            onSelect: () => setShareOpen(true),
          },
          { label: 'Google Earth / My Maps (.kml)', icon: <MapIcon className="h-4 w-4" />, onSelect: get('kml') },
          { label: 'Daten (.json, ohne Anhänge)', icon: <FileJson className="h-4 w-4" />, onSelect: get('json') },
        ]}
        trigger={({ toggle, triggerProps }) => (
          <button
            onClick={toggle}
            {...triggerProps}
            aria-label="Exportieren"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-ink-muted hover:bg-gray-100"
          >
            <Download className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Exportieren
            </span>
          </button>
        )}
      />
      <CalendarFeedDialog trip={trip} open={feedOpen} onClose={() => setFeedOpen(false)} />
      <ShareDialog trip={trip} open={shareOpen} onClose={() => setShareOpen(false)} />
    </>
  );
}
