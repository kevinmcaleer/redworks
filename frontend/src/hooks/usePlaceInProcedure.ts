import { useCallback, useState } from 'react';
import type { CaptureStep } from '../utils/capture';
import { instructionsOf, type Way } from '../utils/procedure';

interface Place {
  /** The step being done; null before the first is chosen. */
  at: string | null;
  /** The step it was reached from, which says whether the work changed hands. */
  cameFrom: string | null;
  done: string[];
  ticks: string[];
  finished: boolean;
}

const START: Place = { at: null, cameFrom: null, done: [], ticks: [], finished: false };

export interface Following {
  now: CaptureStep | null;
  cameFrom: CaptureStep | null;
  isDone: (stepId: string) => boolean;
  isTicked: (instructionId: string) => boolean;
  finished: boolean;
  tick: (instructionId: string) => void;
  /** Finish this step and go the way chosen. */
  take: (way: Way) => void;
  /** Look at a step without finishing this one. */
  jump: (stepId: string) => void;
  restart: () => void;
}

/**
 * Somebody's place in a procedure they are following.
 *
 * Kept only while the page is open. Nothing is sent anywhere: the ticks are
 * there so that the person does not lose their place.
 */
export function usePlaceInProcedure(entries: CaptureStep[]): Following {
  const [place, setPlace] = useState<Place>(START);
  const find = (id: string | null) => entries.find((entry) => entry.id === id) ?? null;
  // The step may have been deleted since, by whoever is writing.
  const now = find(place.at) ?? entries[0] ?? null;

  const tick = useCallback(
    (id: string) =>
      setPlace((current) => ({
        ...current,
        ticks: current.ticks.includes(id)
          ? current.ticks.filter((other) => other !== id)
          : [...current.ticks, id],
      })),
    []
  );

  const take = ({ to }: Way) => {
    if (!now) return;
    // Going back to a step means doing it again.
    const again = to ? instructionsOf(to.step).map(({ id }) => id) : [];
    setPlace((current) => ({
      at: to?.id ?? now.id,
      cameFrom: now.id,
      done: [...current.done, now.id].filter((id) => id !== to?.id),
      ticks: current.ticks.filter((id) => !again.includes(id)),
      finished: to === null,
    }));
  };

  return {
    now,
    cameFrom: find(place.cameFrom),
    isDone: (id) => place.done.includes(id),
    isTicked: (id) => place.ticks.includes(id),
    finished: place.finished,
    tick,
    take,
    jump: (id) =>
      setPlace((current) => ({ ...current, at: id, cameFrom: null, finished: false })),
    restart: () => setPlace(START),
  };
}
