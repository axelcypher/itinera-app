import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, EyeOff, ImageOff, Wand2 } from 'lucide-react';
import clsx from 'clsx';
import { useQuery } from '@tanstack/react-query';
import { photoTargets, suggestPhotoPlaces, type PhotoAlbum, type PhotoAsset, type TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage, libraryPhotoUrl } from '../../lib/api';
import { formatDateRange, formatDateTime } from '../../lib/format';
import { keys } from '../../lib/queries';
import { sectionLabel } from '../../lib/sections';
import { HIDDEN_HINT } from './PlacePhotos';
import type { TripActions } from './useTripActions';

/** Photo id → place item id (null: not assigned). */
type Assignment = Map<string, string | null>;

const UNASSIGNED = '';
const NONE = new Set<string>();

/** Albums whose photos overlap the trip, and the others; both in the server's order (newest first). */
export function sortAlbums(albums: PhotoAlbum[], trip: Pick<TripDetail, 'startDate' | 'endDate'>) {
  const overlaps = (a: PhotoAlbum) => !!a.startDate && !!a.endDate && a.startDate <= trip.endDate && a.endDate >= trip.startDate;
  return { matching: albums.filter(overlaps), other: albums.filter((a) => !overlaps(a)) };
}

const photoLabel = (photo: PhotoAsset, hidden: boolean) =>
  [photo.fileName || 'Foto', photo.takenAt ? formatDateTime(photo.takenAt) : null, hidden ? 'ausgeblendet' : null]
    .filter(Boolean)
    .join(', ');

const countPhotos = (n: number) => (n === 1 ? '1 Foto' : `${n} Fotos`);

function PhotoTile({
  photo,
  selected,
  hidden,
  tabbable,
  onToggle,
  onFocus,
}: {
  photo: PhotoAsset;
  selected: boolean;
  hidden: boolean;
  tabbable: boolean;
  onToggle: () => void;
  onFocus: () => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      data-photo-tile
      tabIndex={tabbable ? 0 : -1}
      aria-pressed={selected}
      aria-label={photoLabel(photo, hidden)}
      title={hidden ? `${photoLabel(photo, false)} – ${HIDDEN_HINT}` : photoLabel(photo, false)}
      onClick={onToggle}
      onFocus={onFocus}
      className={clsx(
        'relative h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-gray-100 outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-brand-500',
        selected && 'ring-2 ring-brand-500',
      )}
    >
      {failed ? (
        <ImageOff className="m-auto h-6 w-6 text-gray-400" aria-hidden />
      ) : (
        <img
          src={libraryPhotoUrl(photo.id)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className={clsx(
            'h-full w-full object-cover transition-opacity',
            hidden ? 'opacity-40 grayscale' : selected && 'opacity-80',
          )}
        />
      )}
      {hidden && (
        <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded-full bg-ink/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          <EyeOff className="h-3 w-3" aria-hidden /> ausgeblendet
        </span>
      )}
      {selected && (
        <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-white shadow-card">
          <Check className="h-3.5 w-3.5" aria-hidden />
        </span>
      )}
    </button>
  );
}

/** Keys that move between the tiles of a group; Tab leaves the group (one tab stop per group). */
const TILE_KEYS: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (i, n) => Math.min(i + 1, n - 1),
  ArrowDown: (i, n) => Math.min(i + 1, n - 1),
  ArrowLeft: (i) => Math.max(i - 1, 0),
  ArrowUp: (i) => Math.max(i - 1, 0),
  Home: () => 0,
  End: (_, n) => n - 1,
};

function PhotoGroup({
  title,
  photos,
  selected,
  hidden,
  onToggle,
  onSelectAll,
}: {
  title: string;
  photos: PhotoAsset[];
  selected: Set<string>;
  hidden: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
}) {
  const [active, setActive] = useState(0);
  const current = Math.min(active, photos.length - 1);
  const allSelected = photos.every((p) => selected.has(p.id));
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const move = TILE_KEYS[event.key];
    if (!move) return;
    event.preventDefault();
    const next = move(current, photos.length);
    setActive(next);
    event.currentTarget.querySelectorAll<HTMLElement>('[data-photo-tile]')[next]?.focus();
  };
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-bold">
          {title} <span className="font-normal text-ink-muted">({photos.length})</span>
        </h4>
        <button
          type="button"
          className="text-xs font-semibold text-brand-600 hover:underline"
          onClick={() => onSelectAll(allSelected ? [] : photos.map((p) => p.id))}
        >
          {allSelected ? 'Auswahl aufheben' : 'Alle auswählen'}
        </button>
      </div>
      <div className="flex flex-wrap gap-2" onKeyDown={onKeyDown}>
        {photos.map((photo, i) => (
          <PhotoTile
            key={photo.id}
            photo={photo}
            selected={selected.has(photo.id)}
            hidden={hidden.has(photo.id)}
            tabbable={i === current}
            onToggle={() => onToggle(photo.id)}
            onFocus={() => setActive(i)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Assigns the photos of an Immich album to the places of the plan, and picks the ones the presentation
 * and the shared link leave out. New albums start from suggestions (where and when each photo was
 * taken); the trip's own album starts from what was saved.
 */
export function PhotosDialog({ trip, actions, onClose }: { trip: TripDetail; actions: TripActions; onClose: () => void }) {
  const toast = useToast();
  const albums = useQuery({ queryKey: keys.photoAlbums, queryFn: api.photoAlbums, staleTime: 60_000 });
  const grouped = useMemo(() => sortAlbums(albums.data ?? [], trip), [albums.data, trip]);
  const [albumId, setAlbumId] = useState<string | null>(trip.photoAlbumId);
  // Without a linked album, the one taken during the trip is the likely choice.
  const chosen = albumId ?? grouped.matching[0]?.id ?? null;
  const photos = useQuery({
    queryKey: keys.albumPhotos(chosen ?? ''),
    queryFn: () => api.albumPhotos(chosen!),
    enabled: chosen !== null,
    staleTime: 60_000,
  });
  const targets = useMemo(() => photoTargets(trip.sections), [trip.sections]);
  const visible = useMemo(() => new Set(targets.map((t) => t.item.id)), [targets]);
  const [draft, setDraft] = useState<{
    albumId: string;
    assignment: Assignment;
    /**
     * Photos hidden (true) or shown again (false) in this dialog. The others keep the saved flag, which
     * may change meanwhile (the viewer on another device), and the save leaves it alone.
     */
    hiding: Map<string, boolean>;
    changed: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState(UNASSIGNED);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);

  // A freshly loaded album becomes the draft: saved assignments for the trip's album, suggestions for another.
  useEffect(() => {
    if (!chosen || !photos.data || draft?.albumId === chosen) return;
    let assignment: Assignment;
    if (chosen === trip.photoAlbumId) {
      const saved = new Map(trip.photos.map((p) => [p.assetId, p.itemId]));
      assignment = new Map(photos.data.map((p) => [p.id, saved.get(p.id) ?? null]));
      setStatus('');
    } else {
      assignment = suggestPhotoPlaces(trip.sections, photos.data);
      const count = [...assignment.values()].filter(Boolean).length;
      setStatus(`${count} von ${photos.data.length} Fotos nach Ort und Zeit vorgeschlagen – bitte prüfen.`);
    }
    setDraft({ albumId: chosen, assignment, hiding: new Map(), changed: false });
    setSelected(new Set());
  }, [chosen, photos.data, draft?.albumId, trip]);

  // Escape first clears a selection; only then does it reach the dialog (which asks before dropping changes).
  const hasSelection = selected.size > 0;
  useEffect(() => {
    if (!hasSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setSelected(new Set());
    };
    // Capture: runs before the dialog's own Escape handler.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [hasSelection]);

  const close = () => {
    if (draft?.changed && !window.confirm('Fenster schließen? Die geänderten Zuordnungen gehen verloren.')) return;
    onClose();
  };

  const assignment = draft?.albumId === chosen ? draft.assignment : null;
  const list = photos.data ?? [];
  // As saved, for the trip's album (another one starts over, all shown).
  const savedHidden = useMemo(
    () => (chosen === trip.photoAlbumId ? new Set(trip.photos.filter((p) => p.hidden).map((p) => p.assetId)) : NONE),
    [chosen, trip.photoAlbumId, trip.photos],
  );
  const isHidden = (photoId: string) => draft?.hiding.get(photoId) ?? savedHidden.has(photoId);
  // A place removed meanwhile (or before) has no group: its photos count as not assigned.
  const placeOf = (photoId: string) => {
    const itemId = assignment?.get(photoId) ?? null;
    return itemId && visible.has(itemId) ? itemId : null;
  };
  const byItem = new Map<string, PhotoAsset[]>();
  const unassigned: PhotoAsset[] = [];
  if (assignment) {
    for (const photo of list) {
      const itemId = placeOf(photo.id);
      if (itemId) byItem.set(itemId, [...(byItem.get(itemId) ?? []), photo]);
      else unassigned.push(photo);
    }
  }
  const assignedCount = list.length - unassigned.length;
  // Only an assigned photo is saved, so only one can be hidden.
  const hidden = new Set(list.filter((p) => placeOf(p.id) && isHidden(p.id)).map((p) => p.id));
  const selectedAssigned = [...selected].filter((id) => placeOf(id));
  const selectedHidden = selectedAssigned.filter((id) => hidden.has(id)).length;

  const update = (change: (next: Assignment) => void) => {
    if (!draft) return;
    const next = new Map(draft.assignment);
    change(next);
    setDraft({ ...draft, assignment: next, changed: true });
  };
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const selectGroup = (ids: string[], groupIds: string[]) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of groupIds) next.delete(id);
      for (const id of ids) next.add(id);
      return next;
    });

  // The toolbar with the pressed button goes away; keep focus in the dialog, on what just happened.
  const done = (message: string) => {
    setStatus(message);
    setSelected(new Set());
    requestAnimationFrame(() => statusRef.current?.focus());
  };

  const assignSelected = (itemId: string | null) => {
    const name = targets.find((t) => t.item.id === itemId)?.item.place.name;
    update((next) => selected.forEach((id) => next.set(id, itemId)));
    done(`${countPhotos(selected.size)} ${itemId ? `„${name}“ zugeordnet` : 'nicht mehr zugeordnet'}.`);
  };

  // Hidden photos stay assigned; only the presentation and the shared link leave them out.
  const hideSelected = (value: boolean) => {
    if (!draft) return;
    const next = new Map(draft.hiding);
    selectedAssigned.forEach((id) => next.set(id, value));
    setDraft({ ...draft, hiding: next, changed: true });
    // Not assigned, a photo is not saved: there is no flag to keep. (Shown again, it never was hidden.)
    const skipped = value && selectedAssigned.length < selected.size;
    done(
      value
        ? `${countPhotos(selectedAssigned.length)} ausgeblendet – nicht in der Präsentation und im geteilten Link.${skipped ? ' Nicht zugeordnete Fotos lassen sich nicht ausblenden.' : ''}`
        : `${countPhotos(selectedAssigned.length)} wieder eingeblendet.`,
    );
  };

  const suggestRest = () => {
    if (!assignment) return;
    const suggestions = suggestPhotoPlaces(trip.sections, unassigned);
    const found = [...suggestions].filter(([, itemId]) => itemId !== null);
    update((next) => found.forEach(([id, itemId]) => next.set(id, itemId)));
    setStatus(
      found.length ? `${countPhotos(found.length)} vorgeschlagen.` : 'Für die übrigen Fotos gibt es keinen passenden Ort.',
    );
  };

  const save = async () => {
    if (!chosen || !assignment) return;
    setBusy(true);
    // The flag only where this dialog changed it: left out, the server keeps what is saved now.
    const assignments = list.flatMap((photo) => {
      const itemId = placeOf(photo.id);
      if (!itemId) return [];
      const value = hidden.has(photo.id);
      return [value === savedHidden.has(photo.id) ? { assetId: photo.id, itemId } : { assetId: photo.id, itemId, hidden: value }];
    });
    const result = await actions.mutate(() => api.savePhotos(trip.id, { albumId: chosen, assignments }));
    setBusy(false);
    if (result) {
      toast.success(
        assignments.length ? `${countPhotos(assignments.length)} zugeordnet` : 'Album verknüpft, noch keine Fotos zugeordnet',
      );
      onClose();
    }
  };

  const unlink = async () => {
    if (!window.confirm('Album von der Reise trennen? Alle Zuordnungen werden entfernt (die Fotos bleiben in Immich).')) return;
    setBusy(true);
    const result = await actions.mutate(() => api.savePhotos(trip.id, { albumId: null, assignments: [] }));
    setBusy(false);
    if (result) onClose();
  };

  const albumOption = (album: PhotoAlbum) => (
    <option key={album.id} value={album.id}>
      {/* The count includes videos, which are left out here. */}
      {album.name} · {album.assetCount} {album.assetCount === 1 ? 'Datei' : 'Dateien'}
      {album.startDate && album.endDate ? ` · ${formatDateRange(album.startDate, album.endDate)}` : ''}
    </option>
  );
  // The linked album may be gone from Immich (or no longer shared); the select must not pretend another one is chosen.
  const chosenMissing = !!chosen && !!albums.data && !albums.data.some((a) => a.id === chosen);
  const albumGone = photos.error instanceof ApiError && photos.error.status === 404;

  let body;
  if (albums.isPending) body = <p className="text-sm text-ink-muted">Alben werden geladen …</p>;
  else if (albums.isError)
    body = (
      <p role="alert" className="text-sm text-red-700">
        {errorMessage(albums.error)}
      </p>
    );
  else if (albums.data.length === 0 && !chosen)
    body = <p className="text-sm text-ink-muted">In Immich gibt es noch keine Alben.</p>;
  else if (!chosen) body = <p className="text-sm text-ink-muted">Album auswählen, um seine Fotos den Orten zuzuordnen.</p>;
  else if (photos.isError)
    body = (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        {albumGone
          ? `Das Album gibt es in Immich nicht (mehr). Bitte ein anderes wählen${chosen === trip.photoAlbumId ? ' oder das Album trennen' : ''}.`
          : errorMessage(photos.error)}
      </p>
    );
  else if (photos.isPending || !assignment) body = <p className="text-sm text-ink-muted">Fotos werden geladen …</p>;
  else if (list.length === 0) body = <p className="text-sm text-ink-muted">Das Album enthält keine Fotos.</p>;
  else
    body = (
      <div className="space-y-5">
        {targets.length === 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Die Reise hat noch keine Orte – Fotos lassen sich nur Orten zuordnen.
          </p>
        )}
        {targets.map(({ item, section }) => {
          const own = byItem.get(item.id);
          if (!own) return null;
          return (
            <PhotoGroup
              key={item.id}
              title={`${item.place.name} · ${sectionLabel(trip, section)}`}
              photos={own}
              selected={selected}
              hidden={hidden}
              onToggle={toggle}
              onSelectAll={(ids) =>
                selectGroup(
                  ids,
                  own.map((p) => p.id),
                )
              }
            />
          );
        })}
        {unassigned.length > 0 && (
          <PhotoGroup
            title="Nicht zugeordnet"
            photos={unassigned}
            selected={selected}
            hidden={hidden}
            onToggle={toggle}
            onSelectAll={(ids) =>
              selectGroup(
                ids,
                unassigned.map((p) => p.id),
              )
            }
          />
        )}
      </div>
    );

  return (
    <Modal
      open
      onClose={close}
      size="xl"
      title="Fotos aus Immich zuordnen"
      footer={
        <>
          {trip.photoAlbumId && (
            <Button variant="ghost" className="mr-auto text-red-600" disabled={busy} onClick={() => void unlink()}>
              Album trennen
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            Abbrechen
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!assignment || list.length === 0}>
            Speichern
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="label min-w-0 flex-1">
            Album
            <select
              className="input mt-1 normal-case"
              value={chosen ?? ''}
              disabled={!albums.data?.length && !chosenMissing}
              onChange={(e) => {
                const discard = 'Ein anderes Album wählen? Die geänderten Zuordnungen gehen verloren.';
                if (draft?.changed && !window.confirm(discard)) return;
                setAlbumId(e.target.value || null);
              }}
            >
              {!chosen && <option value="">Album wählen …</option>}
              {chosenMissing && <option value={chosen}>Verknüpftes Album (nicht gefunden)</option>}
              {grouped.matching.length > 0 && <optgroup label="Im Reisezeitraum">{grouped.matching.map(albumOption)}</optgroup>}
              {grouped.other.length > 0 && <optgroup label="Weitere Alben">{grouped.other.map(albumOption)}</optgroup>}
            </select>
          </label>
          {assignment && unassigned.length > 0 && targets.length > 0 && (
            <Button variant="secondary" onClick={suggestRest}>
              <Wand2 className="h-4 w-4" aria-hidden /> Übrige vorschlagen
            </Button>
          )}
        </div>
        {assignment && list.length > 0 && (
          <p className="text-sm text-ink-muted">
            {assignedCount} von {list.length} Fotos zugeordnet{hidden.size > 0 && `, davon ${hidden.size} ausgeblendet`}. Fotos
            antippen (Pfeiltasten wechseln innerhalb einer Gruppe), dann einem Ort zuordnen oder für Präsentation und geteilten
            Link ausblenden; Esc hebt die Auswahl auf.
          </p>
        )}
        <p ref={statusRef} tabIndex={-1} role="status" className="text-sm font-semibold text-ink outline-none">
          {status}
        </p>
        {selected.size > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 shadow-card">
            <span className="text-sm font-semibold">{selected.size} ausgewählt</span>
            <select
              aria-label="Ort für die ausgewählten Fotos"
              className="input w-auto min-w-0 flex-1 py-1.5 normal-case"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value={UNASSIGNED}>Ort wählen …</option>
              {trip.sections.map((section) => {
                const places = targets.filter((t) => t.section.id === section.id);
                return places.length ? (
                  <optgroup key={section.id} label={sectionLabel(trip, section)}>
                    {places.map(({ item }) => (
                      <option key={item.id} value={item.id}>
                        {item.place.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
            <Button size="sm" disabled={target === UNASSIGNED} onClick={() => assignSelected(target)}>
              Zuordnen
            </Button>
            <Button size="sm" variant="ghost" onClick={() => assignSelected(null)}>
              Zuordnung lösen
            </Button>
            {selectedHidden < selectedAssigned.length && (
              <Button size="sm" variant="ghost" onClick={() => hideSelected(true)}>
                Ausblenden
              </Button>
            )}
            {selectedHidden > 0 && (
              <Button size="sm" variant="ghost" onClick={() => hideSelected(false)}>
                Einblenden
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Auswahl aufheben
            </Button>
          </div>
        )}
        {body}
      </div>
    </Modal>
  );
}
