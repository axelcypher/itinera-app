import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from '../../components/ui/Button';

/**
 * Leafing through `count` photos in a viewer, from `start`, round at either end; ← and → leaf too
 * (unless something else took the key). Returns the index shown and the step to take.
 */
export function usePhotoSteps(count: number, start: number) {
  const [index, setIndex] = useState(start);
  const step = useCallback((by: number) => setIndex((i) => (i + by + count) % count), [count]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || count < 2) return;
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [count, step]);

  return { index: Math.min(index, Math.max(count - 1, 0)), step };
}

/** The viewer's buttons for the photo before and after, over the photo's edges; none for a single photo. */
export function StepButtons({ count, onStep }: { count: number; onStep: (by: number) => void }) {
  if (count < 2) return null;
  return (
    <>
      <IconButton label="Vorheriges Foto" onClick={() => onStep(-1)} className="absolute left-2 bg-white/90 shadow-card">
        <ChevronLeft className="h-5 w-5" />
      </IconButton>
      <IconButton label="Nächstes Foto" onClick={() => onStep(1)} className="absolute right-2 bg-white/90 shadow-card">
        <ChevronRight className="h-5 w-5" />
      </IconButton>
    </>
  );
}
