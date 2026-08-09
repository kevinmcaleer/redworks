/** @vitest-environment jsdom */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import ProcessOutline from './ProcessOutline';
import DiscoveryMap from './DiscoveryMap';
import type { Outline } from '../../utils/outline';

vi.mock('../../styles/discovery.css', () => ({}));

const OUTLINE: Outline = {
  milestones: [
    {
      local_id: 'm1',
      name: 'Capture',
      activities: [
        { local_id: 'a1', label: 'Take the order', children: [] },
        {
          local_id: 'a2',
          label: 'Check stock',
          children: [{ local_id: 'a3', label: 'Ask the warehouse', children: [] }],
        },
      ],
    },
    { local_id: 'm2', name: 'Fulfil', activities: [] },
  ],
  unassigned: [{ local_id: 'a4', label: 'Drawn on the canvas', children: [] }],
};

/** The panel and the board over one shared model, as the view wires them. */
function Both({ initial = OUTLINE }: { initial?: Outline }) {
  const [outline, setOutline] = useState(initial);
  const [focusId, setFocusId] = useState<string | null>(null);

  return (
    <>
      <ProcessOutline
        outline={outline}
        onChange={setOutline}
        focusId={focusId}
        onFocus={setFocusId}
      />
      <DiscoveryMap
        outline={outline}
        onChange={setOutline}
        focusId={focusId}
        onFocusChange={setFocusId}
      />
    </>
  );
}

function outlineOnly(props: Partial<Parameters<typeof ProcessOutline>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <ProcessOutline
      outline={OUTLINE}
      onChange={onChange}
      focusId={null}
      onFocus={vi.fn()}
      {...props}
    />
  );
  return onChange;
}

afterEach(cleanup);

describe('what the outline shows', () => {
  it('lists every stage and every step, nested', () => {
    outlineOnly();

    expect(screen.getByDisplayValue('Capture')).toBeTruthy();
    expect(screen.getByDisplayValue('Fulfil')).toBeTruthy();
    expect(screen.getByDisplayValue('Take the order')).toBeTruthy();
    expect(screen.getByDisplayValue('Ask the warehouse')).toBeTruthy();
  });

  it('shows unassigned activities too', () => {
    outlineOnly();

    expect(screen.getByDisplayValue('Drawn on the canvas')).toBeTruthy();
  });

  it('says so when there is nothing captured', () => {
    outlineOnly({ outline: { milestones: [], unassigned: [] } });

    expect(screen.getByText(/nothing captured yet/i)).toBeTruthy();
  });
});

describe('editing from the outline', () => {
  it('renames an activity', () => {
    const onChange = outlineOnly();

    fireEvent.change(screen.getByDisplayValue('Take the order'), {
      target: { value: 'Take the call' },
    });

    const next = onChange.mock.calls[0][0] as Outline;
    expect(next.milestones[0].activities[0].label).toBe('Take the call');
  });

  it('renames a stage', () => {
    const onChange = outlineOnly();

    fireEvent.change(screen.getByDisplayValue('Capture'), {
      target: { value: 'Intake' },
    });

    expect((onChange.mock.calls[0][0] as Outline).milestones[0].name).toBe('Intake');
  });

  it('reorders activities', () => {
    const onChange = outlineOnly();

    fireEvent.click(screen.getByRole('button', { name: /move check stock up/i }));

    const next = onChange.mock.calls[0][0] as Outline;
    expect(next.milestones[0].activities.map((a) => a.label)).toEqual([
      'Check stock',
      'Take the order',
    ]);
  });

  it('reorders stages', () => {
    const onChange = outlineOnly();

    fireEvent.click(screen.getByRole('button', { name: /move stage fulfil up/i }));

    expect((onChange.mock.calls[0][0] as Outline).milestones.map((m) => m.name)).toEqual([
      'Fulfil',
      'Capture',
    ]);
  });

  it('refuses to move the first activity up past the top', () => {
    const onChange = outlineOnly();

    fireEvent.click(screen.getByRole('button', { name: /move take the order up/i }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers no move buttons to a viewer', () => {
    outlineOnly({ readOnly: true });

    expect(screen.queryByRole('button', { name: /move/i })).toBeNull();
    expect(screen.getByDisplayValue('Capture')).toHaveProperty('readOnly', true);
  });
});

describe('the panel and the board are one model', () => {
  it('a rename in the outline shows on the board immediately', () => {
    render(<Both />);

    const inOutline = screen.getAllByDisplayValue('Take the order')[0];
    fireEvent.change(inOutline, { target: { value: 'Take the call' } });

    // Two fields, one value: the panel's and the board's.
    expect(screen.getAllByDisplayValue('Take the call')).toHaveLength(2);
    expect(screen.queryByDisplayValue('Take the order')).toBeNull();
  });

  it('a rename on the board shows in the outline immediately', () => {
    render(<Both />);

    const onBoard = screen.getAllByDisplayValue('Check stock')[1];
    fireEvent.change(onBoard, { target: { value: 'Verify stock' } });

    expect(screen.getAllByDisplayValue('Verify stock')).toHaveLength(2);
  });

  it('capturing on the board adds a row to the outline', () => {
    render(<Both />);
    const before = screen.getAllByLabelText(/^Outline entry /i).length;

    fireEvent.keyDown(screen.getAllByDisplayValue('Take the order')[1], {
      key: 'Enter',
    });

    expect(screen.getAllByLabelText(/^Outline entry /i)).toHaveLength(before + 1);
  });

  it('reordering in the outline reorders the board', () => {
    render(<Both />);

    fireEvent.click(screen.getByRole('button', { name: /move check stock up/i }));

    const boardLabels = screen
      .getAllByRole('textbox')
      .filter((input) => (input.getAttribute('aria-label') ?? '').startsWith('Activity '))
      .map((input) => (input as HTMLInputElement).value);
    expect(boardLabels.slice(0, 2)).toEqual(['Check stock', 'Ask the warehouse']);
  });

  it('focusing a row in the outline marks the same activity as current', () => {
    render(<Both />);

    fireEvent.focus(screen.getAllByDisplayValue('Check stock')[0]);

    const row = screen.getAllByDisplayValue('Check stock')[0].closest('.outline-row');
    expect(row?.className).toContain('outline-row-current');
  });
});
