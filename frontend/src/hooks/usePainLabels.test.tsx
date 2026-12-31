/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { usePainLabels } from './usePainLabels';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const toggle = (hook: { current: ReturnType<typeof usePainLabels> }) =>
  act(() => hook.current[1]());

describe('usePainLabels', () => {
  it('shows them until told otherwise, and remembers', () => {
    const first = renderHook(usePainLabels).result;
    expect(first.current[0]).toBe(true);
    toggle(first);
    expect(first.current[0]).toBe(false);

    const next = renderHook(usePainLabels).result;
    expect(next.current[0]).toBe(false);
    toggle(next);
    expect(renderHook(usePainLabels).result.current[0]).toBe(true);
  });

  it('still works when the browser refuses storage', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, clear: vi.fn() });
    const { result } = renderHook(usePainLabels);
    toggle(result);
    expect(result.current[0]).toBe(false);
  });
});
