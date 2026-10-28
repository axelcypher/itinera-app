import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import clsx from 'clsx';

type ToastKind = 'error' | 'success' | 'info';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  group?: string;
}

interface ToastApi {
  error: (message: string) => void;
  success: (message: string) => void;
  /**
   * A notice with one action button, e.g. "Entfernt · Rückgängig". The newest action also runs on Ctrl+Z.
   * A notice with the same `group` replaces the previous one (only the latest deletion can be undone).
   */
  info: (message: string, action?: ToastAction, group?: string) => void;
}

const DURATION_MS: Record<ToastKind, number> = { error: 6000, success: 3000, info: 8000 };
const ICONS = { error: AlertCircle, success: CheckCircle2, info: Info };

const ToastContext = createContext<ToastApi | null>(null);

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** One toast; its timer pauses while it is hovered or holds focus, so there is time to reach the action. */
function ToastView({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(DURATION_MS[toast.kind]);

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current -= Date.now() - started;
    };
  }, [paused, toast.id, onDismiss]);

  const Icon = ICONS[toast.kind];
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={clsx(
        'pointer-events-auto flex max-w-md items-center gap-2 rounded-xl px-4 py-3 text-sm text-white shadow-pop',
        toast.kind === 'success' ? 'bg-emerald-700' : 'bg-gray-900',
      )}
    >
      <Icon className={clsx('h-4 w-4 shrink-0', toast.kind === 'error' && 'text-brand-300')} aria-hidden />
      <span>{toast.message}</span>
      {toast.action && (
        <button
          onClick={() => {
            toast.action!.onClick();
            onDismiss(toast.id);
          }}
          aria-keyshortcuts="Control+Z"
          className="ml-1 rounded-md px-2 py-0.5 font-bold text-brand-300 hover:bg-white/10"
        >
          {toast.action.label}
        </button>
      )}
      <button
        onClick={() => onDismiss(toast.id)}
        className="ml-1 rounded p-0.5 text-white/70 hover:text-white"
        aria-label="Schließen"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback((kind: ToastKind, message: string, action?: ToastAction, group?: string) => {
    const id = nextId.current++;
    setToasts((list) => [...list.filter((t) => !group || t.group !== group).slice(-3), { id, kind, message, action, group }]);
  }, []);
  const api = useMemo<ToastApi>(
    () => ({
      error: (m) => push('error', m),
      success: (m) => push('success', m),
      info: (m, action, group) => push('info', m, action, group),
    }),
    [push],
  );

  // Ctrl+Z / Cmd+Z runs the newest toast action (outside text fields, where it undoes typing).
  const latestAction = [...toasts].reverse().find((t) => t.action);
  useEffect(() => {
    if (!latestAction) return;
    const onKey = (event: KeyboardEvent) => {
      const dialogOpen = document.querySelector('[aria-modal="true"]') !== null;
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'z' &&
        !isTyping(event.target) &&
        !dialogOpen
      ) {
        event.preventDefault();
        latestAction.action!.onClick();
        dismiss(latestAction.id);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [latestAction, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* One polite live region for all notices; errors are announced the same way to avoid double readouts. */}
      <div
        role="status"
        aria-live="polite"
        className="no-print pointer-events-none fixed bottom-56 left-1/2 z-[100] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col items-center gap-2 lg:bottom-4"
      >
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast outside ToastProvider');
  return context;
}
