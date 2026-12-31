import { useSyncExternalStore } from 'react';
import { everySaveSettled } from '../utils/pendingSaves';

/**
 * Registers the service worker and notices when a newer Redworks is ready.
 * This window moves to it only when its user asks: a reload nobody chose would
 * land in the middle of somebody's edit.
 */
let ready: ServiceWorker | null = null;
const listeners = new Set<() => void>();

function announce(worker: ServiceWorker): void {
  ready = worker;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function watch(worker: ServiceWorker | null): void {
  // With nothing in control yet this is the first install, not an update.
  if (!worker || !navigator.serviceWorker.controller) return;
  const check = () => {
    if (worker.state === 'installed') announce(worker);
  };
  check();
  worker.addEventListener('statechange', check);
}

export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js');
    watch(registration.waiting ?? registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
    // An installed app can stay open for days, so look again on each return.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      registration.update().catch(() => {
        // Offline, or mid-deploy. The next return looks again.
      });
    });
  } catch (err) {
    // Redworks works without it; it just cannot be opened offline.
    console.error('Could not register the service worker', err);
  }
}

/** Finishes any save, then reloads this window into the new version. */
export async function applyUpdate(reload = () => window.location.reload()): Promise<void> {
  await everySaveSettled();
  // Another window may have switched already, leaving only the reload.
  if (ready?.state !== 'installed') {
    reload();
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => reload(), {
    once: true,
  });
  ready.postMessage({ type: 'skip-waiting' });
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(subscribe, () => ready !== null);
}
