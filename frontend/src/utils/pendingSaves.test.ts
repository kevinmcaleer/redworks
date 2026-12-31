import { describe, expect, it, vi } from 'vitest';
import { savesSettled, SETTLE_LIMIT_MS, trackSave } from './pendingSaves';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('pendingSaves', () => {
  it('has nothing to wait for when nothing is saving', async () => {
    await expect(savesSettled('m')).resolves.toBeUndefined();
  });

  it('waits for a save, and only for that blueprint', async () => {
    const save = deferred();
    void trackSave('m', () => save.promise);
    let settled = false;
    const waiting = savesSettled('m').then(() => {
      settled = true;
    });

    await savesSettled('other');
    expect(settled).toBe(false);

    save.resolve();
    await waiting;
    expect(settled).toBe(true);
  });

  it('waits for a save that another save set off', async () => {
    const second = deferred();
    let settled = false;
    void trackSave('m', async () => {
      void trackSave('m', () => second.promise);
    });
    const waiting = savesSettled('m').then(() => {
      settled = true;
    });

    await new Promise((done) => setTimeout(done, 5));
    expect(settled).toBe(false);

    second.resolve();
    await waiting;
  });

  it('does not hold up loading when a save fails', async () => {
    const failed = trackSave('m', () => Promise.reject(new Error('no')));
    await savesSettled('m');
    await expect(failed).rejects.toThrow('no');
  });

  it('stops waiting for a save that has stalled', async () => {
    vi.useFakeTimers();
    void trackSave('stalled', () => new Promise(() => {}));
    const waiting = savesSettled('stalled');
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS);
    await expect(waiting).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
