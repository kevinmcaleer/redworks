import { describe, expect, it } from 'vitest';
import type { Landscape } from '../services/api';
import {
  areasIn,
  BLOCK_WIDTH,
  buildTree,
  handoversOf,
  layoutArea,
  outlineOf,
  pathTo,
  placeBeside,
  plural,
  sumsOf,
  TOP,
  whereIs,
  within,
} from './landscape';

const process = (id: string, area_id: string | null, more = {}) => ({
  id,
  name: id,
  area_id,
  parent_map_id: null,
  steps: 3,
  roles: 2,
  pain_points: 1,
  systems: [],
  ...more,
});
const area = (id: string, parent_id: string | null = null) => ({
  id,
  parent_id,
  name: id,
  can_add: true,
  can_manage: true,
});
const link = (from_map_id: string, to_map_id: string, what: string | null = null) => ({
  id: `${from_map_id}>${to_map_id}`,
  from_map_id,
  to_map_id,
  what,
});

/** Purchasing, Sales and HR hand over to Finance; IT is on its own. */
const acme: Landscape = {
  organization_name: 'Acme Co',
  can_add: true,
  areas: [area('Finance'), area('HR'), area('IT'), area('Purchasing'), area('Sales')],
  processes: [
    process('Raise a purchase order', 'Purchasing'),
    process('Order to invoice', 'Sales'),
    process('Accounts payable', 'Finance', { pain_points: 2 }),
    process('3-way match', 'Finance', { parent_map_id: 'Accounts payable' }),
    process('Accounts receivable', 'Finance'),
    process('Payment run', 'Finance'),
    process('Month-end close', 'Finance'),
    process('Run payroll', 'HR'),
  ],
  links: [
    link('Raise a purchase order', 'Accounts payable', 'Purchase order'),
    link('Accounts payable', 'Payment run', 'Approved invoices'),
    link('Payment run', 'Month-end close', 'Payments posted'),
    link('Accounts receivable', 'Month-end close', 'Receipts posted'),
    link('Order to invoice', 'Accounts receivable', 'Customer invoice'),
    link('Run payroll', 'Month-end close', 'Payroll journal'),
  ],
};
const tree = buildTree(acme);

describe('the tree', () => {
  it('puts the level below a step under its process, not beside it', () => {
    expect(tree.get('Finance')!.children).toEqual([
      'Accounts payable',
      'Accounts receivable',
      'Payment run',
      'Month-end close',
    ]);
    expect(tree.get('Accounts payable')!.children).toEqual(['3-way match']);
  });

  it('knows the way down to anything', () => {
    expect(pathTo(tree, '3-way match').map((place) => place.name)).toEqual([
      'Acme Co',
      'Finance',
      'Accounts payable',
      '3-way match',
    ]);
    expect(whereIs(tree, 'Payment run')).toBe('Acme Co / Finance');
    expect(pathTo(tree, 'nowhere')).toEqual([]);
  });

  it('keeps what has lost its area or its parent at the top', () => {
    const lost = buildTree({
      ...acme,
      areas: [area('Orphan', 'gone')],
      processes: [process('Stray', 'gone'), process('Self', null, { parent_map_id: 'Self' })],
      links: [],
    });
    expect(lost.get(TOP)!.children).toEqual(['Orphan', 'Stray', 'Self']);
  });

  it('reads out in order, areas before what is in them', () => {
    expect(
      outlineOf(tree)
        .slice(0, 4)
        .map(({ place, depth }) => [place.name, depth])
    ).toEqual([
      ['Acme Co', 0],
      ['Finance', 1],
      ['Accounts payable', 2],
      ['3-way match', 3],
    ]);
    expect(within(tree, 'Purchasing')).toEqual(['Purchasing', 'Raise a purchase order']);
  });
});

describe('sums', () => {
  it('adds up everything under a place', () => {
    expect(sumsOf(tree, acme, 'Finance')).toEqual({ processes: 5, steps: 15, painPoints: 6 });
    expect(sumsOf(tree, acme, 'IT')).toEqual({ processes: 0, steps: 0, painPoints: 0 });
  });

  it('says nothing of steps to somebody who is not shown them', () => {
    const viewer = { ...acme, processes: [process('A', null, { steps: null, pain_points: null })] };
    expect(sumsOf(buildTree(viewer), viewer, TOP)).toEqual({
      processes: 1,
      steps: null,
      painPoints: null,
    });
  });

  it('counts in words', () => {
    expect([plural(1, 'step'), plural(2, 'step'), plural(2, 'process')]).toEqual([
      '1 step',
      '2 steps',
      '2 processes',
    ]);
  });
});

describe('hand-overs of a process', () => {
  it('finds both ends from one row', () => {
    const { incoming, outgoing } = handoversOf(acme, 'Payment run');
    expect(incoming.map((each) => [each.otherName, each.link.what])).toEqual([
      ['Accounts payable', 'Approved invoices'],
    ]);
    expect(outgoing.map((each) => each.otherName)).toEqual(['Month-end close']);
  });

  it('leaves out a hand-over whose other end cannot be seen', () => {
    const hidden = { ...acme, links: [link('Payment run', 'somewhere hidden')] };
    expect(handoversOf(hidden, 'Payment run').outgoing).toEqual([]);
  });
});

describe('the map of an area', () => {
  it('rolls hand-overs up to the blocks their processes are in', () => {
    const top = layoutArea(tree, acme, TOP);
    const at = Object.fromEntries(top.blocks.map((block) => [block.name, block]));

    expect(top.labels.map((label) => label.text).sort()).toEqual([
      'Customer invoice',
      'Payroll journal',
      'Purchase order',
    ]);
    // Whoever hands over is to the left of whoever picks it up.
    expect(at.Finance.x).toBeGreaterThan(at.Purchasing.x + BLOCK_WIDTH);
    expect(at.Sales.x).toBe(at.Purchasing.x);
    // What is linked to nothing goes underneath, under its own heading.
    expect(at.IT.y).toBeGreaterThan(at.HR.y);
    expect(top.looseHeadingY).not.toBeNull();
    expect(at.Finance.sums.processes).toBe(5);
  });

  it('names what comes from and goes beyond the area', () => {
    const finance = layoutArea(tree, acme, 'Finance');
    const at = Object.fromEntries(finance.blocks.map((block) => [block.name, block]));

    expect(at['Accounts payable'].beyond).toEqual(['From Purchasing']);
    expect(at['Month-end close'].beyond).toEqual(['From HR']);
    expect(at['Payment run'].x).toBeGreaterThan(at['Accounts payable'].x);
    expect(at['Month-end close'].x).toBeGreaterThan(at['Payment run'].x);
    expect(finance.looseHeadingY).toBeNull();
    expect(layoutArea(tree, acme, 'Purchasing').blocks[0].beyond).toEqual(['To Finance']);
  });

  it('draws one arrow for several hand-overs between the same two blocks', () => {
    const twice = {
      ...acme,
      links: [
        link('Raise a purchase order', 'Accounts payable', 'Purchase order'),
        link('Raise a purchase order', 'Payment run', 'Deposit request'),
      ],
    };
    const top = layoutArea(buildTree(twice), twice, TOP);
    expect(top.labels).toHaveLength(1);
    expect(top.labels[0].text).toBe('Purchase order, Deposit request');
  });

  it('survives two blocks that hand over to each other', () => {
    const loop = {
      ...acme,
      areas: [],
      processes: [process('A', null), process('B', null)],
      links: [link('A', 'B', 'Order'), link('B', 'A', 'Invoice')],
    };
    const top = layoutArea(buildTree(loop), loop, TOP);
    const xs = top.blocks.map((block) => block.x);
    expect(new Set(xs).size).toBe(2);
    expect(top.labels).toHaveLength(2);
  });

  it('wraps what is unlinked into rows, and leaves room to add to an empty area', () => {
    const many = {
      ...acme,
      areas: [],
      links: [],
      processes: ['A', 'B', 'C', 'D', 'E'].map((id) => process(id, null)),
    };
    const top = layoutArea(buildTree(many), many, TOP);
    expect(top.blocks[4].y).toBeGreaterThan(top.blocks[0].y);
    expect(top.blocks[4].x).toBe(top.blocks[0].x);

    const empty = layoutArea(tree, acme, 'IT');
    expect(empty.blocks).toEqual([]);
    expect(empty.add).toEqual({ x: 32, y: 36 });
  });
});

describe('the order of areas', () => {
  it('lists only the areas directly inside a place', () => {
    const tree = buildTree({ ...acme, areas: [...acme.areas, area('Tax', 'Finance')] });

    expect(areasIn(tree, TOP)).toEqual(['Finance', 'HR', 'IT', 'Purchasing', 'Sales']);
    expect(areasIn(tree, 'Finance')).toEqual(['Tax']);
  });

  it('puts one area before or after another', () => {
    const order = ['a', 'b', 'c'];

    expect(placeBeside(order, 'c', { besideId: 'a', after: false })).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(placeBeside(order, 'a', { besideId: 'b', after: true })).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(placeBeside(order, 'b', { besideId: 'b', after: true })).toEqual(order);
  });
});
