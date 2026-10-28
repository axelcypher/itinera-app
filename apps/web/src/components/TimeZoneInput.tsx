import { useId } from 'react';
import { isTimeZone } from '@itinera/shared';

let zones: string[] | null = null;
/** The IANA zones the browser knows, for suggestions. */
function knownZones(): string[] {
  zones ??= typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return zones;
}

/** Whether a zone name ("Europe/Lisbon") is known; empty counts as valid (= not set). */
export const isValidTimeZone = (zone: string): boolean => !zone.trim() || isTimeZone(zone);

/** A text field for an IANA time zone with the known zones as suggestions. */
export function TimeZoneInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  const listId = useId();
  const hintId = useId();
  const invalid = !isValidTimeZone(value);
  // The hint sits outside the <label>, so it describes the field instead of becoming part of its name.
  return (
    <div>
      <label className="label">
        {label}
        <input
          className="input mt-1 normal-case"
          list={listId}
          value={value}
          placeholder={placeholder}
          maxLength={64}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid || hint ? hintId : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <datalist id={listId}>
        {knownZones().map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      {(invalid || hint) && (
        <span id={hintId} className={invalid ? 'mt-1 block text-xs text-red-600' : 'mt-1 block text-xs text-ink-muted'}>
          {invalid ? 'Unbekannte Zeitzone – z. B. „Europe/Berlin“.' : hint}
        </span>
      )}
    </div>
  );
}
