import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import clsx from 'clsx';

interface InlineTextProps {
  value: string;
  /** May return the save's promise; when it resolves to undefined (failed), the field shows the old value again. */
  onSave: (value: string) => unknown;
  placeholder?: string;
  multiline?: boolean;
  /** A single line that wraps instead of being cut off (long titles on phones): Enter still saves. */
  wrap?: boolean;
  className?: string;
  maxLength?: number;
  ariaLabel: string;
  /** Empty input restores the old value instead of saving an empty string. */
  required?: boolean;
}

/**
 * Text that edits in place and saves on blur (or Enter for single lines). While focused it ignores
 * incoming value changes, so a background refetch never overwrites what is being typed.
 */
export function InlineText({
  value,
  onSave,
  placeholder,
  multiline,
  wrap,
  className,
  maxLength,
  ariaLabel,
  required,
}: InlineTextProps) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  // Escape blurs the field; the blur must then not save the draft that was just discarded.
  const cancelled = useRef(false);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  const textarea = multiline || wrap;
  useLayoutEffect(() => {
    // Grow the textarea with its content.
    const el = ref.current;
    if (textarea && el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [draft, textarea]);

  const commit = () => {
    focused.current = false;
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = multiline ? draft : draft.trim();
    if (required && !next.trim()) {
      setDraft(value);
      return;
    }
    if (next === value) return;
    const result = onSave(next);
    if (result instanceof Promise) {
      void result.then((saved) => {
        if (saved === undefined && !focused.current) setDraft(value);
      });
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      setDraft(value);
      cancelled.current = true;
      (event.target as HTMLElement).blur();
    } else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      (event.target as HTMLElement).blur();
    }
  };

  const shared = {
    ref,
    value: draft,
    placeholder,
    maxLength,
    'aria-label': ariaLabel,
    onFocus: () => (focused.current = true),
    onBlur: commit,
    onKeyDown,
    className: clsx('inline-edit', className),
  };
  return textarea ? (
    <textarea
      {...shared}
      rows={1}
      // A wrapping single line takes no line breaks (pasted ones become spaces).
      onChange={(e) => setDraft(multiline ? e.target.value : e.target.value.replace(/\s*\n\s*/g, ' '))}
    />
  ) : (
    <input {...shared} onChange={(e) => setDraft(e.target.value)} />
  );
}
