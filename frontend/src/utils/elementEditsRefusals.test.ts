/**
 * The element edits that get refused.
 *
 * These rules mirror the server's so a refusal is immediate and explained
 * rather than arriving as a 422. That only holds if the refusals actually
 * fire, and each one returns the node list untouched — a rule that refused
 * while half-applying the edit would be worse than no rule.
 */
import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import { MAX_BOUNDARY_EVENTS } from '../components/nodes';
import {
  addBoundaryEvent,
  attachedTo,
  boundaryCount,
  changeType,
  insertOnEdge,
  relabelEdge,
  setColor,
  setExternalParticipant,
  setLoopMarker,
  toggleInterrupting,
  withGatewayBranches,
  wouldBreakStartRule,
} from './elementEdits';

function node(id: string, type: string, data: Record<string, unknown> = {}): Node {
  return { id, type, position: { x: 0, y: 0 }, data } as Node;
}

function edge(id: string, source: string, target: string): Edge {
  return { id, source, target, type: 'smoothstep' } as Edge;
}

const task = node('a1', 'activity/normal');
const gateway = node('g1', 'gateway/exclusive');

describe('reading data off a node', () => {
  it('treats a node with no data at all as having none', () => {
    const bare = { id: 'x', type: 'activity/normal', position: { x: 0, y: 0 } } as Node;

    expect(attachedTo(bare)).toBeNull();
  });

  it('ignores an attachment that is not an id', () => {
    expect(attachedTo(node('x', 'activity/normal', { attachedToNodeId: 7 }))).toBeNull();
  });

  it('counts the boundary events on an activity', () => {
    const nodes = [
      task,
      node('b1', 'event/boundary_timer', { attachedToNodeId: 'a1' }),
      node('b2', 'event/boundary_timer', { attachedToNodeId: 'other' }),
    ];

    expect(boundaryCount(nodes, 'a1')).toBe(1);
  });
});

describe('changing an element’s type', () => {
  it('refuses an element that is not on the map', () => {
    const result = changeType([task], 'missing', 'activity/user');

    expect(result.rejected).toMatch(/not on this map/);
    expect(result.nodes).toEqual([task]);
  });

  it('refuses to convert across kinds', () => {
    // A gateway with one outgoing path is not a gateway.
    const result = changeType([task], 'a1', 'gateway/exclusive');

    expect(result.rejected).toMatch(/its own kind/);
    expect(result.nodes).toEqual([task]);
  });

  it('allows another flavour of the same kind', () => {
    const result = changeType([task], 'a1', 'activity/user');

    expect(result.rejected).toBeUndefined();
    expect(result.nodes[0].type).toBe('activity/user');
  });

  it('copes with an element that has no type recorded', () => {
    const untyped = { id: 'u1', position: { x: 0, y: 0 }, data: {} } as Node;

    expect(changeType([untyped], 'u1', 'activity/user').rejected).toMatch(/its own kind/);
  });
});

describe('colouring', () => {
  it('paints exactly the elements named, leaving the rest alone', () => {
    const result = setColor([task, gateway], ['a1'], '#ff0000');

    expect((result[0].data as { color?: string }).color).toBe('#ff0000');
    expect(result[1]).toBe(gateway);
  });

  it('unpaints with a null', () => {
    const painted = setColor([task], ['a1'], '#ff0000');

    expect((setColor(painted, ['a1'], null)[0].data as { color?: string }).color).toBeNull();
  });
});

describe('loop markers', () => {
  it('refuses an element that is not on the map', () => {
    expect(setLoopMarker([task], 'missing', 'simple').rejected).toMatch(/not on this map/);
  });

  it('refuses anything that is not an activity', () => {
    // A gateway that repeated would be a loop in the flow, drawn with an edge.
    const result = setLoopMarker([gateway], 'g1', 'simple');

    expect(result.rejected).toMatch(/Only an activity/);
    expect(result.nodes).toEqual([gateway]);
  });

  it('sets the marker on an activity', () => {
    const result = setLoopMarker([task], 'a1', 'multi_instance');

    expect((result.nodes[0].data as { loop?: string }).loop).toBe('multi_instance');
  });

  it('removes the key entirely when clearing, rather than storing a null', () => {
    const looped = setLoopMarker([task], 'a1', 'simple').nodes;

    const cleared = setLoopMarker(looped, 'a1', null).nodes;

    expect('loop' in (cleared[0].data as object)).toBe(false);
  });

  it('leaves other elements untouched', () => {
    const result = setLoopMarker([task, node('a2', 'activity/normal')], 'a1', 'simple');

    expect('loop' in (result.nodes[1].data as object)).toBe(false);
  });
});

describe('the outside party on a message event', () => {
  const message = node('e1', 'event/intermediate_message');

  it('records a trimmed name', () => {
    const result = setExternalParticipant([message], 'e1', '  Supplier  ');

    expect((result.nodes[0].data as { external_participant?: string }).external_participant).toBe(
      'Supplier'
    );
  });

  it('removes the key when the name is blanked out', () => {
    const named = setExternalParticipant([message], 'e1', 'Supplier').nodes;

    const cleared = setExternalParticipant(named, 'e1', '   ').nodes;

    expect('external_participant' in (cleared[0].data as object)).toBe(false);
  });

  it('leaves other elements untouched', () => {
    const result = setExternalParticipant([message, task], 'e1', 'Supplier');

    expect(result.nodes[1]).toBe(task);
  });
});

describe('whether a boundary event interrupts', () => {
  const timer = node('b1', 'event/boundary_timer', { interrupting: true });

  it('refuses an element that is not on the map', () => {
    expect(toggleInterrupting([timer], 'missing').rejected).toMatch(/not on this map/);
  });

  it('refuses to make an error event non-interrupting', () => {
    const error = node('b2', 'event/boundary_error', { interrupting: true });

    const result = toggleInterrupting([error], 'b2');

    expect(result.rejected).toMatch(/always interrupts/);
    expect(result.nodes).toEqual([error]);
  });

  it('turns interrupting off', () => {
    const result = toggleInterrupting([timer], 'b1');

    expect((result.nodes[0].data as { interrupting?: boolean }).interrupting).toBe(false);
  });

  it('turns it back on', () => {
    const off = toggleInterrupting([timer], 'b1').nodes;

    const on = toggleInterrupting(off, 'b1').nodes;

    expect((on[0].data as { interrupting?: boolean }).interrupting).toBe(true);
  });
});

describe('attaching a boundary event', () => {
  it('refuses an activity that is not on the map', () => {
    expect(addBoundaryEvent([task], 'missing', 'event/boundary_timer', 'new').rejected).toMatch(
      /not on this map/
    );
  });

  it('refuses to attach one to anything but an activity', () => {
    const result = addBoundaryEvent([gateway], 'g1', 'event/boundary_timer', 'new');

    expect(result.rejected).toMatch(/only be attached to an activity/);
    expect(result.nodes).toEqual([gateway]);
  });

  it('refuses past the limit, because a ringed activity has stopped communicating', () => {
    const attached = Array.from({ length: MAX_BOUNDARY_EVENTS }, (_, i) =>
      node(`b${i}`, 'event/boundary_timer', { attachedToNodeId: 'a1' })
    );

    const result = addBoundaryEvent([task, ...attached], 'a1', 'event/boundary_timer', 'new');

    expect(result.rejected).toMatch(new RegExp(`at most ${MAX_BOUNDARY_EVENTS}`));
    expect(result.nodes).toHaveLength(1 + MAX_BOUNDARY_EVENTS);
  });

  it('spaces each one along the activity’s bottom edge', () => {
    const first = addBoundaryEvent([task], 'a1', 'event/boundary_timer', 'b1').nodes;
    const second = addBoundaryEvent(first, 'a1', 'event/boundary_timer', 'b2').nodes;

    expect(second[1].position.x).toBeLessThan(second[2].position.x);
    expect(second[1].position.y).toBe(second[2].position.y);
  });
});

describe('splicing an element into a flow line', () => {
  const nodes = [task, node('a2', 'activity/normal')];
  const edges = [edge('e1', 'a1', 'a2')];

  it('refuses a line that is not on the map', () => {
    const result = insertOnEdge(nodes, edges, 'missing', 'activity/normal', 'new', '');

    expect(result.rejected).toMatch(/not on this map/);
    expect(result.edges).toEqual(edges);
  });

  it('refuses a line with an end missing', () => {
    const dangling = [edge('e2', 'a1', 'gone')];

    const result = insertOnEdge(nodes, dangling, 'e2', 'activity/normal', 'new', '');

    expect(result.rejected).toMatch(/end missing/);
  });

  it('replaces the line with two, keeping the label on the first half', () => {
    const labelled = [{ ...edges[0], label: 'if approved' }] as Edge[];

    const result = insertOnEdge(nodes, labelled, 'e1', 'activity/normal', 'new', 'Check');

    expect(result.edges).toHaveLength(2);
    const [first, second] = result.edges!;
    expect(first.label).toBe('if approved');
    expect(first.target).toBe('new');
    expect(second.source).toBe('new');
    expect(second.label).toBeUndefined();
  });
});

describe('a new gateway’s branches', () => {
  it('refuses a gateway that is not on the map', () => {
    const result = withGatewayBranches([gateway], [], 'missing', (i) => `n${i}`);

    expect(result.rejected).toMatch(/not on this map/);
  });

  it('arrives with two answers, since a question nobody answers is not useful', () => {
    const result = withGatewayBranches([gateway], [], 'g1', (i) => `n${i}`);

    expect(result.nodes).toHaveLength(3);
    expect(result.edges!.map((e) => e.label)).toEqual(['Yes', 'No']);
  });

  it('puts the two branches either side of the gateway', () => {
    const result = withGatewayBranches([gateway], [], 'g1', (i) => `n${i}`, 100);

    const [, first, second] = result.nodes;
    expect(first.position.y).toBeLessThan(gateway.position.y);
    expect(second.position.y).toBeGreaterThan(gateway.position.y);
  });
});

describe('relabelling a flow line', () => {
  it('trims what was typed', () => {
    const result = relabelEdge([edge('e1', 'a1', 'a2')], 'e1', '  if approved  ');

    expect(result[0].label).toBe('if approved');
  });

  it('leaves other lines alone', () => {
    const edges = [edge('e1', 'a1', 'a2'), edge('e2', 'a2', 'a3')];

    expect(relabelEdge(edges, 'e1', 'x')[1]).toBe(edges[1]);
  });
});

describe('the one-normal-start rule', () => {
  it('does not apply to anything but a plain start event', () => {
    expect(wouldBreakStartRule([node('s1', 'event/start_normal')], 'activity/normal')).toBe(
      false
    );
  });

  it('allows the first plain start', () => {
    expect(wouldBreakStartRule([task], 'event/start_normal')).toBe(false);
  });

  it('refuses a second one', () => {
    expect(
      wouldBreakStartRule([node('s1', 'event/start_normal')], 'event/start_normal')
    ).toBe(true);
  });
});
