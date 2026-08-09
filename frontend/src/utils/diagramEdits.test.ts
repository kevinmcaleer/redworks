import { describe, it, expect } from 'vitest';
import type { Node } from '@xyflow/react';
import {
  assignLaneByDrop,
  assignParticipant,
  knownParticipants,
  laneNames,
  lanesFromNodes,
  togglePin,
} from './diagramEdits';
import { DEFAULT_GRID, laneTop } from './diagramGrid';
import { laneNodeId } from './canvasMapper';

const GRID = DEFAULT_GRID;

function lane(name: string, index: number): Node {
  return {
    id: laneNodeId(name),
    type: 'swimlane',
    position: { x: 0, y: index * GRID.lane_height },
    data: { label: name, color: null, role: null, orderIndex: index },
  };
}

function activity(id: string, participant = '', y = 0): Node {
  return {
    id,
    type: 'activity/normal',
    position: { x: 260, y },
    data: { label: id, participant, pinned: false },
  };
}

function participantOf(nodes: Node[], id: string): unknown {
  return nodes.find((n) => n.id === id)?.data.participant;
}

describe('reading the lanes', () => {
  it('lists them in display order', () => {
    expect(laneNames([activity('a'), lane('Finance', 1), lane('Ops', 0)])).toEqual([
      'Ops',
      'Finance',
    ]);
  });

  it('offers every participant in use for the type-ahead', () => {
    const nodes = [lane('Ops', 0), activity('a', 'Sales'), activity('b', 'Ops')];

    expect(knownParticipants(nodes)).toEqual(['Ops', 'Sales']);
  });

  it('ignores blank participants', () => {
    expect(knownParticipants([activity('a', '  ')])).toEqual([]);
  });
});

describe('dragging into a lane', () => {
  it('rewrites the participant to the lane it landed in', () => {
    /** A lane the user dropped into is a statement about who does the work. */
    const nodes = [lane('Ops', 0), lane('Finance', 1), activity('a', 'Ops')];

    const next = assignLaneByDrop(nodes, 'a', 1);

    expect(participantOf(next, 'a')).toBe('Finance');
  });

  it('records the lane as well as the name', () => {
    const nodes = [lane('Ops', 0), activity('a')];

    const next = assignLaneByDrop(nodes, 'a', 0);

    expect(next.find((n) => n.id === 'a')?.data.swimlaneId).toBe(laneNodeId('Ops'));
  });

  it('does nothing when the lane does not exist', () => {
    const nodes = [lane('Ops', 0), activity('a', 'Ops')];

    expect(assignLaneByDrop(nodes, 'a', 7)).toBe(nodes);
  });
});

describe('typing a participant', () => {
  it('moves the activity into that participant’s existing lane', () => {
    const nodes = [lane('Ops', 0), lane('Finance', 1), activity('a', 'Ops')];

    const { nodes: next } = assignParticipant(nodes, 'a', 'Finance', GRID);

    expect(participantOf(next, 'a')).toBe('Finance');
    expect(next.find((n) => n.id === 'a')?.position.y).toBe(laneTop(1, GRID));
  });

  it('creates a lane for a name nobody has used yet', () => {
    /** The other half of the coupling: naming a participant makes their lane. */
    const nodes = [lane('Ops', 0), activity('a', 'Ops')];

    const { nodes: next } = assignParticipant(nodes, 'a', 'Legal', GRID);

    expect(laneNames(next)).toEqual(['Ops', 'Legal']);
    expect(participantOf(next, 'a')).toBe('Legal');
  });

  it('puts the activity in the lane it just created', () => {
    const nodes = [lane('Ops', 0), activity('a', 'Ops')];

    const { nodes: next, laneId } = assignParticipant(nodes, 'a', 'Legal', GRID);

    expect(next.find((n) => n.id === 'a')?.data.swimlaneId).toBe(laneId);
    expect(next.find((n) => n.id === 'a')?.position.y).toBe(laneTop(1, GRID));
  });

  it('keeps the column, because when it happens has not changed', () => {
    const nodes = [lane('Ops', 0), lane('Legal', 1), activity('a', 'Ops', 0)];
    const before = nodes[2].position.x;

    const { nodes: next } = assignParticipant(nodes, 'a', 'Legal', GRID);

    expect(next.find((n) => n.id === 'a')?.position.x).toBe(before);
  });

  it('trims whitespace rather than creating a lane called "  Ops "', () => {
    const nodes = [lane('Ops', 0), activity('a')];

    const { nodes: next } = assignParticipant(nodes, 'a', '  Ops  ', GRID);

    expect(laneNames(next)).toEqual(['Ops']);
    expect(participantOf(next, 'a')).toBe('Ops');
  });

  it('clearing the participant creates no lane', () => {
    const nodes = [lane('Ops', 0), activity('a', 'Ops')];

    const { nodes: next } = assignParticipant(nodes, 'a', '', GRID);

    expect(laneNames(next)).toEqual(['Ops']);
    expect(participantOf(next, 'a')).toBe('');
  });

  it('round-trips with a drag: naming then dropping back agree', () => {
    const nodes = [lane('Ops', 0), lane('Finance', 1), activity('a', 'Ops')];

    const named = assignParticipant(nodes, 'a', 'Finance', GRID).nodes;
    const dropped = assignLaneByDrop(named, 'a', 0);

    expect(participantOf(dropped, 'a')).toBe('Ops');
  });
});

describe('pinning', () => {
  it('toggles on and off', () => {
    const nodes = [activity('a')];

    const pinned = togglePin(nodes, 'a');
    expect(pinned[0].data.pinned).toBe(true);

    expect(togglePin(pinned, 'a')[0].data.pinned).toBe(false);
  });

  it('leaves everything else alone', () => {
    const nodes = [activity('a'), activity('b')];

    expect(togglePin(nodes, 'a')[1]).toBe(nodes[1]);
  });
});

describe('lanesFromNodes', () => {
  it('renumbers by display order rather than trusting what was stored', () => {
    const records = lanesFromNodes([lane('Finance', 1), lane('Ops', 0)], 'map-1');

    expect(records.map((r) => [r.name, r.order_index])).toEqual([
      ['Ops', 0],
      ['Finance', 1],
    ]);
  });
});
