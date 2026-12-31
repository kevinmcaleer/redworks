import { useSyncExternalStore } from 'react';

/**
 * Chromium's offer to install the app. It is held back when it arrives and
 * shown when someone chooses Install, so it never interrupts. Safari and
 * Firefox send no such event, and people install from the browser's own menu.
 */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

let held: InstallPrompt | null = null;
const listeners = new Set<() => void>();

function hold(prompt: InstallPrompt | null): void {
  held = prompt;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Call once, before the app renders: the event can arrive at any time. */
export function listenForInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    hold(event as InstallPrompt);
  });
  window.addEventListener('appinstalled', () => hold(null));
}

/** Opens the browser's install dialog. Each offer can be used only once. */
export async function install(): Promise<void> {
  const prompt = held;
  hold(null);
  await prompt?.prompt();
}

export function useInstallable(): boolean {
  return useSyncExternalStore(subscribe, () => held !== null);
}
