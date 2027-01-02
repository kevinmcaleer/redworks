/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const remove = vi.fn();
const list = vi.fn();
const getCallers = vi.fn();
vi.mock('../../services/api', () => ({
  mapsApi: {
    delete: (...a: unknown[]) => remove(...a),
    list: (...a: unknown[]) => list(...a),
    getCallers: (...a: unknown[]) => getCallers(...a),
  },
}));

const { default: DeleteProcess } = await import('./DeleteProcess');

const onClose = vi.fn();
const onDeleted = vi.fn();
const open = () =>
  render(
    <DeleteProcess
      process={{ id: 'ap', name: 'Accounts payable' }}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );

beforeEach(() => {
  vi.resetAllMocks();
  list.mockResolvedValue([]);
  getCallers.mockResolvedValue([]);
  remove.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('deleting a process', () => {
  it('names what is kept', async () => {
    list.mockResolvedValue([
      { id: 'below', name: 'Match invoice', parent_map_id: 'ap' },
      { id: 'next', name: 'Accounts payable, future', current_state_id: 'ap' },
      { id: 'other', name: 'Expenses', parent_map_id: null },
    ]);
    getCallers.mockResolvedValue([
      { map_id: 'm', map_name: 'Procure to pay', node_id: 'n', node_label: 'Pay' },
      { map_id: 'm2', map_name: 'Month end', node_id: 'n2', node_label: null },
    ]);
    open();

    expect(
      await screen.findByText(
        'Kept, as processes of their own: Match invoice, Accounts payable, future.'
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Kept, but with no map below them: Pay (in Procure to pay), a step in Month end.'
      )
    ).toBeTruthy();
  });

  it('still deletes when that cannot be read', async () => {
    list.mockRejectedValue(new Error('offline'));
    getCallers.mockRejectedValue(new Error('offline'));
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(remove).toHaveBeenCalledWith('ap');
  });

  it('stays open and says why when it is refused', async () => {
    remove.mockRejectedValue(new Error('Editing here needs a privilege'));
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Editing here needs a privilege')).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('deletes nothing on Cancel', () => {
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
