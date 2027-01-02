/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { documentRecord, documentStep as said, register } from '../test/documents';
import { acme } from '../test/landscapes';
import { demandPlanning } from '../test/outlines';

const getDocuments = vi.fn();
const updateDocument = vi.fn();
const rename = vi.fn();
const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  documentsApi: {
    get: (...a: unknown[]) => getDocuments(...a),
    update: (...a: unknown[]) => updateDocument(...a),
  },
  landscapeApi: { get: () => Promise.resolve(acme()) },
  catalogueApi: {
    list: () => Promise.resolve([{ name: 'PM' }, { name: 'Sponsor' }]),
    update: (...a: unknown[]) => rename(...a),
  },
  mapsApi: {
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
  },
}));

const { default: DocumentPage } = await import('./DocumentPage');

const plan = documentRecord({ ending: 'archive_then_destroy' });
const steps = [
  said('create', 'PM', { label: 'Plan it', status: 'Draft' }),
  said('approve', 'Board', { label: 'Approve it' }),
  said('archive', null, { label: '' }),
];

async function open(id = 'plan') {
  render(
    <MemoryRouter initialEntries={[`/documents/${id}`]}>
      <Routes>
        <Route path="/documents/:documentId" element={<DocumentPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.queryByLabelText('Loading')).toBeNull());
}

beforeEach(() => {
  vi.resetAllMocks();
  getDocuments.mockResolvedValue(register([plan], steps));
  updateDocument.mockResolvedValue(plan);
  getDiscovery.mockResolvedValue({ version: 7, ...demandPlanning() });
});
afterEach(cleanup);

describe('the life cycle', () => {
  it('shows each stage with its step, and the one that is missing', async () => {
    await open();
    expect(screen.getByText('1 missing step')).toBeTruthy();
    expect(screen.getByText('No step destroys it')).toBeTruthy();
    expect(screen.getByText('No review step')).toBeTruthy();
    expect(screen.getByText('1. Plan it').closest('a')!.getAttribute('href')).toBe(
      '/maps/map-1/map?step=create-PM',
    );
  });

  it('gives the missing part to a step of any process', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a step' }));
    fireEvent.change(screen.getByLabelText('Which process?'), {
      target: { value: 'pay' },
    });
    await screen.findByRole('option', { name: 'Agree the plan' });
    fireEvent.change(screen.getByLabelText('Which step?'), { target: { value: 's4' } });
    getDocuments.mockResolvedValue(
      register([plan], [...steps, said('destroy', 'PMO', { map_id: 'pay' })]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('No missing steps')).toBeTruthy();
    const [mapId, save] = saveDiscovery.mock.calls[0];
    expect([mapId, save.version]).toEqual(['pay', 7]);
    expect(save.milestones[1].activities[0].documents).toEqual([
      { document_id: 'plan', name: 'Project plan', action: 'destroy' },
    ]);
    // What is not sent is kept, and these were never read for changing.
    expect(save).not.toHaveProperty('lane_order');
  });

  it('says why when the step cannot be changed', async () => {
    saveDiscovery.mockRejectedValue(new Error('Somebody else saved first'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a step' }));
    fireEvent.change(screen.getByLabelText('Which process?'), { target: { value: 'po' } });
    await screen.findByRole('option', { name: 'Agree the plan' });
    fireEvent.change(screen.getByLabelText('Which step?'), { target: { value: 's4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Somebody else saved first');
  });

  it('goes round again when it changes after approval', async () => {
    getDocuments.mockResolvedValue(
      register([documentRecord()], [...steps, said('update', 'PM', { label: 'Change it' })]),
    );
    await open();
    expect(screen.getByText('Needs approving again')).toBeTruthy();
    expect(screen.getByText('Not approved again after “Change it”')).toBeTruthy();
  });
});

describe('about the document', () => {
  it('saves each answer as it is given', async () => {
    await open();
    expect(screen.getByText('Creates it, as “Draft”')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Needs approval'));
    fireEvent.change(screen.getByLabelText('What happens at the end?'), {
      target: { value: 'archive_and_keep' },
    });
    const keep = screen.getByLabelText('Keep it for how long?');
    fireEvent.change(keep, { target: { value: ' 7 years ' } });
    fireEvent.blur(keep);
    fireEvent.change(screen.getByLabelText('Who is accountable?'), {
      target: { value: 'Sponsor' },
    });

    expect(updateDocument.mock.calls.map(([, changes]) => changes)).toEqual([
      { needs_approval: true },
      { ending: 'archive_and_keep' },
      { keep_for: '7 years' },
      { roles: [{ role: 'Sponsor', part: 'accountable' }] },
    ]);
  });

  it('renames it, and puts the name back when that is refused', async () => {
    rename.mockRejectedValue(new Error('“PID” is already on the list'));
    await open();
    const name = screen.getByLabelText<HTMLInputElement>('Name of the document');
    fireEvent.change(name, { target: { value: 'PID' } });
    fireEvent.blur(name);

    expect(await screen.findByText('“PID” is already on the list')).toBeTruthy();
    expect(rename).toHaveBeenCalledWith('documents', 'plan', { name: 'PID' });
    expect(name.value).toBe('Project plan');
  });

  it('is only for reading without the right to edit', async () => {
    getDocuments.mockResolvedValue(register([plan], steps, [], { can_edit: false }));
    await open();
    expect(screen.queryByRole('button', { name: 'Choose a step' })).toBeNull();
    expect(screen.queryByLabelText('Name of the document')).toBeNull();
    expect(screen.getByLabelText('Needs approval').closest('fieldset')!.disabled).toBe(true);
  });
});

it('says so when the document has gone', async () => {
  await open('nothing');
  expect(screen.getByText(/not on the list any more/)).toBeTruthy();
});
