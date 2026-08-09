/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  alignParallelFlows,
  clippedCount,
  clipboardSize,
  copySelection,
  dockEdge,
  isAnnotation,
  newAnnotation,
  numberActivities,
  pasteOnEdge,
  readClipboard,
  resizeNamesToFit,
  setCustomNumber,
  withNumbers,
  writeNote,
  MIN_WIDTH,
} from './powerEditing';

function node(id: string, type = 'activity/normal', over: Partial<Node> = {}): Node {
  return { id, type, position: { x: 0, y: 0 }, data: { label: id }, ...over };
}

function edge(id: string, source: string, target: string, over: Partial<Edge> = {}): Edge {
  return { id, source, target, ...over };
}

const numbersOf = (nodes: Node[], edges: Edge[]) =>
  numberActivities(nodes, edges).map((n) => `${n.nodeId}=${n.number}`);

// ------------------------------------------------------------- numbering

describe('activity numbering', () => {
  it('numbers nothing on an empty diagram', () => {
    expect(numberActivities([], [])).toEqual([]);
  });

  it('numbers in flow order, not creation order', () => {
    /** A number says where in the *process* something is. */
    const start = node('s', 'event/start_normal');
    const nodes = [start, node('b'), node('a')];
    const edges = [edge('e1', 's', 'a'), edge('e2', 'a', 'b')];

    expect(numbersOf(nodes, edges)).toEqual(['a=1', 'b=2']);
  });

  it('skips gateways, events and annotations', () => {
    /** A gateway is a question; an event is a moment; a note is neither. */
    const nodes = [
      node('s', 'event/start_normal'),
      node('g', 'gateway/exclusive'),
      node('n', 'annotation/text'),
      node('a'),
    ];

    expect(numberActivities(nodes, [edge('e', 's', 'a')]).map((n) => n.nodeId)).toEqual([
      'a',
    ]);
  });

  it('lets a custom number win', () => {
    const nodes = [node('a', 'activity/normal', { data: { customNumber: '3a' } })];

    expect(numberActivities(nodes, [])[0]).toMatchObject({ number: '3a', custom: true });
  });

  it('leaves no hole in the derived sequence around a custom one', () => {
    const start = node('s', 'event/start_normal');
    const nodes = [
      start,
      node('a'),
      node('b', 'activity/normal', { data: { customNumber: '2.1' } }),
      node('c'),
    ];
    const edges = [edge('e1', 's', 'a'), edge('e2', 'a', 'b'), edge('e3', 'b', 'c')];

    expect(numbersOf(nodes, edges)).toEqual(['a=1', 'b=2.1', 'c=2']);
  });

  it('flags two elements claiming the same number', () => {
    /** A clash is the modeller's decision; renumbering would make it for them. */
    const nodes = [
      node('a', 'activity/normal', { data: { customNumber: '4' } }),
      node('b', 'activity/normal', { data: { customNumber: '4' } }),
    ];

    expect(numberActivities(nodes, []).every((n) => n.duplicate)).toBe(true);
  });

  it('flags a custom number clashing with a derived one', () => {
    const nodes = [node('a'), node('b', 'activity/normal', { data: { customNumber: '1' } })];

    expect(numberActivities(nodes, []).filter((n) => n.duplicate)).toHaveLength(2);
  });

  it('numbers work the flow never reaches', () => {
    const nodes = [node('s', 'event/start_normal'), node('a'), node('stranded')];

    expect(numbersOf(nodes, [edge('e', 's', 'a')])).toEqual(['a=1', 'stranded=2']);
  });

  it('does not hang on a loop in the flow', () => {
    const nodes = [node('s', 'event/start_normal'), node('a'), node('b')];
    const edges = [edge('e1', 's', 'a'), edge('e2', 'a', 'b'), edge('e3', 'b', 'a')];

    expect(numbersOf(nodes, edges)).toEqual(['a=1', 'b=2']);
  });

  it('writes the numbers onto the nodes when they are shown', () => {
    const numbered = withNumbers([node('a')], [], true);

    expect(numbered[0].data).toMatchObject({ number: '1', numberClash: false });
  });

  it('clears them again when they are hidden', () => {
    const shown = withNumbers([node('a')], [], true);

    expect(withNumbers(shown, [], false)[0].data.number).toBeUndefined();
  });

  it('sets and clears a custom number', () => {
    const set = setCustomNumber([node('a')], 'a', '  3a  ');
    expect(set[0].data.customNumber).toBe('3a');

    expect(setCustomNumber(set, 'a', '  ')[0].data.customNumber).toBeUndefined();
  });
});

// -------------------------------------------------------- copy and paste

describe('copy and paste', () => {
  beforeEach(() => sessionStorage.clear());

  const selection = () => [
    node('a', 'activity/normal', { selected: true, position: { x: 0, y: 0 } }),
    node('b', 'activity/normal', { selected: true, position: { x: 100, y: 0 } }),
    node('outside'),
  ];

  it('copies the selected elements only', () => {
    const clipboard = copySelection(selection(), []);

    expect(clipboard.nodes.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('keeps only edges wholly inside the selection', () => {
    /** One end outside describes a relationship to something not being copied. */
    const edges = [edge('inner', 'a', 'b'), edge('leaving', 'b', 'outside')];

    const clipboard = copySelection(selection(), edges);

    expect(clipboard.edges.map((e) => e.id)).toEqual(['inner']);
  });

  it('survives being read back, so it can be pasted in another blueprint', () => {
    copySelection(selection(), [edge('inner', 'a', 'b')]);

    const restored = readClipboard();

    expect(clipboardSize(restored)).toBe(2);
    expect(restored!.edges).toHaveLength(1);
  });

  it('reports an empty clipboard as empty rather than throwing', () => {
    expect(readClipboard()).toBeNull();
    expect(clipboardSize(null)).toBe(0);
  });

  it('splices a pasted fragment into a flow line', () => {
    const clipboard = copySelection(selection(), [edge('inner', 'a', 'b')]);
    const nodes = [node('x', 'activity/normal'), node('y', 'activity/normal', { position: { x: 400, y: 0 } })];
    const edges = [edge('e1', 'x', 'y')];

    const result = pasteOnEdge(nodes, edges, 'e1', clipboard, (id) => `copy-${id}`);

    expect(result.rejected).toBeUndefined();
    expect(result.nodes.map((n) => n.id)).toEqual(['x', 'y', 'copy-a', 'copy-b']);
    const pairs = result.edges.map((e) => [e.source, e.target]);
    expect(pairs).toContainEqual(['x', 'copy-a']);
    expect(pairs).toContainEqual(['copy-a', 'copy-b']);
    expect(pairs).toContainEqual(['copy-b', 'y']);
  });

  it('keeps every property of what was copied', () => {
    /** A paste that dropped properties would be a paste of the shapes only. */
    const source = [
      node('a', 'activity/user', {
        selected: true,
        data: { label: 'Review', participant: 'Legal', loop: 'simple', customNumber: '3a' },
      }),
    ];
    const clipboard = copySelection(source, []);
    const nodes = [node('x'), node('y')];

    const result = pasteOnEdge(nodes, [edge('e1', 'x', 'y')], 'e1', clipboard, (id) => `c-${id}`);

    const pasted = result.nodes.find((n) => n.id === 'c-a')!;
    expect(pasted.type).toBe('activity/user');
    expect(pasted.data).toMatchObject({
      label: 'Review',
      participant: 'Legal',
      loop: 'simple',
      customNumber: '3a',
    });
  });

  it('keeps the fragment in the shape it was copied in', () => {
    const clipboard = copySelection(selection(), [edge('inner', 'a', 'b')]);
    const nodes = [node('x'), node('y', 'activity/normal', { position: { x: 400, y: 0 } })];

    const result = pasteOnEdge(nodes, [edge('e1', 'x', 'y')], 'e1', clipboard, (id) => `c-${id}`);

    const [a, b] = ['c-a', 'c-b'].map((id) => result.nodes.find((n) => n.id === id)!);
    expect(b.position.x - a.position.x).toBe(100);
  });

  it('carries an attachment that was copied along with its activity', () => {
    const source = [
      node('work', 'activity/normal', { selected: true }),
      node('note', 'annotation/text', {
        selected: true,
        data: { label: 'Careful', attachedToNodeId: 'work' },
      }),
    ];
    const clipboard = copySelection(source, []);

    const result = pasteOnEdge(
      [node('x'), node('y')],
      [edge('e1', 'x', 'y')],
      'e1',
      clipboard,
      (id) => `c-${id}`
    );

    expect(result.nodes.find((n) => n.id === 'c-note')!.data.attachedToNodeId).toBe('c-work');
  });

  it('drops an attachment to something that was not copied', () => {
    const source = [
      node('note', 'annotation/text', {
        selected: true,
        data: { label: 'Careful', attachedToNodeId: 'left-behind' },
      }),
    ];
    const clipboard = copySelection(source, []);

    const result = pasteOnEdge(
      [node('x'), node('y')],
      [edge('e1', 'x', 'y')],
      'e1',
      clipboard,
      (id) => `c-${id}`
    );

    expect(result.nodes.find((n) => n.id === 'c-note')!.data.attachedToNodeId).toBeUndefined();
  });

  it('refuses to paste nothing', () => {
    const result = pasteOnEdge(
      [node('x'), node('y')],
      [edge('e1', 'x', 'y')],
      'e1',
      { nodes: [], edges: [] },
      (id) => id
    );

    expect(result.rejected).toMatch(/nothing has been copied/i);
  });

  it('refuses a flow line that is not there', () => {
    const clipboard = copySelection(selection(), []);

    expect(pasteOnEdge([], [], 'nope', clipboard, (id) => id).rejected).toMatch(
      /not on this map/i
    );
  });
});

// -------------------------------------------------------- docking points

describe('docking points', () => {
  it('moves one end of a line to another point', () => {
    const result = dockEdge([edge('e1', 'a', 'b')], 'e1', 'source', 'top');

    expect(result[0].sourceHandle).toBe('top');
    expect(result[0].targetHandle).toBeUndefined();
  });

  it('moves the other end independently', () => {
    const once = dockEdge([edge('e1', 'a', 'b')], 'e1', 'source', 'top');

    expect(dockEdge(once, 'e1', 'target', 'bottom')[0]).toMatchObject({
      sourceHandle: 'top',
      targetHandle: 'bottom',
    });
  });

  it('leaves other lines alone', () => {
    const edges = [edge('e1', 'a', 'b'), edge('e2', 'a', 'b')];

    expect(dockEdge(edges, 'e1', 'source', 'top')[1]).toBe(edges[1]);
  });
});

describe('align parallel flows', () => {
  it('straightens a fanned pair onto the same docking points', () => {
    const edges = [
      edge('e1', 'a', 'b', { sourceHandle: 'right', targetHandle: 'left' }),
      edge('e2', 'a', 'b', { sourceHandle: 'bottom', targetHandle: 'top' }),
    ];

    const aligned = alignParallelFlows(edges);

    expect(aligned[1].sourceHandle).toBe('right');
    expect(aligned[1].targetHandle).toBe('left');
  });

  it('takes the first line as the intended docking', () => {
    const edges = [
      edge('e1', 'a', 'b', { sourceHandle: 'top', targetHandle: 'bottom' }),
      edge('e2', 'a', 'b'),
    ];

    expect(alignParallelFlows(edges)[1]).toMatchObject({
      sourceHandle: 'top',
      targetHandle: 'bottom',
    });
  });

  it('leaves a lone line alone', () => {
    const edges = [edge('e1', 'a', 'b', { sourceHandle: 'bottom' })];

    expect(alignParallelFlows(edges)[0]).toBe(edges[0]);
  });

  it('does not align lines that merely share one end', () => {
    /** Two lines leaving the same element for different places are not parallel. */
    const edges = [
      edge('e1', 'a', 'b', { sourceHandle: 'right' }),
      edge('e2', 'a', 'c', { sourceHandle: 'bottom' }),
    ];

    expect(alignParallelFlows(edges)[1].sourceHandle).toBe('bottom');
  });
});

// ----------------------------------------------------------- annotations

describe('annotations', () => {
  it('makes a free-floating note', () => {
    const note = newAnnotation('n1', { x: 10, y: 20 });

    expect(isAnnotation(note)).toBe(true);
    expect(note.data.attachedToNodeId).toBeUndefined();
    expect(note.position).toEqual({ x: 10, y: 20 });
  });

  it('makes one attached to an activity', () => {
    const note = newAnnotation('n1', { x: 0, y: 0 }, 'work');

    expect(note.data.attachedToNodeId).toBe('work');
  });

  it('is not mistaken for a process element', () => {
    expect(isAnnotation(node('a'))).toBe(false);
  });

  it('takes text, trimmed', () => {
    const notes = writeNote([newAnnotation('n1', { x: 0, y: 0 })], 'n1', '  Manual for now  ');

    expect(notes[0].data.label).toBe('Manual for now');
  });

  it('can be emptied back to the placeholder', () => {
    const written = writeNote([newAnnotation('n1', { x: 0, y: 0 })], 'n1', 'something');

    expect(writeNote(written, 'n1', '')[0].data.label).toBe('');
  });

  it('leaves the other elements alone', () => {
    const notes = writeNote([newAnnotation('n1', { x: 0, y: 0 }), node('a')], 'n1', 'text');

    expect(notes[1]).toEqual(node('a'));
  });
});

// -------------------------------------------------------- resize to fit

describe('resize all item names to fit', () => {
  it('widens an element whose label is clipped', () => {
    const long = node('a', 'activity/normal', {
      data: { label: 'Confirm the customer purchase order and credit limit' },
      width: MIN_WIDTH,
    });

    const [resized] = resizeNamesToFit([long]);

    expect(resized.width!).toBeGreaterThan(MIN_WIDTH);
  });

  it('leaves an element whose label already fits', () => {
    const short = node('a', 'activity/normal', { data: { label: 'Pick' }, width: MIN_WIDTH });

    expect(resizeNamesToFit([short])[0]).toBe(short);
  });

  it('never narrows, because the grid is what keeps a diagram legible', () => {
    const wide = node('a', 'activity/normal', { data: { label: 'Pick' }, width: 400 });

    expect(resizeNamesToFit([wide])[0].width).toBe(400);
  });

  it('ignores an element with no label', () => {
    const blank = node('a', 'activity/normal', { data: {}, width: MIN_WIDTH });

    expect(resizeNamesToFit([blank])[0]).toBe(blank);
  });

  it('counts how many are clipped, so the action can say what it did', () => {
    const nodes = [
      node('a', 'activity/normal', { data: { label: 'x'.repeat(60) }, width: MIN_WIDTH }),
      node('b', 'activity/normal', { data: { label: 'Pick' }, width: MIN_WIDTH }),
    ];

    expect(clippedCount(nodes)).toBe(1);
    expect(clippedCount(resizeNamesToFit(nodes))).toBe(0);
  });
});
