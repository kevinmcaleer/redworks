import { describe, it, expect } from 'vitest';
import {
  accumulate,
  expandSubprocesses,
  extendPath,
  inferPath,
  prunePath,
  switchBranch,
} from './playbackPath';
import type { AnalyzeAttribute, MapEdge, MapNode } from '../services/api';

function edge(source: string, target: string): MapEdge {
  return {
    id: `${source}-${target}`,
    map_id: 'm1',
    source_node_id: source,
    target_node_id: target,
    label: null,
    edge_type: 'default',
    waypoints: [],
    source_handle: null,
    target_handle: null,
    created_at: '',
    updated_at: '',
  };
}

/**
 * start → gateway → (yes → pack → ship) | (no → reject → ship)
 */
const EDGES = [
  edge('start', 'gateway'),
  edge('gateway', 'yes'),
  edge('gateway', 'no'),
  edge('yes', 'pack'),
  edge('pack', 'ship'),
  edge('no', 'reject'),
  edge('reject', 'ship'),
];

describe('inferPath', () => {
  it('finds the most direct route between start and end', () => {
    expect(inferPath(EDGES, 'start', 'ship')).toEqual([
      'start',
      'gateway',
      'yes',
      'pack',
      'ship',
    ]);
  });

  it('says so when no route exists that way', () => {
    expect(inferPath(EDGES, 'ship', 'start')).toBeNull();
  });
});

describe('extendPath', () => {
  it('starts anywhere and walks only along edges', () => {
    expect(extendPath([], 'start', EDGES)).toEqual(['start']);
    expect(extendPath(['start'], 'gateway', EDGES)).toEqual(['start', 'gateway']);
    // 'pack' is not connected to 'gateway' directly.
    expect(extendPath(['start', 'gateway'], 'pack', EDGES)).toBeNull();
  });

  it('never visits the same element twice', () => {
    expect(extendPath(['start', 'gateway'], 'start', EDGES)).toBeNull();
  });
});

describe('switchBranch', () => {
  it('re-infers the downstream path through the chosen branch', () => {
    const happy = ['start', 'gateway', 'yes', 'pack', 'ship'];

    const switched = switchBranch(happy, 'gateway', 'no', EDGES);

    expect(switched).toEqual(['start', 'gateway', 'no', 'reject', 'ship']);
  });

  it('refuses a branch no edge offers', () => {
    const happy = ['start', 'gateway', 'yes', 'pack', 'ship'];

    expect(switchBranch(happy, 'gateway', 'pack', EDGES)).toBeNull();
  });
});

describe('prunePath', () => {
  it('removes the element and keeps the order', () => {
    expect(prunePath(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
});

describe('expandSubprocesses', () => {
  it('descends into a subprocess, children in outline order', () => {
    const nodes = [
      { id: 'pack', parent_node_id: null, order_index: 0 },
      { id: 'fold', parent_node_id: 'pack', order_index: 1 },
      { id: 'tape', parent_node_id: 'pack', order_index: 0 },
    ] as unknown as MapNode[];

    expect(expandSubprocesses(['pack', 'ship'], nodes)).toEqual([
      'pack',
      'tape',
      'fold',
      'ship',
    ]);
  });
});

describe('accumulate', () => {
  const ATTRIBUTES = [
    {
      key: 'cost',
      label: 'Cost',
      value_type: 'number',
      total: 350,
      max: 250,
      values: [
        { node_id: 'pick', value: 100, display: null },
        { node_id: 'pack', value: 250, display: null },
      ],
      counts: null,
    },
    {
      key: 'cycle_time',
      label: 'Cycle Time',
      value_type: 'duration',
      total: 35,
      max: 30,
      values: [
        { node_id: 'pick', value: 30, display: null },
        { node_id: 'pack', value: 5, display: null },
      ],
      counts: null,
    },
    {
      key: 'risk',
      label: 'Risk',
      value_type: 'choice',
      total: null,
      max: null,
      values: [{ node_id: 'pick', value: null, display: 'high' }],
      counts: [{ value: 'high', count: 1 }],
    },
  ] as AnalyzeAttribute[];

  it('equals the sum of the stepped activities, exactly', () => {
    const afterPick = accumulate(['pick'], ATTRIBUTES);
    expect(afterPick.find((t) => t.key === 'cost')?.total).toBe(100);
    expect(afterPick.find((t) => t.key === 'cycle_time')?.total).toBe(30);

    const afterBoth = accumulate(['pick', 'pack'], ATTRIBUTES);
    expect(afterBoth.find((t) => t.key === 'cost')?.total).toBe(100 + 250);
    expect(afterBoth.find((t) => t.key === 'cycle_time')?.total).toBe(30 + 5);
  });

  it('never counts an element the run has not reached', () => {
    expect(accumulate([], ATTRIBUTES)).toEqual([]);
  });

  it('leaves unsummable attributes out of the running totals', () => {
    const totals = accumulate(['pick'], ATTRIBUTES);
    expect(totals.find((t) => t.key === 'risk')).toBeUndefined();
  });
});
