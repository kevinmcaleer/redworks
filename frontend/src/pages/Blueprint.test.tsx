/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// The views have their own tests; here only the shell and the switcher matter.
vi.mock('./DiscoveryView', () => ({ default: () => <div>Discovery view</div> }));
vi.mock('./MapEditor', () => ({ default: () => <div>Diagram view</div> }));
vi.mock('./DocumentationView', () => ({ default: () => <div>Documentation view</div> }));

const get = vi.fn();
vi.mock('../services/api', () => ({
  mapsApi: { get: (...args: unknown[]) => get(...args) },
}));

const { default: Blueprint } = await import('./Blueprint');

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/maps/:mapId" element={<Blueprint />} />
        <Route path="/maps/:mapId/:view" element={<Blueprint />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  get.mockReset().mockResolvedValue({ id: 'map-1', name: 'Customer Onboarding' });
});

afterEach(cleanup);

describe('the blueprint shell', () => {
  it('names the process', async () => {
    renderAt('/maps/map-1');

    expect(await screen.findByText('Customer Onboarding')).toBeTruthy();
  });

  it('opens the Discovery Map when the address names no view', async () => {
    /** Capture comes before drawing, so that is where a blueprint starts. */
    renderAt('/maps/map-1');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
  });

  it.each([
    ['discovery', 'Discovery view'],
    ['diagram', 'Diagram view'],
    ['documentation', 'Documentation view'],
  ])('shows the %s view when the address names it', async (view, expected) => {
    renderAt(`/maps/map-1/${view}`);

    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it('falls back to the Discovery Map for a view nobody has heard of', async () => {
    renderAt('/maps/map-1/wibble');

    expect(await screen.findByText('Discovery view')).toBeTruthy();
  });

  it('switches views without leaving the blueprint', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('tab', { name: /process diagram/i }));

    expect(await screen.findByText('Diagram view')).toBeTruthy();
    expect(screen.getByText('Customer Onboarding')).toBeTruthy();
  });

  it('offers all three views', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    expect(screen.getByRole('tab', { name: /discovery map/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /process diagram/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /documentation/i })).toBeTruthy();
  });

  it('reports a blueprint it cannot load', async () => {
    get.mockRejectedValue(new Error('Process map not found'));

    renderAt('/maps/missing');

    expect(await screen.findByText('Process map not found')).toBeTruthy();
  });

  it('loads the blueprint once, not once per view switch', async () => {
    renderAt('/maps/map-1');
    await screen.findByText('Discovery view');

    fireEvent.click(screen.getByRole('tab', { name: /documentation/i }));
    await screen.findByText('Documentation view');

    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });
});
