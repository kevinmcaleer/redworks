/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { documentRecord, documentStep, register } from '../test/documents';
import { acme } from '../test/landscapes';
import type { AuthState } from '../hooks/authContext';

const list = vi.fn();
const add = vi.fn();
const update = vi.fn();
const getDocuments = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  catalogueApi: {
    list: (...a: unknown[]) => list(...a),
    add: (...a: unknown[]) => add(...a),
    update: (...a: unknown[]) => update(...a),
  },
  documentsApi: { get: () => getDocuments() },
  landscapeApi: { get: () => Promise.resolve(acme()) },
}));

const { default: Catalogue } = await import('./Catalogue');
const { WithAuth, makeUser } = await import('../test/authHarness');

const APO = {
  id: 'apo',
  name: 'SAP APO',
  aliases: ['APO'],
  lifecycle: 'in_use',
  description: null,
  added_while_mapping: true,
  uses: [
    { map_id: 'm1', map_name: 'Demand planning', node_id: 'n1', label: 'Run forecast' },
    { map_id: 'm1', map_name: 'Demand planning', node_id: 'n2', label: '' },
  ],
};
const EXCEL = { ...APO, id: 'xl', name: 'Excel', aliases: [], uses: [] };

function renderPage(state: Partial<AuthState> = {}, path = '/systems') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <WithAuth state={state}>
        <Catalogue />
      </WithAuth>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  list.mockResolvedValue([APO, EXCEL]);
  update.mockResolvedValue(APO);
});

afterEach(cleanup);

describe('the systems list', () => {
  it('says where each system is used, and links to it picked out on the map', async () => {
    renderPage();

    const link = await screen.findByRole('link', { name: 'Demand planning' });
    expect(link.getAttribute('href')).toBe('/maps/m1/map?system=SAP%20APO');
    expect(screen.getByText('Run forecast, Unnamed step')).toBeTruthy();
    expect(screen.getByText('Not used yet')).toBeTruthy();
  });

  it('adds a system', async () => {
    add.mockResolvedValue({ ...APO, id: 'new', name: 'Kinaxis' });
    renderPage();
    await screen.findByDisplayValue('SAP APO');

    const box = screen.getByLabelText(/name of a system, such as/i);
    fireEvent.change(box, { target: { value: ' Kinaxis ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(add).toHaveBeenCalledWith('systems', 'Kinaxis'));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('says when the name is already there, under another name', async () => {
    add.mockResolvedValue(APO);
    renderPage();
    await screen.findByDisplayValue('SAP APO');

    const box = screen.getByLabelText(/name of a system, such as/i);
    fireEvent.change(box, { target: { value: 'apo' } });
    fireEvent.submit(box);

    expect(await screen.findByText('SAP APO is already on the list.')).toBeTruthy();
  });

  it('saves a name, other names and a status as they are changed', async () => {
    renderPage();
    const name = await screen.findByLabelText('Name of SAP APO');

    fireEvent.blur(name);
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: 'SAP APO DP' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    fireEvent.blur(name);
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('systems', 'apo', { name: 'SAP APO DP' })
    );

    const aliases = screen.getByLabelText('Other names for SAP APO');
    fireEvent.change(aliases, { target: { value: 'APO, , Planner' } });
    fireEvent.blur(aliases);
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('systems', 'apo', { aliases: ['APO', 'Planner'] })
    );

    fireEvent.change(screen.getByLabelText('Status of SAP APO'), {
      target: { value: 'being_replaced' },
    });
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('systems', 'apo', { lifecycle: 'being_replaced' })
    );
  });

  it('puts a cleared or refused name back, and says why', async () => {
    update.mockRejectedValue(new Error('Excel is already on the list'));
    renderPage();
    const name = await screen.findByLabelText<HTMLInputElement>('Name of SAP APO');

    fireEvent.change(name, { target: { value: '' } });
    fireEvent.blur(name);
    expect(name.value).toBe('SAP APO');

    fireEvent.change(name, { target: { value: 'Excel' } });
    fireEvent.blur(name);
    expect(await screen.findByText('Excel is already on the list')).toBeTruthy();
    expect(screen.getByDisplayValue('SAP APO')).toBeTruthy();
  });
});

describe('the page', () => {
  it('has a list of roles too', async () => {
    renderPage();
    await screen.findByDisplayValue('SAP APO');
    list.mockResolvedValue([]);

    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));

    expect(await screen.findByText(/nothing here yet/i)).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith('roles');
  });

  it('lets a viewer read and add, but not change', async () => {
    renderPage({ user: makeUser({ role: 'viewer' }) });

    const name = await screen.findByLabelText<HTMLInputElement>('Name of SAP APO');
    expect(name.readOnly).toBe(true);
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  });

  it('says why it would not load', async () => {
    list.mockRejectedValue(new Error('Offline'));

    renderPage();

    expect(await screen.findByText('Offline')).toBeTruthy();
  });
});

describe('the documents list', () => {
  it('opens from a link, with who answers for each and its life cycle', async () => {
    getDocuments.mockResolvedValue(
      register(
        [documentRecord(), documentRecord({ id: 'log', name: 'Risk log' })],
        [
          documentStep('create', 'PM', { label: 'Plan it' }),
          documentStep('approve', 'Board'),
        ]
      )
    );
    renderPage({}, '/systems?list=documents');

    const plan = await screen.findByRole('link', { name: 'Project plan' });
    expect(plan.getAttribute('href')).toBe('/documents/plan');
    expect(screen.getByText('From the approval step')).toBeTruthy();
    expect(screen.getByText('Finance / Accounts payable')).toBeTruthy();
    expect(
      screen.getByRole('img', { name: /Created: has a step, Reviewed: no step/ })
    ).toBeTruthy();
    expect(screen.getByText('No step yet')).toBeTruthy();
  });

  it('says how documents get there when there are none', async () => {
    getDocuments.mockResolvedValue(register([], []));
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }));
    expect(await screen.findByText(/Documents are added as you map/)).toBeTruthy();
  });
});
