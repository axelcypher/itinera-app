import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

/**
 * Last line of defence: a render error (or a code chunk that cannot be loaded after a deploy) shows
 * a way out instead of a blank page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Itinera crashed', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-xl font-extrabold">Da ist etwas schiefgelaufen.</h1>
        <p className="max-w-sm text-sm text-ink-muted">
          Diese Ansicht konnte nicht angezeigt werden. Gespeicherte Änderungen sind nicht verloren – meist hilft Neuladen (etwa
          nach einem Update von Itinera).
        </p>
        <button
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-2 rounded-full bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          <RotateCw className="h-4 w-4" aria-hidden /> Neu laden
        </button>
        {/* A plain link: the router may be part of what failed. */}
        <a href="/" className="text-sm font-semibold text-brand-600 hover:underline">
          Zu meinen Reisen
        </a>
      </div>
    );
  }
}
