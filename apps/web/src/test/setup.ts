import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// The fixture trip (1–2 May 2026) is upcoming for every test: what the planner shows depends on whether a trip
// is over (past trips drop Entdecken, Merkliste and empty lists), and tests must not change with the calendar.
// Without fake timers this only fixes Date; a test may still set its own time.
beforeEach(() => {
  vi.setSystemTime(new Date('2026-04-15T12:00:00'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
