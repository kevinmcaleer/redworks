/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const table = vi.fn();
const saveTable = vi.fn();

vi.mock('../../services/api', () => ({
  decisionsApi: {
    table: (...a: unknown[]) => table(...a),
    saveTable: (...a: unknown[]) => saveTable(...a),
  },
}));

const { default: DecisionTableEditor } = await import('./DecisionTableEditor');

const INPUTS = [
  { id: 'in1', label: 'Credit score' },
  { id: 'in2', label: 'History' },
];

function renderEditor() {
  return render(
    <DecisionTableEditor
      mapId="m1"
      nodeId="n1"
      nodeLabel="Risk acceptable?"
      inputs={INPUTS}
      onClose={() => {}}
    />
  );
}

beforeEach(() => {
  table.mockReset().mockResolvedValue({ table: null });
  saveTable.mockReset().mockResolvedValue({ table: {} });
});

afterEach(cleanup);

describe('DecisionTableEditor', () => {
  it('creates consideration columns from the feeding inputs', async () => {
    renderEditor();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Create columns from inputs' })
    );

    expect(screen.getByDisplayValue('Credit score')).toBeTruthy();
    expect(screen.getByDisplayValue('History')).toBeTruthy();
  });

  it('saves rules and the exception rows as one table', async () => {
    renderEditor();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create columns from inputs' })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    fireEvent.change(screen.getByLabelText('Credit score for rule 1'), {
      target: { value: 'high' },
    });
    fireEvent.change(screen.getByLabelText('Conclusion for rule 1'), {
      target: { value: 'acceptable' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add exception' }));
    fireEvent.change(screen.getByLabelText('Conclusion for rule 2'), {
      target: { value: 'refer to underwriter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save table' }));

    await waitFor(() => {
      expect(saveTable).toHaveBeenCalledWith(
        'm1',
        'n1',
        expect.objectContaining({
          rules: [
            expect.objectContaining({
              considerations: { in1: 'high' },
              conclusion: 'acceptable',
              is_exception: false,
            }),
            expect.objectContaining({
              conclusion: 'refer to underwriter',
              is_exception: true,
            }),
          ],
        })
      );
    });
  });

  it('says what the exception rows mean', async () => {
    renderEditor();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create columns from inputs' })
    );

    expect(screen.getByText(/consulted only when no rule above matches/i)).toBeTruthy();
  });

  it('loads an existing table', async () => {
    table.mockResolvedValue({
      table: {
        node_id: 'n1',
        name: 'Risk acceptable?',
        output_name: 'Risk verdict',
        columns: [{ id: 'in1', label: 'Credit score', input_node_id: 'in1' }],
        rules: [
          {
            id: 'r1',
            considerations: { in1: 'low' },
            conclusion: 'unacceptable',
            is_exception: false,
          },
        ],
      },
    });

    renderEditor();

    expect(await screen.findByDisplayValue('Risk verdict')).toBeTruthy();
    expect(screen.getByDisplayValue('unacceptable')).toBeTruthy();
  });
});
