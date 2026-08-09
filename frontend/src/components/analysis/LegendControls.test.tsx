/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const forMap = vi.fn();
const templates = vi.fn();
const setForMap = vi.fn();

vi.mock('../../services/api', () => ({
  legendsApi: {
    forMap: (...a: unknown[]) => forMap(...a),
    templates: (...a: unknown[]) => templates(...a),
    setForMap: (...a: unknown[]) => setForMap(...a),
  },
}));

// Offcanvas asks the window about breakpoints; jsdom has no matchMedia.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const { LegendOverlay, LegendPanel } = await import('./LegendControls');

const LEGEND = {
  id: 'l1',
  map_id: 'm1',
  name: 'Cost hotspots',
  entries: [
    { color: '#e53e3e', label: 'Costly' },
    { color: '#38a169', label: 'Lean' },
  ],
};

beforeEach(() => {
  forMap.mockReset().mockResolvedValue(LEGEND);
  templates.mockReset().mockResolvedValue([
    { id: 't1', map_id: null, name: 'House style', entries: [{ color: '#805ad5', label: 'Automated' }] },
  ]);
  setForMap.mockReset().mockResolvedValue(LEGEND);
});

afterEach(cleanup);

describe('LegendOverlay', () => {
  it('explains each colour in place', async () => {
    render(<LegendOverlay mapId="m1" />);

    expect(await screen.findByText('Cost hotspots')).toBeTruthy();
    expect(screen.getByText('Costly')).toBeTruthy();
    expect(screen.getByText('Lean')).toBeTruthy();
  });

  it('renders nothing when the colours are unexplained', async () => {
    forMap.mockResolvedValue(null);

    const { container } = render(<LegendOverlay mapId="m1" />);

    await waitFor(() => expect(forMap).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});

describe('LegendPanel', () => {
  it('edits the meanings and saves them', async () => {
    render(<LegendPanel mapId="m1" onClose={() => {}} />);
    await screen.findByDisplayValue('Cost hotspots');

    fireEvent.change(screen.getByLabelText('Meaning of colour 1'), {
      target: { value: 'Expensive' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save legend' }));

    await waitFor(() => {
      expect(setForMap).toHaveBeenCalledWith('m1', 'Cost hotspots', [
        { color: '#e53e3e', label: 'Expensive' },
        { color: '#38a169', label: 'Lean' },
      ]);
    });
  });

  it('adopts a predefined legend as a starting point', async () => {
    render(<LegendPanel mapId="m1" onClose={() => {}} />);
    await screen.findByDisplayValue('Cost hotspots');

    fireEvent.change(screen.getByLabelText('Start from a predefined legend'), {
      target: { value: 't1' },
    });

    expect(screen.getByDisplayValue('House style')).toBeTruthy();
    expect(screen.getByDisplayValue('Automated')).toBeTruthy();
  });

  it('read-only shows the legend without ways to change it', async () => {
    render(<LegendPanel mapId="m1" readOnly onClose={() => {}} />);
    await screen.findByDisplayValue('Cost hotspots');

    expect(screen.queryByRole('button', { name: 'Save legend' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add colour' })).toBeNull();
  });
});
