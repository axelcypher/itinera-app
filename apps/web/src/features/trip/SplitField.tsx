import clsx from 'clsx';
import { MAX_SPLIT_PEOPLE, ownShare, splitProblem, type CostSplit } from '@itinera/shared';
import { formatMoney } from '../../lib/format';

export type SplitMode = 'alone' | 'people' | 'share';

/** What the split part of a form holds while it is edited. */
export interface SplitDraft {
  mode: SplitMode;
  people: string;
  share: string;
}

const MODES: { mode: SplitMode; label: string }[] = [
  { mode: 'alone', label: 'Allein bezahlt' },
  { mode: 'people', label: 'Gleichmäßig teilen' },
  { mode: 'share', label: 'Fester Anteil' },
];

export const splitDraft = (split: CostSplit | null): SplitDraft => ({
  mode: !split ? 'alone' : 'people' in split ? 'people' : 'share',
  people: split && 'people' in split ? String(split.people) : '2',
  share: split && 'share' in split ? String(split.share) : '',
});

/** The split a draft describes, or why it cannot be saved; amount is the parsed total. */
export function readSplit(draft: SplitDraft, amount: number): { split: CostSplit | null; error?: undefined } | { error: string } {
  if (draft.mode === 'alone') return { split: null };
  let split: CostSplit;
  if (draft.mode === 'people') {
    const people = Number(draft.people);
    if (!Number.isInteger(people) || people < 2 || people > MAX_SPLIT_PEOPLE) {
      return { error: `Bitte 2 bis ${MAX_SPLIT_PEOPLE} Personen angeben` };
    }
    split = { people };
  } else {
    const share = Number(draft.share.replace(',', '.'));
    if (!draft.share.trim() || Number.isNaN(share) || share < 0) return { error: 'Deinen Anteil bitte als Zahl angeben' };
    split = { share };
  }
  const problem = splitProblem(amount, split);
  return problem ? { error: problem } : { split };
}

/**
 * How a cost is shared: paid alone, evenly among people, or a fixed own part. Only the own part counts
 * towards the budget, which the field spells out once the amount is known.
 */
export function SplitField({
  draft,
  onChange,
  amount,
  currency,
}: {
  draft: SplitDraft;
  onChange: (draft: SplitDraft) => void;
  /** The parsed total; null while it is not a valid number. */
  amount: number | null;
  currency: string;
}) {
  const result = amount === null ? null : readSplit(draft, amount);
  const own = amount !== null && result && result.error === undefined ? ownShare(amount, result.split) : null;
  return (
    <fieldset>
      <legend className="label">Aufteilen</legend>
      <div className="flex flex-wrap gap-1.5">
        {MODES.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            onClick={() => onChange({ ...draft, mode })}
            aria-pressed={draft.mode === mode}
            className={clsx(
              'rounded-full border px-3 py-1 text-xs font-semibold',
              draft.mode === mode && 'border-brand-500 bg-brand-500 text-white',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {draft.mode === 'people' && (
        <label className="label mt-3">
          Personen, du eingeschlossen
          <input
            className="input mt-1 normal-case"
            type="number"
            min={2}
            max={MAX_SPLIT_PEOPLE}
            step={1}
            value={draft.people}
            onChange={(e) => onChange({ ...draft, people: e.target.value })}
          />
        </label>
      )}
      {draft.mode === 'share' && (
        <label className="label mt-3">
          Dein Anteil ({currency})
          <input
            className="input mt-1 normal-case"
            inputMode="decimal"
            placeholder="0,00"
            value={draft.share}
            onChange={(e) => onChange({ ...draft, share: e.target.value })}
          />
        </label>
      )}
      {draft.mode !== 'alone' && own !== null && (
        <p className="mt-2 text-sm text-ink-muted">
          Ins Budget zählt dein Anteil: <strong className="text-ink">{formatMoney(own, currency)}</strong>
        </p>
      )}
    </fieldset>
  );
}
