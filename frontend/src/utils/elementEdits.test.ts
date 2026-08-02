import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  addBoundaryEvent,
  attachedTo,
  boundaryCount,
  changeType,
  GATEWAY_BRANCHES,
  insertOnEdge,
  relabelEdge,
  setExternalParticipant,
  setLoopMarker,
  toggleInterrupting,
  withGatewayBranches,
  wouldBreakStartRule,
} from './elementEdits';

function node(id: string, type: string, x = 0, y = 0, data = {}): Node {
  return { id, type, position: { x, y }, data: { label: id, ...data } };
}

function edge(id: string, source: string, target: string, label?: string): Edge {
  return { id, source, target, ...(label ? { label } : {}) };
}

describe('changing an element’s type', () => {
  it('swaps one activity type for another', () => {
    const nodes = [node('a', 'activity/normal')];

    const result = changeType(nodes, 'a', 'activity/user');

    expect(result.nodes[0].type).toBe('activity/user');
  });

  it('swaps one gateway for another', () => {
    const result = changeType([node('g', 'gateway/exclusive')], 'g', 'gateway/parallel');

    expect(result.nodes[0].type).toBe('gateway/parallel');
  });

  it('refuses to turn an activity into a gateway', () => {
    /**
     * Converting across kinds changes what the element *is* while keeping its
     * connections, and a gateway with one outgoing path is not a gateway.
     */
    const nodes = [node('a', 'activity/normal')];

    const result = changeType(nodes, 'a', 'gateway/exclusive');

    expect(result.rejected).toMatch(/own kind/i);
    expect(result.nodes).toBe(nodes);
  });

  it('keeps the label and everything else', () => {
    const nodes = [node('a', 'activity/normal', 5, 6, { cost: 3 })];

    const result = changeType(nodes, 'a', 'activity/robot');

    expect(result.nodes[0].data).toMatchObject({ label: 'a', cost: 3 });
    expect(result.nodes[0].position).toEqual({ x: 5, y: 6 });
  });
});

describe('loop markers', () => {
  it('sets one on an activity', () => {
    const result = setLoopMarker([node('a', 'activity/normal')], 'a', 'multi_instance');

    expect(result.nodes[0].data.loop).toBe('multi_instance');
  });

  it('clears one', () => {
    const nodes = [node('a', 'activity/normal', 0, 0, { loop: 'simple' })];

    const result = setLoopMarker(nodes, 'a', null);

    expect(result.nodes[0].data.loop).toBeUndefined();
  });

  it('refuses one on a gateway', () => {
    /** A gateway that repeated is a loop in the flow, drawn with an edge. */
    const result = setLoopMarker([node('g', 'gateway/exclusive')], 'g', 'simple');

    expect(result.rejected).toMatch(/only an activity/i);
  });

  it('leaves the rest of the data alone', () => {
    const nodes = [node('a', 'activity/normal', 0, 0, { cost: 3 })];

    const result = setLoopMarker(nodes, 'a', 'simple');

    expect(result.nodes[0].data).toMatchObject({ cost: 3, loop: 'simple' });
  });
});

describe('external participants', () => {
  it('names the party a message event exchanges with', () => {
    const result = setExternalParticipant(
      [node('e', 'event/start_message')],
      'e',
      '  Customer  '
    );

    expect(result.nodes[0].data.external_participant).toBe('Customer');
  });

  it('clears it when the name is emptied', () => {
    const nodes = [
      node('e', 'event/start_message', 0, 0, { external_participant: 'Customer' }),
    ];

    const result = setExternalParticipant(nodes, 'e', '   ');

    expect(result.nodes[0].data.external_participant).toBeUndefined();
  });
});

describe('boundary events', () => {
  const activity = () => [node('work', 'activity/normal', 100, 100)];

  it('attaches to an activity, spaced along its edge', () => {
    const result = addBoundaryEvent(activity(), 'work', 'event/boundary_timer', 'b1');

    const attached = result.nodes[1];
    expect(attachedTo(attached)).toBe('work');
    expect(attached.position.y).toBeGreaterThan(100);
  });

  it('spaces a second one clear of the first', () => {
    const one = addBoundaryEvent(activity(), 'work', 'event/boundary_timer', 'b1');
    const two = addBoundaryEvent(one.nodes, 'work', 'event/boundary_message', 'b2');

    expect(two.nodes[2].position.x).toBeGreaterThan(two.nodes[1].position.x);
  });

  it('allows three', () => {
    let result = { nodes: activity() } as { nodes: Node[]; rejected?: string };
    for (let i = 0; i < 3; i += 1) {
      result = addBoundaryEvent(result.nodes, 'work', 'event/boundary_timer', `b${i}`);
    }

    expect(result.rejected).toBeUndefined();
    expect(boundaryCount(result.nodes, 'work')).toBe(3);
  });

  it('refuses a fourth', () => {
    /** An activity ringed with exceptions has stopped communicating. */
    let result = { nodes: activity() } as { nodes: Node[]; rejected?: string };
    for (let i = 0; i < 3; i += 1) {
      result = addBoundaryEvent(result.nodes, 'work', 'event/boundary_timer', `b${i}`);
    }

    const fourth = addBoundaryEvent(result.nodes, 'work', 'event/boundary_timer', 'b4');

    expect(fourth.rejected).toMatch(/at most 3/i);
    expect(boundaryCount(fourth.nodes, 'work')).toBe(3);
  });

  it('refuses to attach to a gateway', () => {
    const result = addBoundaryEvent(
      [node('g', 'gateway/exclusive')],
      'g',
      'event/boundary_error',
      'b'
    );

    expect(result.rejected).toMatch(/only be attached to an activity/i);
  });

  it('toggles the interrupting flag', () => {
    const nodes = [node('b', 'event/boundary_timer', 0, 0, { interrupting: true })];

    const off = toggleInterrupting(nodes, 'b');
    expect(off.nodes[0].data.interrupting).toBe(false);

    expect(toggleInterrupting(off.nodes, 'b').nodes[0].data.interrupting).toBe(true);
  });

  it('refuses to make an error event non-interrupting', () => {
    /** An error is the work having failed; there is no carrying on regardless. */
    const nodes = [node('b', 'event/boundary_error', 0, 0, { interrupting: true })];

    const result = toggleInterrupting(nodes, 'b');

    expect(result.rejected).toMatch(/always interrupts/i);
    expect(result.nodes[0].data.interrupting).toBe(true);
  });
});

describe('inserting on a flow line', () => {
  const line = () => ({
    nodes: [node('a', 'activity/normal', 0, 0), node('b', 'activity/normal', 200, 0)],
    edges: [edge('e1', 'a', 'b', 'Yes')],
  });

  it('splits the line in two around the new element', () => {
    const { nodes, edges } = line();

    const result = insertOnEdge(nodes, edges, 'e1', 'activity/user', 'new', 'Review');

    expect(result.edges).toHaveLength(2);
    expect(result.edges!.map((e) => [e.source, e.target])).toEqual([
      ['a', 'new'],
      ['new', 'b'],
    ]);
  });

  it('places it between the two ends', () => {
    const { nodes, edges } = line();

    const result = insertOnEdge(nodes, edges, 'e1', 'activity/user', 'new', 'Review');

    expect(result.nodes[2].position.x).toBe(100);
  });

  it('keeps the label on the first half', () => {
    /**
     * A flow-line label describes the condition that led out of the source,
     * and inserting something after it has not changed the condition.
     */
    const { nodes, edges } = line();

    const result = insertOnEdge(nodes, edges, 'e1', 'activity/user', 'new', 'Review');

    expect(result.edges![0].label).toBe('Yes');
    expect(result.edges![1].label).toBeUndefined();
  });

  it('refuses when the line is not there', () => {
    const { nodes, edges } = line();

    expect(insertOnEdge(nodes, edges, 'nope', 'activity/user', 'x', '').rejected).toMatch(
      /not on this map/i
    );
  });
});

describe('gateway branches', () => {
  it('arrives with Yes and No already on it', () => {
    /** A gateway with no outgoing paths is a question nobody answers. */
    const nodes = [node('g', 'gateway/exclusive', 100, 100)];

    const result = withGatewayBranches(nodes, [], 'g', (i) => `b${i}`);

    expect(result.edges!.map((e) => e.label)).toEqual([...GATEWAY_BRANCHES]);
    expect(result.edges!.every((e) => e.source === 'g')).toBe(true);
  });

  it('puts the two branches clear of each other', () => {
    const nodes = [node('g', 'gateway/exclusive', 100, 100)];

    const result = withGatewayBranches(nodes, [], 'g', (i) => `b${i}`);

    expect(result.nodes[1].position.y).not.toBe(result.nodes[2].position.y);
  });

  it('lets the labels be rewritten, because not every decision is yes/no', () => {
    const nodes = [node('g', 'gateway/exclusive')];
    const result = withGatewayBranches(nodes, [], 'g', (i) => `b${i}`);

    const relabelled = relabelEdge(result.edges!, result.edges![0].id, '  Under £500  ');

    expect(relabelled[0].label).toBe('Under £500');
  });
});

describe('the one-normal-start rule', () => {
  it('spots a second normal start before the server has to', () => {
    const nodes = [node('s', 'event/start_normal')];

    expect(wouldBreakStartRule(nodes, 'event/start_normal')).toBe(true);
  });

  it('allows a message start alongside one', () => {
    const nodes = [node('s', 'event/start_normal')];

    expect(wouldBreakStartRule(nodes, 'event/start_message')).toBe(false);
  });

  it('allows the first normal start', () => {
    expect(wouldBreakStartRule([], 'event/start_normal')).toBe(false);
  });
});
