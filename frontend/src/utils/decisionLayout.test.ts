import { describe, it, expect } from 'vitest';
import { layoutDecisionTree } from './decisionLayout';
import type { MapEdge, MapNode } from '../services/api';

function node(id: string, subtype: 'decision' | 'input'): MapNode {
  return {
    id,
    kind: 'decision',
    subtype,
    order_index: 0,
  } as unknown as MapNode;
}

function edge(source: string, target: string): MapEdge {
  return { id: `${source}-${target}`, source_node_id: source, target_node_id: target } as MapEdge;
}

describe('layoutDecisionTree', () => {
  const nodes = [
    node('root', 'decision'),
    node('sub1', 'decision'),
    node('sub2', 'decision'),
    node('in1', 'input'),
    node('in2', 'input'),
    node('in3', 'input'),
  ];
  const edges = [
    edge('sub1', 'root'),
    edge('sub2', 'root'),
    edge('in1', 'sub1'),
    edge('in2', 'sub1'),
    edge('in3', 'sub2'),
  ];

  it('is top-down: root above subs, inputs beneath everything', () => {
    const placed = new Map(layoutDecisionTree(nodes, edges).map((p) => [p.id, p]));

    const root = placed.get('root')!;
    const sub = placed.get('sub1')!;
    const input = placed.get('in1')!;
    expect(root.y).toBeLessThan(sub.y);
    expect(sub.y).toBeLessThan(input.y);
    expect(placed.get('sub2')!.y).toBe(sub.y);
  });

  it('spreads siblings apart rather than stacking them', () => {
    const placed = new Map(layoutDecisionTree(nodes, edges).map((p) => [p.id, p]));

    expect(placed.get('sub1')!.x).not.toBe(placed.get('sub2')!.x);
    expect(placed.get('in1')!.x).not.toBe(placed.get('in2')!.x);
  });

  it('groups inputs under the decision they feed', () => {
    const placed = new Map(layoutDecisionTree(nodes, edges).map((p) => [p.id, p]));

    const sub1 = placed.get('sub1')!.x;
    const sub2 = placed.get('sub2')!.x;
    const in3 = placed.get('in3')!.x;
    // in3 feeds sub2, so it sits nearer sub2 than sub1.
    expect(Math.abs(in3 - sub2)).toBeLessThan(Math.abs(in3 - sub1));
  });

  it('places every element exactly once', () => {
    const placed = layoutDecisionTree(nodes, edges);
    expect(placed.map((p) => p.id).sort()).toEqual(
      ['in1', 'in2', 'in3', 'root', 'sub1', 'sub2']
    );
  });
});
