import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  childrenOf,
  descendantsOf,
  hasChildren,
  hiddenByCollapse,
  isCollapsed,
  linkedMapOf,
  linkProcess,
  lostLinkOf,
  parentOf,
  selectedIds,
  subprocessRefusal,
  toggleCollapsed,
  unlinkProcess,
} from './hierarchy';

function node(id: string, data: Record<string, unknown> = {}): Node {
  return { id, type: 'activity/normal', position: { x: 0, y: 0 }, data: { label: id, ...data } };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

/** A straight run: a → b → c → d. */
function chain(): { nodes: Node[]; edges: Edge[] } {
  const ids = ['a', 'b', 'c', 'd'];
  return {
    nodes: ids.map((id) => node(id)),
    edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')],
  };
}

describe('nesting', () => {
  it('finds the steps directly inside a subprocess', () => {
    const nodes = [node('p'), node('c1', { parentNodeId: 'p' }), node('other')];

    expect(childrenOf(nodes, 'p').map((n) => n.id)).toEqual(['c1']);
    expect(hasChildren(nodes, 'p')).toBe(true);
    expect(hasChildren(nodes, 'other')).toBe(false);
  });

  it('goes all the way down', () => {
    const nodes = [
      node('p'),
      node('c', { parentNodeId: 'p' }),
      node('g', { parentNodeId: 'c' }),
    ];

    expect(descendantsOf(nodes, 'p').map((n) => n.id)).toEqual(['c', 'g']);
  });

  it('reads the parent off a node', () => {
    expect(parentOf(node('c', { parentNodeId: 'p' }))).toBe('p');
    expect(parentOf(node('c'))).toBeNull();
  });
});

describe('collapsing', () => {
  it('draws a subprocess shut and open again', () => {
    const nodes = [node('p')];

    const shut = toggleCollapsed(nodes, 'p');
    expect(isCollapsed(shut[0])).toBe(true);
    expect(isCollapsed(toggleCollapsed(shut, 'p')[0])).toBe(false);
  });

  it('hides everything inside, at any depth', () => {
    const nodes = toggleCollapsed(
      [node('p'), node('c', { parentNodeId: 'p' }), node('g', { parentNodeId: 'c' })],
      'p'
    );

    expect([...hiddenByCollapse(nodes)].sort()).toEqual(['c', 'g']);
  });

  it('hides nothing when everything is open', () => {
    const nodes = [node('p'), node('c', { parentNodeId: 'p' })];

    expect(hiddenByCollapse(nodes).size).toBe(0);
  });

  it('leaves the subprocess itself visible — that is the point', () => {
    const nodes = toggleCollapsed([node('p'), node('c', { parentNodeId: 'p' })], 'p');

    expect(hiddenByCollapse(nodes).has('p')).toBe(false);
  });
});

describe('converting a selection into a subprocess', () => {
  it('accepts a straight run', () => {
    const { edges } = chain();

    expect(subprocessRefusal(edges, ['b', 'c'])).toBeNull();
  });

  it('refuses two disconnected fragments', () => {
    const { edges } = chain();

    expect(subprocessRefusal(edges, ['a', 'd'])).toMatch(/not joined up/);
  });

  it('refuses a single element', () => {
    const { edges } = chain();

    expect(subprocessRefusal(edges, ['a'])).toMatch(/at least two/);
  });

  it('refuses a selection the flow enters twice', () => {
    const { edges } = chain();

    expect(
      subprocessRefusal([...edges, edge('a', 'c')], ['b', 'c'])
    ).toMatch(/enters/);
  });

  it('refuses a selection the flow leaves twice', () => {
    const { edges } = chain();

    expect(
      subprocessRefusal([...edges, edge('b', 'd')], ['b', 'c'])
    ).toMatch(/leaves/);
  });

  it('accepts a run that loops back on itself', () => {
    /** Looping back is a fact about the process, not a reason to refuse. */
    const { edges } = chain();

    expect(subprocessRefusal([...edges, edge('c', 'b')], ['b', 'c'])).toBeNull();
  });

  it('reads the selection off the canvas', () => {
    const nodes = [{ ...node('a'), selected: true }, node('b')];

    expect(selectedIds(nodes)).toEqual(['a']);
  });
});

describe('linked processes', () => {
  it('reads the process a step calls', () => {
    expect(linkedMapOf(node('a', { linkedMapId: 'other' }))).toBe('other');
    expect(linkedMapOf(node('a'))).toBeNull();
  });

  it('reads the name of one whose target was deleted', () => {
    expect(lostLinkOf(node('a', { linked_map_deleted: 'Credit check' }))).toBe(
      'Credit check'
    );
    expect(lostLinkOf(node('a'))).toBeNull();
  });
});

describe('calling another process', () => {
  it('points a step at a blueprint and makes it a subprocess', () => {
    const linked = linkProcess([node('a')], 'a', 'other');

    expect(linkedMapOf(linked[0])).toBe('other');
    expect(linked[0].type).toBe('activity/subprocess');
  });

  it('clears the broken-link flag when a new target is chosen', () => {
    const nodes = [node('a', { linked_map_deleted: 'Credit check' })];

    expect(lostLinkOf(linkProcess(nodes, 'a', 'other')[0])).toBeNull();
  });

  it('leaves the step a subprocess when the link is removed', () => {
    /** Unlinking says the level moved, not that there is no level. */
    const linked = linkProcess([node('a')], 'a', 'other');

    const unlinked = unlinkProcess(linked, 'a');

    expect(linkedMapOf(unlinked[0])).toBeNull();
    expect(unlinked[0].type).toBe('activity/subprocess');
  });
});
