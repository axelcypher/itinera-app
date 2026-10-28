import { useRef, useState } from 'react';
import { FileText, Loader2, Paperclip, X } from 'lucide-react';
import type { TripDetail } from '@itinera/shared';
import { api, attachmentUrl } from '../../lib/api';
import { formatFileSize } from '../../lib/format';
import type { TripActions } from './useTripActions';

/** Files of a trip (tickets, vouchers, booking PDFs): those of one reservation, or the ones attached to none. */
export function AttachmentList({
  trip,
  actions,
  reservationId,
}: {
  trip: TripDetail;
  actions: TripActions;
  reservationId?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const [uploading, setUploading] = useState(false);
  const files = trip.attachments.filter((a) => (reservationId ? a.reservationId === reservationId : !a.reservationId));

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    for (const file of Array.from(list)) {
      await actions.mutate(() => api.uploadAttachment(trip.id, file, reservationId));
    }
    setUploading(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {files.map((file) => (
        <div
          key={file.id}
          className="group flex max-w-full items-center gap-2 rounded-lg border border-gray-200 bg-white py-1.5 pl-2 pr-1 text-sm"
        >
          <FileText className="h-4 w-4 shrink-0 text-ink-muted" />
          <a
            href={attachmentUrl(trip.id, file.id)}
            target="_blank"
            rel="noreferrer"
            className="truncate font-medium hover:underline"
          >
            {file.filename}
          </a>
          <span className="shrink-0 text-xs text-ink-soft">{formatFileSize(file.size)}</span>
          <button
            onClick={() => {
              if (!window.confirm(`„${file.filename}" löschen?`)) return;
              void actions
                .mutate(() => api.deleteAttachment(trip.id, file.id))
                .then(() => requestAnimationFrame(() => attachButton.current?.focus()));
            }}
            aria-label={`${file.filename} löschen`}
            className="rounded p-0.5 text-ink-soft hover:bg-gray-100 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <button
        ref={attachButton}
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-3 py-1.5 text-sm font-medium text-ink-muted hover:border-gray-400 hover:text-ink"
      >
        {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
        Datei anhängen
      </button>
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
    </div>
  );
}
