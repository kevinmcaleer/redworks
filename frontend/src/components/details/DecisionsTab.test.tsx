/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const taskLinks = vi.fn();
const setTaskLinks = vi.fn();
const listMaps = vi.fn();

vi.mock('../../services/api', () => ({
  decisionsApi: {
    taskLinks: (...a: unknown[]) => taskLinks(...a),
    setTaskLinks: (...a: unknown[]) => setTaskLinks(...a),
  },
  mapsApi: {
    list: (...a: unknown[]) => listMaps(...a),
  },
}));

const { default: DecisionsTab } = await import('./DecisionsTab');

function renderTab(readOnly = false) {
  return render(
    <MemoryRouter>
      <DecisionsTab mapId="m1" nodeId="task1" readOnly={readOnly} />
    </MemoryRouter>
  );
}

beforeEach(() => {
  taskLinks.mockReset().mockResolvedValue([
    { map_id: 'd1', name: 'Credit decision' },
  ]);
  setTaskLinks.mockReset().mockResolvedValue([
    { map_id: 'd1', name: 'Credit decision' },
    { map_id: 'd2', name: 'Pricing decision' },
  ]);
  listMaps.mockReset().mockResolvedValue([
    { id: 'd1', name: 'Credit decision', artifact_type: 'decision' },
    { id: 'd2', name: 'Pricing decision', artifact_type: 'decision' },
    { id: 'p1', name: 'A mere process', artifact_type: 'process' },
  ]);
});

afterEach(cleanup);

describe('DecisionsTab', () => {
  it('lists the linked decisions as navigation', async () => {
    renderTab();

    const link = await screen.findByRole('link', { name: 'Credit decision' });
    expect(link.getAttribute('href')).toBe('/maps/d1');
  });

  it('offers only decision artifacts to link, never processes', async () => {
    renderTab();
    await screen.findByRole('link', { name: 'Credit decision' });

    const picker = screen.getByLabelText('Link a decision');
    const options = [...picker.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('Pricing decision');
    expect(options).not.toContain('A mere process');
    expect(options).not.toContain('Credit decision'); // already linked
  });

  it('links another decision', async () => {
    renderTab();
    await screen.findByRole('link', { name: 'Credit decision' });

    fireEvent.change(screen.getByLabelText('Link a decision'), {
      target: { value: 'd2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));

    await waitFor(() => {
      expect(setTaskLinks).toHaveBeenCalledWith('m1', 'task1', ['d1', 'd2']);
    });
  });

  it('read-only shows the links without ways to change them', async () => {
    renderTab(true);
    await screen.findByRole('link', { name: 'Credit decision' });

    expect(screen.queryByLabelText('Link a decision')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Unlink Credit decision' })).toBeNull();
  });
});
