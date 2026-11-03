import { describe, expect, it } from 'vitest';
import { NO_LODGING_LEG_CHOICE } from './lodging';
import { updateSectionSchema } from './schemas';
import { carriedStageStarts, dayGroups, nextStageTitle, stageOfDay, tripStages } from './stages';
import type { Section } from './types';

const section = (id: string, type: Section['type'], date: string | null, stageTitle: string | null = null): Section => ({
  id,
  type,
  title: '',
  subtitle: '',
  date,
  stageTitle,
  color: null,
  stageScheme: null,
  position: 0,
  travelMode: 'WALK',
  items: [],
  startLeg: NO_LODGING_LEG_CHOICE,
  endLeg: NO_LODGING_LEG_CHOICE,
});

// 28 June to 3 July: an arrival day, then Tokio (3 days) and Kyoto (2 days).
const sections = [
  section('list', 'list', null),
  section('d1', 'day', '2026-06-28'),
  section('d2', 'day', '2026-06-29', 'Tokio'),
  section('d3', 'day', '2026-06-30'),
  section('d4', 'day', '2026-07-01'),
  section('d5', 'day', '2026-07-02', 'Kyoto'),
  section('d6', 'day', '2026-07-03'),
];

describe('trip stages', () => {
  it('runs each stage from its start day to the day before the next one, or to the trip’s end', () => {
    const stages = tripStages(sections);
    expect(stages.map(({ id, title, startDate, endDate }) => ({ id, title, startDate, endDate }))).toEqual([
      { id: 'd2', title: 'Tokio', startDate: '2026-06-29', endDate: '2026-07-01' },
      { id: 'd5', title: 'Kyoto', startDate: '2026-07-02', endDate: '2026-07-03' },
    ]);
    expect(stages[0]!.days.map((d) => d.id)).toEqual(['d2', 'd3', 'd4']);
    expect(stages[1]!.days.map((d) => d.id)).toEqual(['d5', 'd6']);
  });

  it('groups the days before the first stage without one, and leaves the lists out', () => {
    expect(dayGroups(sections).map((g) => [g.stage?.title ?? null, g.days.map((d) => d.id)])).toEqual([
      [null, ['d1']],
      ['Tokio', ['d2', 'd3', 'd4']],
      ['Kyoto', ['d5', 'd6']],
    ]);
    expect(tripStages(sections.slice(0, 2))).toEqual([]);
    expect(dayGroups([section('list', 'list', null, null)])).toEqual([]);
  });

  it('makes a one-day stage of a start followed by another start', () => {
    const stages = tripStages([section('a', 'day', '2026-06-28', 'A'), section('b', 'day', '2026-06-29', 'B')]);
    expect(stages.map((s) => [s.title, s.startDate, s.endDate, s.days.length])).toEqual([
      ['A', '2026-06-28', '2026-06-28', 1],
      ['B', '2026-06-29', '2026-06-29', 1],
    ]);
  });

  it('finds the stage of a day', () => {
    const stages = tripStages(sections);
    expect(stageOfDay(stages, 'd4')?.title).toBe('Tokio');
    expect(stageOfDay(stages, 'd6')?.title).toBe('Kyoto');
    expect(stageOfDay(stages, 'd1')).toBeUndefined();
    expect(stageOfDay(stages, 'list')).toBeUndefined();
  });

  it('names a new stage after the count, skipping names in use', () => {
    expect(nextStageTitle([])).toBe('Etappe 1');
    expect(nextStageTitle([{ title: 'Tokio' }])).toBe('Etappe 2');
    expect(nextStageTitle([{ title: 'Etappe 2' }])).toBe('Etappe 3');
  });
});

describe('stage starts when days fall away', () => {
  const days = sections.filter((s) => s.type === 'day');
  const keep = (...ids: string[]) => new Set(ids);

  it('moves a stage whose start day goes to its first remaining day', () => {
    // The trip now starts on 30 June: Tokio starts there.
    expect(carriedStageStarts(days, keep('d3', 'd4', 'd5', 'd6'))).toEqual(new Map([['d3', 'Tokio']]));
  });

  it('drops a stage none of whose days remain', () => {
    // The trip ends on 1 July: Kyoto is gone, nothing moves.
    expect(carriedStageStarts(days, keep('d1', 'd2', 'd3', 'd4'))).toEqual(new Map());
    // Tokio's days all go; Kyoto keeps its own start, so Tokio does not take it over.
    expect(carriedStageStarts(days, keep('d5', 'd6'))).toEqual(new Map());
  });

  it('carries only the last of several removed starts, as the earlier stages ended before', () => {
    const shifted = [
      section('a', 'day', '2026-06-28', 'A'),
      section('b', 'day', '2026-06-29', 'B'),
      section('c', 'day', '2026-06-30'),
    ];
    expect(carriedStageStarts(shifted, keep('c'))).toEqual(new Map([['c', 'B']]));
  });

  it('keeps everything when no day goes', () => {
    expect(carriedStageStarts(days, keep('d1', 'd2', 'd3', 'd4', 'd5', 'd6'))).toEqual(new Map());
  });
});

describe('stage titles in a section change', () => {
  it('takes a trimmed name of 1 to 80 characters, or null', () => {
    expect(updateSectionSchema.parse({ stageTitle: '  Tokio ' })).toEqual({ stageTitle: 'Tokio' });
    expect(updateSectionSchema.parse({ stageTitle: null })).toEqual({ stageTitle: null });
    expect(updateSectionSchema.safeParse({ stageTitle: '   ' }).success).toBe(false);
    expect(updateSectionSchema.safeParse({ stageTitle: 'x'.repeat(81) }).success).toBe(false);
    expect(updateSectionSchema.safeParse({ stageTitle: 'x'.repeat(80) }).success).toBe(true);
  });
});
