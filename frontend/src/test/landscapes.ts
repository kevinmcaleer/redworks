import type { Landscape } from '../services/api';

const process = (id: string, name: string, area_id: string | null, steps = 2) => ({
  id,
  name,
  area_id,
  parent_map_id: null,
  steps,
  roles: 1,
  pain_points: 0,
  systems: [],
});

/** Acme Co: Finance holding three processes, Purchasing holding one. */
export function acme(over: Partial<Landscape> = {}): Landscape {
  return {
    organization_name: 'Acme Co',
    can_add: true,
    areas: [
      { id: 'fin', parent_id: null, name: 'Finance', can_add: true, can_manage: true },
      {
        id: 'pur',
        parent_id: null,
        name: 'Purchasing',
        can_add: true,
        can_manage: true,
      },
    ],
    processes: [
      process('map-1', 'Accounts payable', 'fin', 4),
      process('pay', 'Payment run', 'fin'),
      process('exp', 'Expenses', 'fin', 1),
      process('po', 'Purchase to order', 'pur'),
    ],
    links: [
      { id: 'l1', from_map_id: 'po', to_map_id: 'map-1', what: 'Goods receipt' },
      { id: 'l2', from_map_id: 'map-1', to_map_id: 'pay', what: null },
    ],
    ...over,
  };
}
