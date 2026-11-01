import type { Section } from './types';

// Stages ("Etappen"): runs of consecutive days under one name, e.g. Tokio, Kyoto, Fuji. A stage is
// stored on the day it starts at (Section.stageTitle) and runs until the next day that starts one, or
// to the trip's end; days before the first stage belong to none. Since days are always in date order,
// stages need no care when the plan changes, only when days fall away (see carriedStageStarts).

export const MAX_STAGE_TITLE = 80;

type DaySection = Pick<Section, 'id' | 'type' | 'date' | 'stageTitle'>;

export interface TripStage<S extends DaySection = Section> {
  /** The id of the day the stage starts at. */
  id: string;
  title: string;
  /** Its days in order, the first one starting it. */
  days: S[];
  /** First and last day (YYYY-MM-DD). */
  startDate: string;
  endDate: string;
}

/** The trip's days, each run that follows a day with a stage title making up one stage. */
export function tripStages<S extends DaySection>(sections: readonly S[]): TripStage<S>[] {
  const stages: TripStage<S>[] = [];
  for (const group of dayGroups(sections)) if (group.stage) stages.push(group.stage);
  return stages;
}

/** The days in order, grouped by stage: the days before the first stage (if any) come first, with stage null. */
export function dayGroups<S extends DaySection>(sections: readonly S[]): { stage: TripStage<S> | null; days: S[] }[] {
  const groups: { stage: TripStage<S> | null; days: S[] }[] = [];
  for (const day of sections) {
    if (day.type !== 'day' || !day.date) continue;
    const current = groups.at(-1);
    if (day.stageTitle !== null) {
      const stage: TripStage<S> = { id: day.id, title: day.stageTitle, days: [day], startDate: day.date, endDate: day.date };
      groups.push({ stage, days: stage.days });
    } else if (current) {
      current.days.push(day);
      if (current.stage) current.stage.endDate = day.date;
    } else {
      groups.push({ stage: null, days: [day] });
    }
  }
  return groups;
}

/** The stage a day belongs to; undefined before the first stage (or for a list). */
export function stageOfDay<S extends DaySection>(stages: readonly TripStage<S>[], sectionId: string): TripStage<S> | undefined {
  return stages.find((stage) => stage.days.some((day) => day.id === sectionId));
}

/** A name for a new stage that no other one has: "Etappe 3" for a trip with two. */
export function nextStageTitle(stages: readonly Pick<TripStage, 'title'>[]): string {
  const taken = new Set(stages.map((s) => s.title));
  let n = stages.length + 1;
  while (taken.has(`Etappe ${n}`)) n++;
  return `Etappe ${n}`;
}

/**
 * When a change of dates removes days, a stage that started at a removed day moves on to the first
 * remaining day after it that still belonged to it (trimming the start of a trip keeps its first
 * stage); a stage none of whose days remain is gone. `days` in their old order, `kept` the ids of
 * the ones that stay. Returns the remaining days that start a stage from now on, with its title.
 */
export function carriedStageStarts(
  days: readonly Pick<Section, 'id' | 'stageTitle'>[],
  kept: ReadonlySet<string>,
): Map<string, string> {
  const carried = new Map<string, string>();
  let pending: string | null = null;
  for (const day of days) {
    if (!kept.has(day.id)) {
      // A later removed start ends the earlier stage: none of its days came between.
      if (day.stageTitle !== null) pending = day.stageTitle;
      continue;
    }
    if (pending !== null && day.stageTitle === null) carried.set(day.id, pending);
    pending = null;
  }
  return carried;
}
