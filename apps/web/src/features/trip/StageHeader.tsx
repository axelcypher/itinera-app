import { useEffect } from 'react';
import { ChevronDown, Map as MapIcon, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { MAX_STAGE_TITLE, type TripStage } from '@itinera/shared';
import { IconButton } from '../../components/ui/Button';
import { InlineText } from '../../components/ui/InlineText';
import { Menu } from '../../components/ui/Menu';
import { stageSummary } from '../../lib/sections';
import { anchorId, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

interface StageHeaderProps {
  stage: TripStage;
  actions: TripActions;
  /** Its days are folded away. */
  collapsed: boolean;
  onToggle: () => void;
  /** The stage was just made: its name is selected for typing over it. */
  focusTitle: boolean;
  onFocused: () => void;
}

const titleInput = (stageId: string) =>
  document.getElementById(anchorId('stage', stageId))?.querySelector<HTMLInputElement>('input') ?? null;

/** The header before a stage's first day: its name (edited in place), its dates and size, and its menu. */
export function StageHeader({ stage, actions, collapsed, onToggle, focusTitle, onFocused }: StageHeaderProps) {
  const ui = useTripUi();
  const onMap = ui.mapFilter?.kind === 'stage' && ui.mapFilter.id === stage.id;
  const summary = stageSummary(stage);

  useEffect(() => {
    if (!focusTitle) return;
    const input = titleInput(stage.id);
    input?.focus();
    input?.select();
    onFocused();
  }, [focusTitle, stage.id, onFocused]);

  const remove = () => {
    // Focus stays in the plan: on the first day, which now continues the stage before (or none).
    const firstDay = document.getElementById(anchorId('section', stage.id));
    void actions.setStageTitle(stage.id, null);
    requestAnimationFrame(() => firstDay?.querySelector<HTMLElement>('button')?.focus());
  };

  return (
    <div id={anchorId('stage', stage.id)} className="mt-8 flex scroll-mt-4 items-start gap-2 border-b-2 border-ink pb-2">
      <h3 className="sr-only">
        Etappe {stage.title}, {summary}
      </h3>
      <IconButton
        label={collapsed ? `Etappe ${stage.title} aufklappen` : `Etappe ${stage.title} zuklappen`}
        aria-expanded={!collapsed}
        onClick={onToggle}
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
          ariaLabel="Name der Etappe"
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
          { label: 'Etappe entfernen', icon: <Trash2 className="h-4 w-4" />, danger: true, onSelect: remove },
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
