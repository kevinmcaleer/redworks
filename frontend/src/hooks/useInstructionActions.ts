import { useState } from 'react';
import type { InstructionActions } from '../components/procedure/InstructionEditor';
import { mapsApi, type DiscoveryActivity } from '../services/api';
import type { CaptureStep } from '../utils/capture';
import { patchActivity, type Outline } from '../utils/outline';
import {
  addInstructions,
  changeInstruction,
  instructionsOf,
  isSaid,
  moveInstruction,
  newInstruction,
  removeInstruction,
  sayDoneWhen,
} from '../utils/procedure';

interface Options {
  mapId: string;
  steps: CaptureStep[];
  edit: (change: (outline: Outline) => Outline, gesture?: string) => void;
  /** Send the caret to a box by its key. */
  focusOn: (key: string) => void;
  /** The server's id for a step, saving it first if it is new. */
  savedIdOf: (localId: string) => Promise<string | null>;
  /** Run something against the server, and say so if it did not work. */
  attempt: (work: () => Promise<void>) => Promise<void>;
}

/** Everything the Procedure view can do to the instructions in a step. */
export function useInstructionActions({
  mapId,
  steps,
  edit,
  focusOn,
  savedIdOf,
  attempt,
}: Options): { actions: InstructionActions; uploadingId: string | null } {
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  const change = (
    stepId: string,
    how: (step: DiscoveryActivity) => Partial<DiscoveryActivity>,
    gesture?: string
  ) => edit((outline) => patchActivity(outline, stepId, how), gesture);
  const inStep = (stepId: string) => {
    const entry = steps.find((each) => each.id === stepId);
    return entry ? instructionsOf(entry.step) : [];
  };
  const add = (stepId: string, afterId: string | null, texts: string[]) => {
    const added = texts.map((text) => newInstruction(text));
    change(stepId, (step) => addInstructions(step, afterId, added));
    focusOn(`instruction-${added[added.length - 1].id}`);
  };

  const addPicture = async (stepId: string, id: string, file: File) => {
    setUploadingId(id);
    await attempt(async () => {
      const saved = await savedIdOf(stepId);
      if (!saved) throw new Error('Save the step before adding a screenshot.');
      const stored = await mapsApi.uploadAttachment(mapId, 'node', saved, file, true);
      const picture = { id: stored.id, name: stored.name };
      change(stepId, (step) => changeInstruction(step, id, { picture }));
    });
    setUploadingId(null);
  };

  const actions: InstructionActions = {
    write: (stepId, id, text) =>
      change(stepId, (step) => changeInstruction(step, id, { text }), `instruction-${id}`),
    next: (stepId, id) => {
      const all = inStep(stepId);
      const after = all[all.findIndex((each) => each.id === id) + 1];
      if (after && !isSaid(after)) focusOn(`instruction-${after.id}`);
      else add(stepId, id, ['']);
    },
    add: (stepId) => add(stepId, null, ['']),
    addLines: (stepId, id, lines) => {
      const here = inStep(stepId).find((each) => each.id === id);
      if (here?.text) {
        add(stepId, id, lines);
        return;
      }
      // An empty box takes the first line itself.
      const rest = lines.slice(1).map((text) => newInstruction(text));
      change(stepId, (step) => ({
        ...addInstructions(
          { ...step, ...changeInstruction(step, id, { text: lines[0] }) },
          id,
          rest
        ),
      }));
      focusOn(`instruction-${rest[rest.length - 1].id}`);
    },
    remove: (stepId, id) => {
      const all = inStep(stepId);
      const before = all[all.findIndex((each) => each.id === id) - 1];
      change(stepId, (step) => removeInstruction(step, id));
      focusOn(before ? `instruction-${before.id}` : `add-instruction-${stepId}`);
    },
    move: (stepId, id, by) => {
      change(stepId, (step) => moveInstruction(step, id, by));
      focusOn(`instruction-${id}`);
    },
    warn: (stepId, id, warning) => {
      const had = inStep(stepId).find((each) => each.id === id)?.warning;
      change(stepId, (step) => changeInstruction(step, id, { warning }), `warning-${id}`);
      if (warning === undefined) focusOn(`instruction-${id}`);
      else if (had === undefined) focusOn(`warning-${id}`);
    },
    addPicture: (stepId, id, file) => void addPicture(stepId, id, file),
    // The file stays stored, so that undo can bring the screenshot back.
    removePicture: (stepId, id) =>
      change(stepId, (step) => changeInstruction(step, id, { picture: undefined })),
    doneWhen: (stepId, said) => {
      change(stepId, (step) => sayDoneWhen(step, said), `done-${stepId}`);
      if (said === undefined) focusOn(`add-instruction-${stepId}`);
      else if (said === '') focusOn(`done-${stepId}`);
    },
  };

  return { actions, uploadingId };
}
