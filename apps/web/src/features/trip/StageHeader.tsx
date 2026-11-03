import { useEffect } from 'react';
import { ChevronDown, Map as MapIcon, MoreHorizontal, Palette, Pencil, Ungroup } from 'lucide-react';
import clsx from 'clsx';
import { MAX_STAGE_TITLE, type StageScheme, type TripStage } from '@itinera/shared';
import { IconButton } from '../../components/ui/Button';
import { InlineText } from '../../components/ui/InlineText';
import { Menu } from '../../components/ui/Menu';
import { useToast } from '../../components/ui/Toast';
import { stageSummary } from '../../lib/sections';
import { anchorId, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

interface StageHeaderProps {
  stage: TripStage;
  /** The stage before it, which its days join when it is dissolved; null when it is the first. */
  previousStageId: string | null;
  actions: TripActions;
  /** The stage was just made: its name is selected for typing over it. */
  focusTitle: boolean;
  onFocused: () => void;
}

const titleInput = (stageId: string) =>
  document.getElementById(anchorId('stage', stageId))?.querySelector<HTMLInputElement>('input') ?? null;

/** How a stage may colour its days, from its first day's colour (set at that day's colour dot). */
const SCHEMES: { scheme: StageScheme | null; label: string }[] = [
  { scheme: null, label: 'Farben: jeder Tag eigen' },
  { scheme: 'shades', label: 'Farben: Abstufungen der Farbe des 1. Tages' },
  { scheme: 'harmony', label: 'Farben: passend zur Farbe des 1. Tages' },
];

/** The header before a stage's first day: its name (edited in place), its dates and size, and its menu. */

export function StageHeader({ stage, previousStageId, actions, focusTitle, onFocused }: StageHeaderProps) {
  const ui = useTripUi();
  const toast = useToast();
  const collapsed = ui.collapsedStages.has(stage.id);
  const onMap = ui.mapFilter?.kind === 'stage' && ui.mapFilter.id === stage.id;
  const summary = stageSummary(stage);

  useEffect(() => {
    if (!focusTitle) return;
    const input = titleInput(stage.id);
    input?.focus();
    input?.select();
    onFocused();
  }, [focusTitle, stage.id, onFocused]);

  /** Dissolves the stage: its days stay, under the stage before (shown, so they can take the focus) or none. */
  const dissolve = () => {
    const { id, title } = stage;
    ui.setStageCollapsed(id, false);
    if (previousStageId) ui.setStageCollapsed(previousStageId, false);
    void actions.setStageTitle(id, null).then((result) => {
      if (!result) return;
      toast.info(
        `Etappe „${title}“ aufgelöst – Tage bleiben erhalten`,
        { label: 'Rückgängig', onClick: () => void actions.setStageTitle(id, title) },
        'undo-stage',
      );
    });
    // Focus stays in the plan: on the first day, which now continues the stage before (or none).
    requestAnimationFrame(() => document.getElementById(anchorId('section', id))?.querySelector<HTMLElement>('button')?.focus());
  };

  return (
    <div id={anchorId('stage', stage.id)} className="mt-8 flex scroll-mt-4 items-start gap-2 border-b-2 border-ink pb-2">
      <h3 className="sr-only">
        Etappe {stage.title}, {summary}
      </h3>
      <IconButton
        label={collapsed ? `Etappe ${stage.title} aufklappen` : `Etappe ${stage.title} zuklappen`}
        aria-expanded={!collapsed}
        onClick={() => ui.setStageCollapsed(stage.id, !collapsed)}
        className="-ml-2 mt-1"
      >
        <ChevronDown className={clsx('h-5 w-5 transition-transform', collapsed && '-rotate-90')} />
      </IconButton>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-soft" aria-hidden>
          Etappe
        </p>
        <InlineText
          required
          value={stage.title}
          ariaLabel={`Name der Etappe ${stage.title}`}
          maxLength={MAX_STAGE_TITLE}
          onSave={(title) => actions.setStageTitle(stage.id, title)}
          className="text-2xl font-extrabold"
        />
        <p className="mt-0.5 text-sm text-ink-muted" aria-hidden>
          {summary}
        </p>
      </div>
      <Menu
        items={[
          {
            label: 'Umbenennen',
            icon: <Pencil className="h-4 w-4" />,
            // The menu has given focus back to its button already; the name takes it over.
            onSelect: () => {
              const input = titleInput(stage.id);
              input?.focus();
              input?.select();
            },
          },
          {
            label: onMap ? 'Alle Tage auf der Karte' : 'Nur diese Etappe auf der Karte',
            icon: <MapIcon className="h-4 w-4" />,
            onSelect: () => ui.setMapFilter(onMap ? null : { kind: 'stage', id: stage.id }),
          },
          'divider',
          // The stage's colours come from its first day's colour (see dayColors).
          ...SCHEMES.map(({ scheme, label }) => ({
            label,
            icon: <Palette className="h-4 w-4" />,
            checked: (stage.days[0]?.stageScheme ?? null) === scheme,
            onSelect: () => void actions.updateSection(stage.id, { stageScheme: scheme }),
          })),
          'divider',
          { label: 'Etappe auflösen', icon: <Ungroup className="h-4 w-4" />, onSelect: dissolve },
        ]}
        trigger={({ toggle, triggerProps }) => (
          <IconButton label={`Optionen der Etappe ${stage.title}`} onClick={toggle} {...triggerProps}>
            <MoreHorizontal className="h-4 w-4" />
          </IconButton>
        )}
      />
    </div>
  );
}
