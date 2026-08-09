/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const all = vi.fn();
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();

vi.mock('../../services/api', () => ({
  propertiesApi: {
    all: (...a: unknown[]) => all(...a),
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
    remove: (...a: unknown[]) => remove(...a),
  },
}));

const { default: PropertyAdmin } = await import('./PropertyAdmin');

function definition(over: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    key: 'participants',
    label: 'Participants',
    value_type: 'text_list',
    group_name: 'People',
    help_text: 'Who does this work.',
    order_index: 0,
    color: null,
    enumerated: false,
    organization_id: null,
    hidden: false,
    ...over,
  };
}

const CUSTOM = definition({
  id: 'd2',
  key: 'regulatory_impact',
  label: 'Regulatory Impact',
  value_type: 'text',
  group_name: 'Custom',
  help_text: null,
  color: '#c05621',
  enumerated: true,
  organization_id: 'org-1',
});

async function renderLoaded() {
  const view = render(<PropertyAdmin />);
  await waitFor(() => screen.getByText('Participants'));
  return view;
}

beforeEach(() => {
  all.mockReset().mockResolvedValue([definition(), CUSTOM]);
  create.mockReset().mockResolvedValue(CUSTOM);
  update.mockReset().mockResolvedValue(CUSTOM);
  remove.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('PropertyAdmin', () => {
  it('lists every definition, marking the custom ones', async () => {
    await renderLoaded();

    expect(screen.getByText('Participants')).toBeTruthy();
    expect(screen.getByText('Regulatory Impact')).toBeTruthy();
    expect(screen.getByText('custom')).toBeTruthy();
    expect(screen.getByText('enumerated')).toBeTruthy();
  });

  it('only custom definitions can be edited or deleted', async () => {
    await renderLoaded();

    // One custom row: one Edit, one Delete.
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
  });

  it('hides a predefined property org-wide with the switch', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByLabelText('Show Participants'));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('d1', { hidden: true });
    });
    expect(screen.getByText(/no longer asked, org-wide/)).toBeTruthy();
  });

  it('creates a custom property with tooltip, colour and enumerated', async () => {
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('New property'), {
      target: { value: 'Sales Region' },
    });
    fireEvent.change(screen.getByLabelText('Tooltip'), {
      target: { value: 'Where it applies' },
    });
    fireEvent.click(screen.getByLabelText('Colour'));
    fireEvent.click(
      screen.getByLabelText('Enumerated — values restricted to the glossary')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add property' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        label: 'Sales Region',
        value_type: 'text',
        help_text: 'Where it applies',
        color: expect.stringMatching(/^#/),
        enumerated: true,
      });
    });
  });

  it('a number property has no enumerated choice to make', async () => {
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'number' } });

    expect(
      screen.queryByLabelText('Enumerated — values restricted to the glossary')
    ).toBeNull();
  });

  it('reshapes a custom property', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const modal = within(screen.getByRole('dialog'));
    fireEvent.change(modal.getByLabelText('Label'), {
      target: { value: 'Regulation' },
    });
    fireEvent.click(modal.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('d2', {
        label: 'Regulation',
        help_text: null,
        color: '#c05621',
        enumerated: true,
      });
    });
  });

  it('deleting says what it costs, then deletes', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText(/every answer any element has given it goes/i)).toBeTruthy();
    const modal = within(screen.getByRole('dialog'));
    fireEvent.click(modal.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('d2');
    });
  });
});
