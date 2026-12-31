/**
 * Saves still on their way to the server, by blueprint.
 *
 * The outline and the diagram are separate views that share one version. Leaving
 * one flushes its last edit while the other is already loading, so without this
 * the new view can load the version from just before that save, and its own first
 * save is then refused as if somebody else had been editing.
 */
const pending = new Map<string, Set<Promise<void>>>();

/** Run a save, and remember it until it finishes. */
export function trackSave(mapId: string, save: () => Promise<void>): Promise<void> {
  const saves = pending.get(mapId) ?? new Set();
  pending.set(mapId, saves);

  const running = save().finally(() => {
    saves.delete(running);
    if (saves.size === 0 && pending.get(mapId) === saves) pending.delete(mapId);
  });
  saves.add(running);
  return running;
}

/** How long a view waits before loading anyway: a stalled save must not hide it. */
export const SETTLE_LIMIT_MS = 5000;

/** Resolves once no save is outstanding, including any that one set off. */
export async function savesSettled(mapId: string): Promise<void> {
  if (!pending.has(mapId)) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SETTLE_LIMIT_MS);
  });
  await Promise.race([allSettled(mapId), limit]);
  clearTimeout(timer);
}

async function allSettled(mapId: string): Promise<void> {
  while (pending.has(mapId)) {
    await Promise.allSettled([...pending.get(mapId)!]);
  }
}

/** Longer than either editor waits after a keystroke before it starts a save. */
const DEBOUNCE_ALLOWANCE_MS = 1000;

/** Resolves once every blueprint in this window is saved, before a reload. */
export async function everySaveSettled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_ALLOWANCE_MS));
  await Promise.all([...pending.keys()].map((mapId) => savesSettled(mapId)));
}
