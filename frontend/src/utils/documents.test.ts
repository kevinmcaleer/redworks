import { describe, expect, it } from 'vitest';
import { acme } from '../test/landscapes';
import { documentRecord as record, documentStep as said, register } from '../test/documents';
import {
  areaShape,
  emptyStage,
  gapSummary,
  involvementOf,
  placeOf,
  processShape,
  rolesIn,
  sheetsIn,
  sheetsOf,
  stageState,
  stepPath,
  toCsv,
  withAccountable,
  withPart,
} from './documents';
import { buildTree, inFlowOrder, TOP } from './landscape';

const landscape = acme();
const tree = buildTree(landscape);
const sheets = (...args: Parameters<typeof register>) =>
  sheetsOf(register(...args), tree, landscape);
const titles = (...args: Parameters<typeof register>) =>
  sheets(...args)[0].gaps.map((gap) => gap.title);

describe('the order work happens in', () => {
  it('puts what hands over before what picks it up, and leaves the rest alone', () => {
    // Purchasing is listed after Finance, and hands over to it.
    expect(inFlowOrder(tree, landscape)).toEqual([
      TOP, 'pur', 'po', 'fin', 'map-1', 'pay', 'exp',
    ]);
  });

  it('falls back to the given order in a loop', () => {
    const loop = acme({
      links: [
        { id: 'a', from_map_id: 'map-1', to_map_id: 'pay', what: null },
        { id: 'b', from_map_id: 'pay', to_map_id: 'map-1', what: null },
      ],
    });
    expect(inFlowOrder(buildTree(loop), loop, 'fin')).toEqual([
      'fin', 'exp', 'map-1', 'pay',
    ]);
  });

  it('reads a document across processes in that order', () => {
    const [sheet] = sheets([record()], [
      said('approve', 'Board', { map_id: 'pay' }),
      said('create', 'PM', { map_id: 'po' }),
    ]);
    expect(sheet.steps.map((step) => step.action)).toEqual(['create', 'approve']);
  });

  it('puts a future state where the process it replaces is', () => {
    const found = register([record()], [
      said('approve', 'Board', { map_id: 'pay' }),
      said('create', 'PM', { map_id: 'future' }),
    ]);
    const [sheet] = sheetsOf(found, tree, landscape, {
      mapId: 'future',
      insteadOf: 'map-1',
    });
    expect(sheet.steps.map((step) => step.map_id)).toEqual(['future', 'pay']);
  });
});

describe('what a life cycle is missing', () => {
  it('asks nothing of a document no step touches', () => {
    expect(titles([record({ needs_approval: true })], [])).toEqual([]);
  });

  it('is complete when every stage it needs has a step', () => {
    expect(
      titles(
        [record({ needs_approval: true, ending: 'archive_then_destroy' })],
        [
          said('create', 'PM'),
          said('approve', 'Board'),
          said('archive', 'PMO'),
          said('destroy', 'PMO'),
        ],
      ),
    ).toEqual([]);
  });

  it('names each stage that has no step', () => {
    expect(
      titles(
        [record({ needs_approval: true, ending: 'archive_then_destroy' })],
        [said('use', 'PM')],
      ),
    ).toEqual([
      'Nobody creates it',
      'Nobody approves it',
      'Nobody archives it',
      'Nobody destroys it',
      'Nobody is accountable',
    ]);
  });

  it('notices a change after the last approval, until it is approved again', () => {
    const steps = [
      said('create', 'PM'),
      said('approve', 'Board'),
      said('update', 'PM', { label: 'Change the plan' }),
    ];
    const [sheet] = sheets([record()], steps);
    expect(sheet.gaps.map((gap) => gap.title)).toEqual(['Changed after approval']);
    expect(sheet.gaps[0].advice).toContain('“Change the plan”');
    expect(stageState(sheet, 'approve')).toBe('missing');
    expect(sheet.isRevised).toBe(true);
    expect(titles([record()], [...steps, said('approve', 'Board')])).toEqual([]);
  });

  it('does not flag an end nobody has decided on', () => {
    const [sheet] = sheets([record()], [said('create', 'PM'), said('approve', 'Board')]);
    expect(stageState(sheet, 'archive')).toBe('none');
    expect(stageState(sheet, 'create')).toBe('done');
    expect(emptyStage(sheet.record, 'archive')).toBe('Not decided yet');
    expect(gapSummary(sheet)).toBe('');
  });

  it('sums up', () => {
    const [one] = sheets([record()], [said('create', 'PM')]);
    const [two] = sheets([record()], [said('use', 'PM')]);
    expect(gapSummary(one)).toBe('Nobody is accountable');
    expect(gapSummary(two)).toBe('Nobody creates it + 1 more');
  });
});

describe('the RACI', () => {
  const steps = [
    said('create', 'PM'),
    said('review', 'PMO'),
    said('approve', 'Sponsor'),
    said('approve', 'Board'),
    said('use', 'Team'),
    said('archive', 'Records'),
  ];
  const letters = (role: string, over = {}) =>
    involvementOf(sheets([record(over)], steps)[0], role)
      .letters.map(({ letter, byHand }) => letter + (byHand ? '*' : ''))
      .join('');

  it.each([
    ['PM', 'R'],
    ['pmo ', 'C'],
    ['Board', 'A'],
    ['Sponsor', 'C'],
    ['Team', 'I'],
    ['Records', ''],
  ])('%s is %s', (role, expected) => expect(letters(role)).toBe(expected));

  it('lets somebody be named accountable instead', () => {
    const roles = [{ role: 'PM', part: 'accountable' as const }];
    expect(letters('PM', { roles })).toBe('RA*');
    expect(letters('Board', { roles })).toBe('C');
  });

  it('adds a role by hand only where no step speaks for it', () => {
    const roles = [
      { role: 'Finance', part: 'informed' as const },
      { role: 'PM', part: 'consulted' as const },
    ];
    expect(letters('Finance', { roles })).toBe('I*');
    expect(letters('PM', { roles })).toBe('R');
  });

  it('has a column for each role with a part, and none for the rest', () => {
    expect(rolesIn(sheets([record()], steps))).toEqual([
      'PM', 'PMO', 'Sponsor', 'Board', 'Team',
    ]);
  });

  it('keeps one accountable role, and one part for each', () => {
    const parts = [
      { role: 'PM', part: 'accountable' as const },
      { role: 'Team', part: 'informed' as const },
    ];
    expect(withAccountable(parts, 'Team')).toEqual([{ role: 'Team', part: 'accountable' }]);
    expect(withAccountable(parts, '')).toEqual([parts[1]]);
    expect(withPart(parts, 'team', null)).toEqual([parts[0]]);
  });
});

describe('the matrix', () => {
  it('has the areas of the organisation across the top', () => {
    const shape = areaShape(tree, landscape, TOP);
    expect(shape.label).toBe('By area');
    expect(shape.columns.map((column) => column.name)).toEqual(['Purchasing', 'Finance']);
    expect(shape.columns[1].holds(said('use', 'PM', { map_id: 'pay' }))).toBe(true);
  });

  it('has the processes of an area with no areas in it', () => {
    const shape = areaShape(tree, landscape, 'fin');
    expect(shape.label).toBe('By process');
    expect(shape.columns).toHaveLength(3);
  });

  it('has the phases of a process, and a place for steps in none', () => {
    const found = register([record()], [said('use', 'PM', { phase_id: null })], [
      { id: 'p1', map_id: 'map-1', name: '' },
      { id: 'p9', map_id: 'pay', name: 'Elsewhere' },
    ]);
    expect(processShape(found, 'map-1').columns.map((column) => column.name)).toEqual([
      'Phase 1', 'Not in a phase',
    ]);
  });

  it('lists only the documents touched there, as they turn up', () => {
    const found = sheets(
      [record({ id: 'a' }), record({ id: 'b' }), record({ id: 'c' })],
      [
        said('create', 'PM', { document_id: 'a', map_id: 'pay' }),
        said('create', 'PM', { document_id: 'b', map_id: 'map-1' }),
        said('create', 'PM', { document_id: 'c', map_id: 'po' }),
      ],
    );
    const { columns } = areaShape(tree, landscape, 'fin');
    expect(sheetsIn(found, columns).map(({ record: { id } }) => id)).toEqual(['b', 'a']);
  });
});

it('says where a step is, and links to it', () => {
  const step = said('use', 'PM', { map_id: 'pay', node_id: 'n 1' });
  expect(placeOf(tree, step)).toBe('Finance / Payment run');
  expect(stepPath(step)).toBe('/maps/pay/map?step=n%201');
});

it('writes a file that a spreadsheet cannot mistake for formulas', () => {
  expect(toCsv([['A "b"', '=1+1']])).toBe('\ufeff"A ""b""","\'=1+1"');
});
