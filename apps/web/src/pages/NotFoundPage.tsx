import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

export function NotFoundPage({ message = 'Diese Seite gibt es nicht.' }: { message?: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo />
      <p className="text-lg text-ink-muted">{message}</p>
      <Link to="/" className="font-semibold text-brand-600 hover:underline">
        Zu meinen Reisen
      </Link>
    </div>
  );
}
