/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const everySaveSettled = vi.fn();
vi.mock('../utils/pendingSaves', () => ({ everySaveSettled: () => everySaveSettled() }));

class FakeWorker extends EventTarget {
  state = 'installing';
  postMessage = vi.fn();
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn().mockResolvedValue(undefined);
}

let container: EventTarget & { controller: unknown; register: ReturnType<typeof vi.fn> };
let registration: FakeRegistration;
let updates: typeof import('./updates');
let AppNotice: typeof import('./AppNotice').default;

beforeEach(async () => {
  // The module remembers the waiting version, so each test gets its own.
  vi.resetModules();
  everySaveSettled.mockReset().mockResolvedValue(undefined);
  registration = new FakeRegistration();
  container = Object.assign(new EventTarget(), {
    controller: {},
    register: vi.fn().mockResolvedValue(registration),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  updates = await import('./updates');
  AppNotice = (await import('./AppNotice')).default;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

async function findUpdate() {
  await updates.registerServiceWorker();
  const worker = new FakeWorker();
  registration.installing = worker;
  registration.dispatchEvent(new Event('updatefound'));
  act(() => worker.become('installed'));
  return worker;
}

const notice = () => screen.queryByText(/new version of Redworks/);

describe('updates', () => {
  it('says nothing about the first install', async () => {
    container.controller = null;
    render(<AppNotice />);
    await findUpdate();

    expect(notice()).toBeNull();
  });

  it('says when a new version is ready, including one found earlier', async () => {
    registration.waiting = new FakeWorker();
    registration.waiting.state = 'installed';
    render(<AppNotice />);
    await act(() => updates.registerServiceWorker());

    expect(notice()).toBeTruthy();
  });

  it('saves first, then switches, then reloads', async () => {
    const worker = await findUpdate();
    const reload = vi.fn();
    let saved = () => {};
    everySaveSettled.mockReturnValue(new Promise<void>((resolve) => (saved = resolve)));

    const applying = updates.applyUpdate(reload);
    expect(worker.postMessage).not.toHaveBeenCalled();
    saved();
    await applying;
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'skip-waiting' });
    expect(reload).not.toHaveBeenCalled();

    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not reload a window because another one switched', async () => {
    const worker = await findUpdate();
    render(<AppNotice />);
    act(() => worker.become('activated'));
    container.dispatchEvent(new Event('controllerchange'));
    expect(notice()).toBeTruthy();

    const reload = vi.fn();
    await updates.applyUpdate(reload);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('starts the update from the notice', async () => {
    const worker = await findUpdate();
    render(<AppNotice />);
    await act(async () => void fireEvent.click(screen.getByText('Reload')));

    expect(worker.postMessage).toHaveBeenCalled();
    expect(screen.getByText('Reloading…')).toBeTruthy();
  });

  it('looks for a new version when the window comes back into view', async () => {
    registration.update.mockRejectedValue(new Error('offline'));
    await updates.registerServiceWorker();
    document.dispatchEvent(new Event('visibilitychange'));

    expect(registration.update).toHaveBeenCalled();
  });

  it('carries on without a service worker', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    container.register.mockRejectedValue(new Error('blocked'));
    await updates.registerServiceWorker();
    expect(log).toHaveBeenCalled();

    Reflect.deleteProperty(navigator, 'serviceWorker');
    await expect(updates.registerServiceWorker()).resolves.toBeUndefined();
  });
});

describe('going offline', () => {
  it('says so instead of offering a reload, until the network is back', async () => {
    await findUpdate();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<AppNotice />);
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    expect(notice()).toBeNull();

    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/You’re offline/)).toBeNull();
    expect(notice()).toBeTruthy();
  });
});
