/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ContextMenu from './ContextMenu';
import { fitOnScreen } from '../../utils/fitOnScreen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ContextMenu', () => {
  it('opens where it was asked to when there is room', () => {
    expect(fitOnScreen(300, 200, 900)).toBe(300);
  });

  it('moves back from an edge it would cross', () => {
    expect(fitOnScreen(700, 600, 900)).toBe(292);
  });

  it('starts at the top when it is taller than the window', () => {
    expect(fitOnScreen(700, 1200, 900)).toBe(8);
  });

  it('is drawn at the corrected place', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);

    render(
      <ContextMenu
        at={{ x: 40, y: window.innerHeight - 10 }}
        actions={[{ label: 'Edit details…', onSelect: () => {} }]}
        onClose={() => {}}
      />
    );

    const menu = screen.getByRole('menu');
    expect(menu.style.top).toBe(`${window.innerHeight - 608}px`);
    expect(menu.style.left).toBe('40px');
  });
});
