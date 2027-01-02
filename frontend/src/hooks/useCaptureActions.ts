import { useMemo } from 'react';
import type { CatalogueKind, DiscoveryActivity } from '../services/api';
import type { CaptureActions } from '../components/workspace/CaptureTable';
import { THE_END, type CapturePhase } from '../utils/capture';
import { followedByException, nextHappyStep } from '../utils/flowPaths';
import {
  addException,
  addMilestone,
  addOnPath,
  addSibling,
  appendActivity,
  indentActivity,
  insertPhase,
  outdentActivity,
  patchActivity,
  removeActivity,
  removeMilestone,
  renameActivity,
  renameMilestone,
  stepActivity,
  type Outline,
} from '../utils/outline';

interface CaptureOptions {
  phases: CapturePhase[];
  edit: (change: (current: Outline) => Outline, gesture?: string) => void;
  focusOn: (key: string) => void;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  onPick: CaptureActions['pick'];
}

export interface StepActions extends CaptureActions {
  /** Add a step from the map, on the same path as this one. */
  addAfter: (id: string) => void;
  /** Put the first step of an exception path after this one. */
  addExceptionTo: (id: string) => void;
  /** Put a new phase after this one on the process map, ready to be named. */
  addPhaseAfter: (id: string) => void;
}

/** A step without its last answer of one kind. */
function withoutLast(
  step: DiscoveryActivity,
  kind: CatalogueKind
): Partial<DiscoveryActivity> {
  if (kind === 'roles') return { participant: '' };
  return kind === 'systems'
    ? { systems: (step.systems ?? []).slice(0, -1) }
    : { documents: (step.documents ?? []).slice(0, -1) };
}

/** What the capture table can do to the outline, and where the caret goes next. */
export function useCaptureActions({
  phases,
  edit,
  focusOn,
  onSelect,
  onOpen,
  onPick,
}: CaptureOptions): StepActions {
  return useMemo(() => {
    const steps = phases.flatMap((phase) => phase.steps);

    const goTo = (id: string) => {
      focusOn(`step-${id}`);
      onSelect(id);
    };

    /** Make a step, then put the caret in it. */
    const addWith = (
      add: (outline: Outline) => { outline: Outline; activity: DiscoveryActivity }
    ) => {
      let id = '';
      edit((outline) => {
        const added = add(outline);
        id = added.activity.local_id;
        return added.outline;
      });
      goTo(id);
    };

    const addAfter = (id: string) => addWith((outline) => addOnPath(outline, id));
    const addStep = (phaseId: string) =>
      addWith((outline) => appendActivity(outline, phaseId));

    const addExceptionTo = (id: string) => {
      const host = steps.find((entry) => entry.id === id);
      if (!host) return;
      const rejoins = followedByException(steps, host)
        ? (nextHappyStep(steps, host)?.id ?? THE_END)
        : null;
      addWith((outline) => addException(outline, id, rejoins));
    };

    return {
      addAfter,
      addExceptionTo,
      addStep,
      renameStep: (id, label) =>
        edit((outline) => renameActivity(outline, id, label), `label-${id}`),
      nextStep: (id) => {
        const next = steps[steps.findIndex((entry) => entry.id === id) + 1];
        if (next && !next.step.label) goTo(next.id);
        else addWith((outline) => addSibling(outline, id));
      },
      moveStep: (id, by) => {
        edit((outline) => stepActivity(outline, id, by));
        focusOn(`step-${id}`);
      },
      nestStep: (id, inwards) => {
        edit((outline) =>
          inwards ? indentActivity(outline, id) : outdentActivity(outline, id)
        );
        focusOn(`step-${id}`);
      },
      removeStep: (id) => {
        const index = steps.findIndex((entry) => entry.id === id);
        const neighbour = steps[index - 1] ?? steps[index + 1];
        // Emptying a name is not asking to lose the steps inside it.
        if (!neighbour || steps[index].step.children.length > 0) return;
        edit((outline) => removeActivity(outline, id));
        goTo(neighbour.id);
      },
      selectStep: onSelect,
      openStep: onOpen,
      pick: onPick,
      clearCell: (id, kind) =>
        edit((outline) => patchActivity(outline, id, (step) => withoutLast(step, kind))),
      renamePhase: (id, name) =>
        edit((outline) => renameMilestone(outline, id, name), `phase-${id}`),
      enterPhase: (id) => {
        const first = phases.find((phase) => phase.id === id)?.steps[0];
        if (first) goTo(first.id);
        else addStep(id);
      },
      removePhase: (id) => edit((outline) => removeMilestone(outline, id)),
      addPhaseAfter: (after) => {
        let id = '';
        edit((outline) => {
          const added = insertPhase(outline, after);
          id = added.milestone.local_id;
          return added.outline;
        });
        focusOn(`map-phase-${id}`);
      },
      addPhase: () => {
        let id = '';
        edit((outline) => {
          const added = addMilestone(outline);
          id = added.milestone.local_id;
          return added.outline;
        });
        focusOn(`phase-${id}`);
      },
    };
  }, [phases, edit, focusOn, onSelect, onOpen, onPick]);
}
