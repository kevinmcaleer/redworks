/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const importBpmn = vi.fn();

vi.mock('../../services/api', () => ({
  exportsApi: {
    importBpmn: (...a: unknown[]) => importBpmn(...a),
  },
}));

const { default: ImportBpmn } = await import('./ImportBpmn');

function pickFile() {
  const input = screen.getByLabelText('BPMN file') as HTMLInputElement;
  const file = new File(['<definitions/>'], 'claims.bpmn', {
    type: 'application/xml',
  });
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => {
  importBpmn.mockReset().mockResolvedValue({
    map_id: 'm-new',
    name: 'Claims handling',
    report: ['an event gateway became a normal activity'],
  });
});

afterEach(cleanup);

describe('ImportBpmn', () => {
  it('imports into the selected space and shows the normalization report', async () => {
    render(
      <MemoryRouter>
        <ImportBpmn spaceId="s1" />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Import BPMN' }));
    pickFile();

    expect(await screen.findByText('Imported: Claims handling')).toBeTruthy();
    expect(
      screen.getByText('an event gateway became a normal activity')
    ).toBeTruthy();
    expect(importBpmn).toHaveBeenCalledWith(expect.any(File), 's1');
  });

  it('a clean import says so instead of showing an empty list', async () => {
    importBpmn.mockResolvedValue({ map_id: 'm-new', name: 'Tidy', report: [] });
    render(
      <MemoryRouter>
        <ImportBpmn spaceId={null} />
      </MemoryRouter>
    );

    pickFile();

    expect(await screen.findByText(/nothing needed normalizing/i)).toBeTruthy();
  });

  it('a refused file surfaces the reason', async () => {
    importBpmn.mockRejectedValue(new Error('No BPMN process found in the file.'));
    render(
      <MemoryRouter>
        <ImportBpmn spaceId={null} />
      </MemoryRouter>
    );

    pickFile();

    await waitFor(() => {
      expect(screen.getByText('No BPMN process found in the file.')).toBeTruthy();
    });
  });
});
