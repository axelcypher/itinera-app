import { Link } from 'react-router-dom';
import clsx from 'clsx';

export function Logo({ className }: { className?: string }) {
  return (
    <Link to="/" className={clsx('flex items-center gap-2 font-extrabold tracking-tight text-ink', className)}>
      <svg viewBox="0 0 64 64" className="h-7 w-7" aria-hidden>
        <rect width="64" height="64" rx="16" fill="#f75940" />
        <path
          d="M32 12c-8.3 0-15 6.5-15 14.6C17 37.5 32 52 32 52s15-14.5 15-25.4C47 18.5 40.3 12 32 12Zm0 20.5a6 6 0 1 1 0-12 6 6 0 0 1 0 12Z"
          fill="#fff"
        />
      </svg>
      <span className="text-xl">itinera</span>
    </Link>
  );
}
