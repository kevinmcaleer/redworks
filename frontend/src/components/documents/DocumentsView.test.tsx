/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { documentRecord, documentStep as said, register } from '../../test/documents';
import { acme } from '../../test/landscapes';
import { buildTree } from '../../utils/landscape';

const getDocuments = vi.fn();
const updateDocument = vi.fn();
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/api')>()),
  documentsApi: {
    get: (...a: unknown[]) => getDocuments(...a),
    update: (...a: unknown[]) => updateDocument(...a),
  },
  catalogueApi: {
    list: () => Promise.resolve([{ name: 'PM' }, { name: 'Finance' }]),
  },
}));

const { default: DocumentsView } = await import('./DocumentsView');

const landscape = acme();
const plan = documentRecord();
const log = documentRecord({ id: 'log', name: 'Risk log' });
const steps = [
  said('create', 'PM', { label: 'Plan it' }),
  said('approve', 'Board', { map_id: 'pay' }),
  said('create', 'PMO', { document_id: 'log', map_id: 'pay' }),
];

async function open(props: Partial<React.ComponentProps<typeof DocumentsView>> = {}) {
  render(
    <MemoryRouter>
      <DocumentsView
        areaId="fin"
        name="Finance"
        landscape={landscape}
        tree={buildTree(landscape)}
        {...props}
      />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.queryByLabelText('Loading the documents')).toBeNull());
}

const row = (name: string) => screen.getByRole('link', { name }).closest('tr')!;

beforeEach(() => {
  vi.resetAllMocks();
  getDocuments.mockResolvedValue(register([plan, log], steps));
});
afterEach(cleanup);

describe('the matrix', () => {
  it('says who does what in each process, and opens the step', async () => {
    await open();

    expect(screen.getAllByRole('columnheader').map((head) => head.textContent)).toEqual([
      'Document', 'Accounts payable', 'Payment run', 'Expenses',
    ]);
    const line = within(row('Project plan')).getByRole('link', { name: 'PM creates' });
    expect(line.getAttribute('href')).toBe('/maps/map-1/map?step=create-PM');
    expect(line.title).toBe('Plan it, in Finance / Accounts payable');
  });

  it('shows only what needs a look, and everything again', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '1 needs a look' }));
    expect(screen.queryByRole('link', { name: 'Project plan' })).toBeNull();
    expect(screen.getByText('Nobody is accountable')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show all documents' }));
    expect(screen.getByRole('link', { name: 'Project plan' })).toBeTruthy();
  });

  it('reads one process by phase, as the version being looked at', async () => {
    await open({ mapId: 'map-1', published: true });
    expect(getDocuments).toHaveBeenCalledWith({ mapId: 'map-1', published: true });
    expect(screen.getByRole('columnheader', { name: 'Prepare' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Risk log' })).toBeNull();
  });

  it('says how to start when there is nothing yet', async () => {
    getDocuments.mockResolvedValue(register([plan], []));
    await open();
    expect(screen.getByText('No documents here yet')).toBeTruthy();
  });

  it('says so when it cannot load', async () => {
    getDocuments.mockRejectedValue(new Error('No connection'));
    await open();
    expect(await screen.findByText('No connection')).toBeTruthy();
  });

  it('downloads what is shown', async () => {
    const made: Blob[] = [];
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => (made.push(blob), 'blob:x'),
      revokeObjectURL: vi.fn(),
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Export for Excel' }));
    fireEvent.click(screen.getByRole('button', { name: 'By role (RACI)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export for Excel' }));

    expect(click).toHaveBeenCalledTimes(2);
    expect(await made[0].text()).toContain('"Project plan","PM creates","Board approves"');
    expect(await made[1].text()).toContain('"Project plan","R","A",""');
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe('the RACI', () => {
  it('says why, and lets a role be added that no step speaks for', async () => {
    updateDocument.mockResolvedValue({
      ...plan,
      roles: [{ role: 'PMO', part: 'informed' }],
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'By role (RACI)' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Project plan, PM: Creates or updates it in Plan it' }),
    );
    expect(screen.queryByLabelText('How PM is involved')).toBeNull();

    fireEvent.change(screen.getByLabelText('How PMO is involved'), {
      target: { value: 'informed' },
    });

    expect(updateDocument).toHaveBeenCalledWith('plan', {
      roles: [{ role: 'PMO', part: 'informed' }],
    });
    expect(
      await screen.findByRole('button', { name: 'Project plan, PMO: Added by hand' }),
    ).toBeTruthy();
  });

  it('offers the roles that have no column', async () => {
    updateDocument.mockRejectedValue(new Error('Not allowed'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'By role (RACI)' }));
    fireEvent.click(screen.getByRole('button', { name: /^Risk log, PMO/ }));
    fireEvent.change(await screen.findByLabelText('Tell somebody else about it'), {
      target: { value: 'Finance' },
    });

    expect(updateDocument).toHaveBeenCalledWith('log', {
      roles: [{ role: 'Finance', part: 'informed' }],
    });
    expect(await screen.findByText('Not allowed')).toBeTruthy();
  });

  it('only explains itself to somebody who cannot change it', async () => {
    getDocuments.mockResolvedValue(register([plan, log], steps, [], { can_edit: false }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'By role (RACI)' }));
    fireEvent.click(screen.getByRole('button', { name: /^Project plan, PMO/ }));
    expect(screen.queryByLabelText('How PMO is involved')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Who is involved')).toBeNull();
  });
});
