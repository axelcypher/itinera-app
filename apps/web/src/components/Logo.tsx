import { Link } from 'react-router-dom';
import clsx from 'clsx';

export function Logo({ className }: { className?: string }) {
  return (
    <Link to="/" className={clsx('flex items-center gap-2 font-extrabold tracking-tight text-ink', className)}>
      {/* The app icon: a luggage tag with a route (same artwork as public/favicon.svg). */}
      <svg viewBox="186 209 860 860" className="h-7 w-7" aria-hidden>
        <path
          fill="#EF5D12"
          fillRule="evenodd"
          d="M638 236L814 276Q836 281 848 301L932 452Q946 474 938 499L790 1002Q776 1049 729 1038L347 957C447 796 568 700 735 635A54 54 0 1 0 722 609C546 672 419 763 306 938Q275 923 285 884L422 382Q428 359 448 344L591 245Q614 229 638 236ZM753 361A48 48 0 1 0 657 361A48 48 0 1 0 753 361Z"
        />
      </svg>
      <span className="text-xl">itinera</span>
    </Link>
  );
}
