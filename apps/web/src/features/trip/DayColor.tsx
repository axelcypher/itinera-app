import { useRef, useState, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { DAY_COLORS, HEX_COLOR, readableColor, type Section } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Popover } from '../../components/ui/Popover';
import type { TripActions } from './useTripActions';

/**
 * A day's colour dot that opens the colour choice: the palette's swatches, a colour of its own, or
 * back to automatic (the stage's scheme or the palette).
 */
export function DayColorButton({
  section,
  color,
  label,
  actions,
}: {
  section: Section;
  /** The colour the day shows now. */
  color: string;
  /** "Tag 3", for the labels. */
  label: string;
  actions: TripActions;
}) {
  return (
    <Popover
      label={`Farbe von ${label}`}
      trigger={({ toggle, triggerProps }) => (
        <button
          type="button"
          onClick={toggle}
          {...triggerProps}
          aria-label={`Farbe von ${label} ändern`}
          title="Farbe ändern"
          className="-m-1 rounded-full p-1 hover:bg-gray-100"
        >
          <span className="block h-3 w-3 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <ColorChoice
          current={section.color}
          shown={color}
          stageBase={!!section.stageTitle && !!section.stageScheme}
          onChoose={(next) => {
            void actions.updateSection(section.id, { color: next });
            close();
          }}
        />
      )}
    </Popover>
  );
}

/** The palette's colours by name, in its order (see DAY_COLORS). */
const COLOR_NAMES = [
  'Koralle',
  'Blau',
  'Grün',
  'Violett',
  'Orange',
  'Pink',
  'Petrol',
  'Indigo',
  'Ocker',
  'Rot',
  'Waldgrün',
  'Braun',
];

function ColorChoice({
  current,
  shown,
  stageBase,
  onChoose,
}: {
  /** The day's own colour; null when it takes the automatic one. */
  current: string | null;
  shown: string;
  /** The day starts a stage in a colour scheme: its colour is the scheme's base. */
  stageBase: boolean;
  onChoose: (color: string | null) => void;
}) {
  const [own, setOwn] = useState(current ?? shown);
  const swatches = useRef<(HTMLButtonElement | null)[]>([]);
  // One tab stop for the palette (the chosen swatch, else the first); arrows move between them but
  // do not choose, since choosing saves and closes the choice (Enter or Space chooses).
  const focusable = Math.max(
    0,
    DAY_COLORS.findIndex((c) => c === current),
  );
  const move = (event: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 6, ArrowLeft: -1, ArrowUp: -6 }[event.key];
    if (!step) return;
    event.preventDefault();
    swatches.current[(i + step + DAY_COLORS.length) % DAY_COLORS.length]?.focus();
  };
  return (
    <div className="w-60 space-y-3">
      {stageBase && <p className="text-xs text-ink-muted">Grundfarbe der Etappe: ihre übrigen Tage richten sich nach ihr.</p>}
      <div role="radiogroup" aria-label="Farbe aus der Palette" className="grid grid-cols-6 gap-1.5">
        {DAY_COLORS.map((c, i) => (
          <button
            key={c}
            ref={(el) => {
              swatches.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={current === c}
            aria-label={COLOR_NAMES[i]}
            title={COLOR_NAMES[i]}
            tabIndex={i === focusable ? 0 : -1}
            onKeyDown={(e) => move(e, i)}
            onClick={() => onChoose(c)}
            className="flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 hover:ring-2 hover:ring-gray-300"
            style={{ backgroundColor: c }}
          >
            {current === c && <Check className="h-4 w-4 text-white" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <label className="flex flex-1 items-center gap-2 text-sm">
          <input
            type="color"
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            className="h-8 w-10 cursor-pointer rounded border border-gray-200 bg-white p-0.5"
          />
          Eigene Farbe
        </label>
        <Button size="sm" variant="secondary" onClick={() => HEX_COLOR.test(own) && onChoose(own.toLowerCase())}>
          Übernehmen
        </Button>
      </div>
      {HEX_COLOR.test(own) && readableColor(own) !== own.toLowerCase() && (
        <p className="text-xs text-ink-muted">So hell wird sie etwas dunkler gezeigt, damit die Nummern lesbar bleiben.</p>
      )}
      <button
        type="button"
        onClick={() => onChoose(null)}
        className={clsx(
          'w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gray-100',
          current === null && 'font-semibold text-brand-700',
        )}
        aria-pressed={current === null}
      >
        Automatisch (Etappe oder Reihenfolge)
      </button>
    </div>
  );
}
