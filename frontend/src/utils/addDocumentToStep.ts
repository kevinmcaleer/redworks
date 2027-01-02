import { mapsApi, type StepDocument } from '../services/api';
import { allActivities, patchActivity, withLocalIds, type Outline } from './outline';
import { savesSettled } from './pendingSaves';

/** The steps of a process as they stand, and the version they are from. */
export async function readOutline(
  mapId: string,
): Promise<{ outline: Outline; version: number }> {
  await savesSettled(mapId);
  const { milestones, unassigned, version } = await mapsApi.getDiscovery(mapId);
  return { outline: withLocalIds(milestones, unassigned), version };
}

/** Say that a step of any process does something to a document. */
export async function addDocumentToStep(
  mapId: string,
  stepId: string,
  said: StepDocument,
): Promise<void> {
  const { outline, version } = await readOutline(mapId);
  const step = allActivities(outline).find(({ id }) => id === stepId);
  if (!step) throw new Error('That step is not there any more.');
  const changed = patchActivity(outline, step.local_id, ({ documents }) => ({
    documents: [...(documents ?? []), said],
  }));
  await mapsApi.saveDiscovery(mapId, {
    version,
    milestones: changed.milestones,
    unassigned: changed.unassigned,
  });
}
