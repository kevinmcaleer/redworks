import { describe, it, expect } from 'vitest';
import { mergeRemoteCanvas } from './realtimeMerge';
import type { Node } from '@xyflow/react';

function node(id: string, label: string, x = 0): Node {
  return { id, type: 'task', position: { x, y: 0 }, data: { label } };
}

const state = (nodes: Node[]) => ({ nodes, edges: [] });

describe('mergeRemoteCanvas — element-level last-write-wins', () => {
  it('adopts remote changes to elements this editor has not touched', () => {
    const saved = state([node('a', 'Pick'), node('b', 'Pack')]);
    const local = saved; // nothing touched locally
    const remote = state([node('a', 'Pick v2'), node('b', 'Pack')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes.find((n) => n.id === 'a')?.data.label).toBe('Pick v2');
  });

  it('keeps this editors unsaved edit over the remote one — LWW pending', () => {
    const saved = state([node('a', 'Pick')]);
    const local = state([node('a', 'Pick — mine')]);
    const remote = state([node('a', 'Pick — theirs')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes[0].data.label).toBe('Pick — mine');
  });

  it('merges disjoint edits: each editor keeps their own element', () => {
    const saved = state([node('a', 'Pick'), node('b', 'Pack')]);
    const local = state([node('a', 'Pick — mine'), node('b', 'Pack')]);
    const remote = state([node('a', 'Pick'), node('b', 'Pack — theirs')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes.find((n) => n.id === 'a')?.data.label).toBe('Pick — mine');
    expect(merged.nodes.find((n) => n.id === 'b')?.data.label).toBe('Pack — theirs');
  });

  it('keeps a locally added element the remote has never seen', () => {
    const saved = state([node('a', 'Pick')]);
    const local = state([node('a', 'Pick'), node('new-1', 'Just typed')]);
    const remote = state([node('a', 'Pick'), node('c', 'Their addition')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    const ids = merged.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['a', 'c', 'new-1']);
  });

  it('honours a local delete even when the remote still has the element', () => {
    const saved = state([node('a', 'Pick'), node('b', 'Doomed')]);
    const local = state([node('a', 'Pick')]);
    const remote = state([node('a', 'Pick'), node('b', 'Doomed')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes.map((n) => n.id)).toEqual(['a']);
  });

  it('accepts a remote delete of an untouched element', () => {
    const saved = state([node('a', 'Pick'), node('b', 'Pack')]);
    const local = saved;
    const remote = state([node('a', 'Pick')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes.map((n) => n.id)).toEqual(['a']);
  });

  it('a locally edited element survives a remote delete — the pending write wins', () => {
    const saved = state([node('a', 'Pick'), node('b', 'Pack')]);
    const local = state([node('a', 'Pick'), node('b', 'Pack — mine')]);
    const remote = state([node('a', 'Pick')]);

    const merged = mergeRemoteCanvas(local, saved, remote);

    expect(merged.nodes.map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(merged.nodes.find((n) => n.id === 'b')?.data.label).toBe('Pack — mine');
  });
});
