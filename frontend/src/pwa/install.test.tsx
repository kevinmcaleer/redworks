/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InstallMenuItem from './InstallMenuItem';
import { listenForInstall } from './install';

listenForInstall();
afterEach(cleanup);

function offer() {
  const prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' });
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  act(() => void window.dispatchEvent(event));
  return { event, prompt };
}

describe('installing', () => {
  it('offers nothing until the browser can install', () => {
    render(<InstallMenuItem />);
    expect(screen.queryByText('Install Redworks')).toBeNull();
  });

  it('holds the browser’s prompt until it is chosen, and uses it once', async () => {
    render(<InstallMenuItem />);
    const { event, prompt } = offer();
    expect(event.defaultPrevented).toBe(true);
    expect(prompt).not.toHaveBeenCalled();

    await act(async () => void fireEvent.click(screen.getByText('Install Redworks')));

    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByText('Install Redworks')).toBeNull();
  });

  it('goes away when Redworks is installed from the browser instead', () => {
    render(<InstallMenuItem />);
    offer();
    act(() => void window.dispatchEvent(new Event('appinstalled')));

    expect(screen.queryByText('Install Redworks')).toBeNull();
  });
});
