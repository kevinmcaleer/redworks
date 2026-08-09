import type { Edge, Node } from '@xyflow/react';

/**
 * Element-level last-write-wins, from the client's side.
 *
 * When another editor's save lands while this one has unsaved edits, the
 * server's canvas is adopted wholesale *except* for the elements this editor
 * has touched since their last save — those stay local, and the imminent
 * debounced save writes them over the top. Per element, the last writer
 * wins; nobody's unrelated work is clobbered; the canvas is never a mixture
 * within one element.
 */
export interface CanvasState {
  nodes: Node[];
  edges: Edge[];
}

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function changed(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

function mergeCollection<T extends { id: string }>(
  local: T[],
  saved: T[],
  remote: T[]
): T[] {
  const savedById = byId(saved);
  const localById = byId(local);

  // Touched since the last save: new here, or different from what was saved.
  const dirty = new Set(
    local
      .filter((item) => {
        const was = savedById.get(item.id);
        return was === undefined || changed(item, was);
      })
      .map((item) => item.id)
  );
  // Deleted here since the last save: the delete is this editor's edit too.
  const locallyDeleted = new Set(
    saved.filter((item) => !localById.has(item.id)).map((item) => item.id)
  );

  const merged: T[] = [];
  for (const item of remote) {
    if (locallyDeleted.has(item.id)) continue;
    merged.push(dirty.has(item.id) ? (localById.get(item.id) as T) : item);
  }
  // Locally touched elements the remote does not have: additions here, or
  // remote deletions this editor has since edited — the pending write wins.
  const remoteIds = new Set(remote.map((item) => item.id));
  for (const item of local) {
    if (!remoteIds.has(item.id) && dirty.has(item.id)) {
      merged.push(item);
    }
  }
  return merged;
}

export function mergeRemoteCanvas(
  local: CanvasState,
  saved: CanvasState,
  remote: CanvasState
): CanvasState {
  return {
    nodes: mergeCollection(local.nodes, saved.nodes, remote.nodes),
    edges: mergeCollection(local.edges, saved.edges, remote.edges),
  };
}
