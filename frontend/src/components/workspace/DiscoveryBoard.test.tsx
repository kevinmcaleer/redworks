// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DiscoveryBoard from './DiscoveryBoard';

afterEach(cleanup);

it('keeps the full name of a phase to hand when the heading cuts it short', () => {
  const name = 'Agree the demand plan with sales, finance and the supply team';
  render(
    <DiscoveryBoard
      phases={[{ id: 'p1', name, loose: false, steps: [] }]}
      pains={[]}
      selectedId={null}
      highlight={null}
      onHighlight={vi.fn()}
      onOpenStep={vi.fn()}
    />
  );

  expect(screen.getByRole('heading', { name }).title).toBe(name);
});
