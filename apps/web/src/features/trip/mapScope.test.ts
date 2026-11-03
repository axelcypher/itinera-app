import { describe, expect, it } from 'vitest';
import { focusDayOf } from './mapScope';

describe('focusDayOf', () => {
  it('takes today, else the picked day, among the days shown', () => {
    expect(focusDayOf(['a', 'b', 'c'], 'b', 'c')).toBe('b');
    expect(focusDayOf(['a', 'b', 'c'], undefined, 'c')).toBe('c');
    // Today is filtered off the map (another stage shown): the picked day still stands out.
    expect(focusDayOf(['a', 'c'], 'b', 'c')).toBe('c');
    expect(focusDayOf(['a', 'c'], 'b', 'd')).toBeNull();
    expect(focusDayOf(['a'], 'a', 'a')).toBeNull();
  });
});
