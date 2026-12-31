import type { DiscoveryActivity, Problem } from '../services/api';
import type { Outline } from '../utils/outline';

/** A step, saved unless told otherwise, with its id as its handle. */
export function step(
  id: string,
  label: string,
  over: Partial<DiscoveryActivity> = {}
): DiscoveryActivity {
  return { id, local_id: id, label, children: [], ...over };
}

export function phase(id: string, name: string, activities: DiscoveryActivity[]) {
  return { id, local_id: id, name, activities };
}

export function problem(id: string, over: Partial<Problem> = {}): Problem {
  return {
    id,
    title: `Problem ${id}`,
    description: null,
    severity: 'medium',
    frequency: 'occasional',
    priority: 'medium',
    status: 'open',
    ...over,
  };
}

/** Two phases of demand planning, with one step inside another. */
export function demandPlanning(): Outline {
  return {
    milestones: [
      phase('p1', 'Prepare data', [
        step('s1', 'Extract sales history', {
          participant: 'Demand planner',
          systems: ['SAP ECC', 'SAP BW'],
          children: [step('s2', 'Clean sales history', { systems: ['Excel'] })],
        }),
        step('s3', 'Is the data complete?', {
          participant: 'Demand planner',
          data: { no_to: 's2' },
        }),
      ]),
      phase('p2', 'Forecast', [
        step('s4', 'Agree the plan', {
          participant: 'Sales manager',
          systems: ['SAP ECC'],
        }),
      ]),
    ],
    unassigned: [],
  };
}
