/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const getDiscovery = vi.fn();
const analyzeGet = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: {
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    getCanvas: vi.fn(),
  },
  analyzeApi: {
    get: (...a: unknown[]) => analyzeGet(...a),
  },
}));

const { AnalyzeOutline, AnalyzeSidebar } = await import('./AnalyzeMode');

function activity(id: string, label: string) {
  return {
    id,
    local_id: id,
    label,
    description: null,
    participant: null,
    subtype: 'normal',
    linked_map_id: null,
    data: {},
    children: [],
  };
}

const OUTLINE = {
  map_id: 'm1',
  version: 1,
  milestones: [
    {
      id: 'ms1',
      local_id: 'ms1',
      name: 'Ordering',
      color: null,
      activities: [activity('pick', 'Pick stock'), activity('pack', 'Pack order')],
    },
  ],
  unassigned: [],
};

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
    key: 'risk',
    label: 'Risk',
    value_type: 'choice',
    total: null,
    max: null,
    values: [{ node_id: 'pick', value: null, display: 'high' }],
    counts: [{ value: 'high', count: 1 }],
  },
];

beforeEach(() => {
  getDiscovery.mockReset().mockResolvedValue(OUTLINE);
  analyzeGet.mockReset().mockResolvedValue({ attributes: ATTRIBUTES });
});

afterEach(cleanup);

describe('AnalyzeSidebar', () => {
  it('lists every attribute with its total', () => {
    render(
      <AnalyzeSidebar attributes={ATTRIBUTES} selectedKey="cost" onSelect={() => {}} />
    );

    expect(screen.getByText('Cost')).toBeTruthy();
    expect(screen.getByText('350')).toBeTruthy();
    // Unsummable attributes state how many distinct values were said.
    expect(screen.getByText('1 value')).toBeTruthy();
  });

  it('says when there is nothing documented to analyze', () => {
    render(<AnalyzeSidebar attributes={[]} selectedKey={null} onSelect={() => {}} />);

    expect(screen.getByText(/nothing documented to analyze/i)).toBeTruthy();
  });
});

describe('AnalyzeOutline', () => {
  it('annotates exactly the activities holding values', async () => {
    render(<AnalyzeOutline mapId="m1" />);

    await waitFor(() => screen.getByText('Pick stock'));
    // Cost is selected first; pick holds 100, pack holds 250.
    expect(screen.getByText('100')).toBeTruthy();
    expect(screen.getByText('250')).toBeTruthy();
  });

  it('filters the outline down to a chosen property value', async () => {
    render(<AnalyzeOutline mapId="m1" />);
    await waitFor(() => screen.getByText('Pick stock'));

    fireEvent.click(screen.getByText('Risk'));
    fireEvent.change(screen.getByLabelText('Filter by value'), {
      target: { value: 'high' },
    });

    expect(screen.getByText('Pick stock')).toBeTruthy();
    expect(screen.queryByText('Pack order')).toBeNull();
  });

  it('asks for the published version when told to', async () => {
    render(<AnalyzeOutline mapId="m1" published />);

    await waitFor(() => {
      expect(getDiscovery).toHaveBeenCalledWith('m1', true);
      expect(analyzeGet).toHaveBeenCalledWith('m1', true);
    });
  });
});
