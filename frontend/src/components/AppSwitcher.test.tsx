/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AppSwitcher from './AppSwitcher';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Switch app' }));

describe('AppSwitcher', () => {
  it('fetches nothing until it is opened', () => {
    render(<AppSwitcher />);
    expect(fetchMock).not.toHaveBeenCalled();

    open();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('links to live tools, with other sites in a new tab', () => {
    render(<AppSwitcher />);
    open();

    const puddle = screen.getByText('Puddle').closest('a');
    expect(puddle?.getAttribute('href')).toBe('https://puddle.kevspowertools.com/');
    expect(puddle?.getAttribute('target')).toBeNull();
    expect(screen.getByText('NoodlePlanner').closest('a')?.getAttribute('target')).toBe('_blank');
  });

  it('marks Redworks as the current app and does not link tools that are not open', () => {
    render(<AppSwitcher />);
    open();

    expect(screen.getByText('Redworks').closest('[aria-current="true"]')).toBeTruthy();
    expect(screen.getByText('Redworks').closest('a')).toBeNull();
    expect(screen.getByText('Wellyboot BI').closest('a')).toBeNull();
  });

  it('shows the shared list once it arrives', async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        apps: [{ id: 'new', name: 'New tool', url: 'https://new.kevspowertools.com/' }],
      })
    );
    render(<AppSwitcher />);
    open();

    expect(await screen.findByText('New tool')).toBeTruthy();
    expect(screen.queryByText('Puddle')).toBeNull();
  });
});
