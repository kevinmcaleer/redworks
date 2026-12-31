import { describe, expect, it } from 'vitest';
import { phase, step } from '../test/outlines';
import { addParsedSteps } from './addParsedSteps';
import { parseSteps } from './parseSteps';

describe('reading a pasted list', () => {
  it('reads phases, steps, roles and systems', () => {
    expect(
      parseSteps('Prepare:\n\nExtract history, Planner, SAP ECC + SAP BW\nClean history')
    ).toEqual([
      {
        name: 'Prepare',
        steps: [
          { label: 'Extract history', role: 'Planner', systems: ['SAP ECC', 'SAP BW'] },
          { label: 'Clean history', role: '', systems: [] },
        ],
      },
    ]);
  });

  it('reads spreadsheet cells, keeping the commas inside them', () => {
    expect(parseSteps('Check price, stock\tBuyer\tSAP')[0].steps[0]).toEqual({
      label: 'Check price, stock',
      role: 'Buyer',
      systems: ['SAP'],
    });
  });

  it('keeps steps above the first phase, and skips a line with no step', () => {
    const phases = parseSteps('First\n, Planner\nLater:');

    expect(phases.map((entry) => entry.name)).toEqual([null, 'Later']);
    expect(phases[0].steps).toHaveLength(1);
  });
});

describe('adding it to the process', () => {
  const nameFor = (_kind: string, spoken: string) =>
    spoken === 'apo' ? 'SAP APO' : spoken;

  it('takes the place of the blank rows, using the names on the list', () => {
    const blank = { milestones: [phase('p', '', [step('s', '')])], unassigned: [] };

    const { milestones } = addParsedSteps(
      blank,
      parseSteps('Plan:\nForecast, Planner, apo + SAP APO'),
      nameFor
    );

    expect(milestones).toHaveLength(1);
    expect(milestones[0].name).toBe('Plan');
    expect(milestones[0].activities[0]).toMatchObject({
      label: 'Forecast',
      participant: 'Planner',
      systems: ['SAP APO'],
    });
  });

  it('adds steps with no phase of their own to the last one', () => {
    const outline = { milestones: [phase('p', 'Plan', [step('s', 'One')])], unassigned: [] };

    const { milestones } = addParsedSteps(outline, parseSteps('Two\nThree'), nameFor);

    expect(milestones).toHaveLength(1);
    expect(milestones[0].activities.map((a) => a.label)).toEqual(['One', 'Two', 'Three']);
  });

  it('makes an unnamed phase when there is none', () => {
    const { milestones } = addParsedSteps(
      { milestones: [], unassigned: [] },
      parseSteps('Two'),
      nameFor
    );

    expect(milestones[0].name).toBe('');
  });
});
