import { useState } from 'react';

const KEY = 'redworks.hidePainLabels';

/**
 * Whether the maps label steps with their pain points.
 *
 * Kept in this browser, so the choice holds across processes and visits. When
 * the browser refuses storage it still works, for as long as the page is open.
 */
export function usePainLabels(): [shown: boolean, toggle: () => void] {
  const [shown, setShown] = useState(() => !readHidden());
  const toggle = () => {
    setShown(!shown);
    writeHidden(shown);
  };
  return [shown, toggle];
}

function readHidden(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(KEY, 'true');
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered, which is all that is lost.
  }
}
