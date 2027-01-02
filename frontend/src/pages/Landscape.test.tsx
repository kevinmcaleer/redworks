/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { documentRecord, documentStep, register } from '../test/documents';
import { acme } from '../test/landscapes';

const getLandscape = vi.fn();
const createArea = vi.fn();
const orderAreas = vi.fn();
const createMap = vi.fn();
const updateMap = vi.fn();
const updateSpace = vi.fn();
const moveSpace = vi.fn();
const removeSpace = vi.fn();
const moveMap = vi.fn();
const deleteMap = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  landscapeApi: {
    get: (...a: unknown[]) => getLandscape(...a),
    createArea: (...a: unknown[]) => createArea(...a),
    orderAreas: (...a: unknown[]) => orderAreas(...a),
  },
  mapsApi: {
    create: (...a: unknown[]) => createMap(...a),
    update: (...a: unknown[]) => updateMap(...a),
    delete: (...a: unknown[]) => deleteMap(...a),
    list: () => Promise.resolve([]),
    overview: () => Promise.resolve([]),
    getCallers: () => Promise.resolve([]),
  },
  spacesApi: {
    update: (...a: unknown[]) => updateSpace(...a),
    move: (...a: unknown[]) => moveSpace(...a),
    remove: (...a: unknown[]) => removeSpace(...a),
  },
  documentsApi: {
    get: () => Promise.resolve(register([documentRecord()], [documentStep('create', 'PM')])),
  },
  mapFilingApi: { move: (...a: unknown[]) => moveMap(...a) },
}));

const { default: Landscape } = await import('./Landscape');
const { WithAuth, makeUser } = await import('../test/authHarness');

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
}

async function open(path = '/', role = 'editor') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <WithAuth state={{ user: makeUser({ role }) }}>
        <Routes>
          <Route path="/" element={<Landscape />} />
          <Route path="/areas/:areaId" element={<Landscape />} />
          <Route
            path="/areas/:areaId/documents"
            element={<Landscape view="documents" />}
          />
          <Route path="/areas/:areaId/list" element={<Landscape view="list" />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </WithAuth>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.queryByLabelText('Loading')).toBeNull());
}

const block = (name: string) =>
  screen
    .getAllByRole('link', { name })
    .find((link) => link.classList.contains('ls-name'))!
    .closest('.ls-block') as HTMLElement;

const act = (name: string, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  fireEvent.click(screen.getByRole('button', { name: item }));
};

beforeEach(() => {
  vi.resetAllMocks();
  getLandscape.mockResolvedValue(acme());
});

afterEach(cleanup);

describe('the map of the organisation', () => {
  it('draws the areas as blocks, with what is inside them', async () => {
    await open();

    expect(screen.getByRole('heading', { name: 'Acme Co' })).toBeTruthy();
    expect(screen.getByText('2 areas · 4 processes · 9 steps')).toBeTruthy();
    expect(within(block('Finance')).getByText('3 processes · 7 steps')).toBeTruthy();
  });

  it('draws a hand-over between processes as an arrow between their areas', async () => {
    await open();

    expect(screen.getByText('Goods receipt')).toBeTruthy();
  });

  it('lists everything in an outline beside the map', async () => {
    await open();

    const tree = screen.getByLabelText('All areas and processes');
    expect(within(tree).getByRole('link', { name: 'Payment run' })).toBeTruthy();
    expect(
      within(tree).getByRole('link', { name: 'Acme Co' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('says so when it cannot be read', async () => {
    getLandscape.mockRejectedValue(new Error('offline'));
    await open();

    expect(screen.getByText('offline')).toBeTruthy();
  });
});

describe('the map of one area', () => {
  it('shows its processes, and where work comes in from outside it', async () => {
    await open('/areas/fin');

    expect(screen.getByRole('heading', { name: 'Finance' })).toBeTruthy();
    expect(within(block('Accounts payable')).getByText('From Purchasing')).toBeTruthy();
    expect(
      within(block('Accounts payable')).getByText('4 steps · 1 role'),
    ).toBeTruthy();
    expect(screen.getByText('Not linked to anything yet')).toBeTruthy();
  });

  it('leads back up through a breadcrumb', async () => {
    await open('/areas/fin');

    const trail = screen.getByLabelText('Process hierarchy');
    expect(
      within(trail).getByRole('link', { name: 'Acme Co' }).getAttribute('href'),
    ).toBe('/');
  });

  it('opens a process from its block', async () => {
    await open('/areas/fin');

    expect(within(block('Payment run')).getByRole('link').getAttribute('href')).toBe(
      '/maps/pay',
    );
  });

  it('says so for an area that is not there', async () => {
    await open('/areas/gone');

    expect(screen.getByText(/not here any more/)).toBeTruthy();
  });

  it('explains what goes in an empty one', async () => {
    getLandscape.mockResolvedValue(acme({ processes: [], links: [] }));
    await open('/areas/fin');

    expect(screen.getByText('Nothing in Finance yet')).toBeTruthy();
  });
});

describe('changing the structure', () => {
  it('adds an area inside the one showing', async () => {
    createArea.mockResolvedValue({});
    await open('/areas/fin');

    fireEvent.click(screen.getByRole('button', { name: '+ Area' }));
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: ' Treasury ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));

    await waitFor(() => expect(createArea).toHaveBeenCalledWith('Treasury', 'fin'));
    await waitFor(() => expect(getLandscape).toHaveBeenCalledTimes(2));
  });

  it('starts a process in the area and opens it to be named', async () => {
    createMap.mockResolvedValue({ id: 'new' });
    await open('/areas/fin');

    fireEvent.click(screen.getByRole('button', { name: '+ Process' }));

    await waitFor(() =>
      expect(createMap).toHaveBeenCalledWith({
        name: 'Untitled process',
        space_id: 'fin',
        number_if_taken: true,
      }),
    );
    expect((await screen.findByTestId('where')).textContent).toBe('/maps/new');
  });

  it('files a process started at the top under no area', async () => {
    createMap.mockRejectedValue(new Error('Not allowed'));
    await open();

    fireEvent.click(screen.getByRole('button', { name: '+ Process' }));

    await waitFor(() =>
      expect(createMap).toHaveBeenCalledWith({
        name: 'Untitled process',
        space_id: null,
        number_if_taken: true,
      }),
    );
    expect(await screen.findByText('Not allowed')).toBeTruthy();
  });

  it('renames an area and a process', async () => {
    updateSpace.mockResolvedValue({});
    updateMap.mockResolvedValue({});
    await open();
    act('Finance', 'Rename');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Money' } });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }),
    );
    await waitFor(() =>
      expect(updateSpace).toHaveBeenCalledWith('fin', { name: 'Money' }),
    );
    cleanup();

    await open('/areas/fin');
    act('Expenses', 'Rename');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Claims' } });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }),
    );
    await waitFor(() =>
      expect(updateMap).toHaveBeenCalledWith('exp', { name: 'Claims' }),
    );
  });

  it('moves a process to another area, and an area anywhere but inside itself', async () => {
    moveMap.mockResolvedValue(undefined);
    moveSpace.mockResolvedValue({});
    await open('/areas/fin');
    act('Expenses', 'Move to…');
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: 'pur' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(moveMap).toHaveBeenCalledWith('exp', 'pur'));
    cleanup();

    await open();
    act('Finance', 'Move to…');
    const choices = within(screen.getByLabelText('Move to'))
      .getAllByRole('option')
      .map((option) => option.textContent?.trim());
    expect(choices).toEqual(['Acme Co', 'Purchasing']);
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: 'pur' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(moveSpace).toHaveBeenCalledWith('fin', 'pur'));
  });

  it('keeps the question open when deleting an area is refused', async () => {
    removeSpace.mockRejectedValue(new Error('This area is not empty'));
    await open();

    act('Finance', 'Delete');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );

    expect(await screen.findByText('This area is not empty')).toBeTruthy();
    expect(removeSpace).toHaveBeenCalledWith('fin');
  });

  it('deletes a process once asked twice, and redraws the map', async () => {
    deleteMap.mockResolvedValue(undefined);
    await open('/areas/fin');

    act('Expenses', 'Delete');
    expect(deleteMap).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );

    await waitFor(() => expect(getLandscape).toHaveBeenCalledTimes(2));
    expect(deleteMap).toHaveBeenCalledWith('exp');
    expect(removeSpace).not.toHaveBeenCalled();
  });

  it('offers a viewer nothing to change', async () => {
    getLandscape.mockResolvedValue(
      acme({
        can_add: false,
        areas: acme().areas.map((area) => ({
          ...area,
          can_add: false,
          can_manage: false,
        })),
      }),
    );
    await open('/areas/fin', 'viewer');

    expect(screen.queryByRole('button', { name: '+ Area' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });
});

describe('putting areas in order', () => {
  /** Blocks 100 wide, side by side. */
  const layOut = () =>
    vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const left = [...document.querySelectorAll('[data-area]')].indexOf(this) * 100;
        return { left, top: 0, width: 100, height: 100 } as DOMRect;
      });
  const dragTo = (name: string, x: number) => {
    fireEvent.pointerDown(block(name), { button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(window, { clientX: x, clientY: 50 });
  };

  beforeEach(() => {
    getLandscape.mockResolvedValue(acme({ links: [] }));
    orderAreas.mockResolvedValue(undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('drags one before another, and saves the order for everybody', async () => {
    await open();
    layOut();

    dragTo('Purchasing', 10);
    expect(block('Finance').classList.contains('is-drop-before')).toBe(true);
    fireEvent.pointerUp(window);

    await waitFor(() => expect(orderAreas).toHaveBeenCalledWith(null, ['pur', 'fin']));
    await waitFor(() => expect(getLandscape).toHaveBeenCalledTimes(2));
  });

  it('saves nothing when dropped where it was', async () => {
    await open();
    layOut();

    dragTo('Purchasing', 190);
    fireEvent.pointerUp(window);

    expect(orderAreas).not.toHaveBeenCalled();
  });

  it('moves one along from its menu, as far as the end', async () => {
    await open();

    act('Finance', 'Move later');

    await waitFor(() => expect(orderAreas).toHaveBeenCalledWith(null, ['pur', 'fin']));
    await waitFor(() => expect(getLandscape).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Finance' }));
    expect(
      screen.getByText('Move earlier').classList.contains('disabled'),
    ).toBe(true);
  });

  it('says so when the order is refused', async () => {
    orderAreas.mockRejectedValue(new Error('The areas here have changed'));
    await open();

    act('Finance', 'Move later');

    expect(await screen.findByText('The areas here have changed')).toBeTruthy();
  });

  it('leaves areas with an arrow where the arrow puts them', async () => {
    getLandscape.mockResolvedValue(acme());
    await open();

    expect(document.querySelector('[data-area]')).toBeNull();
  });

  it('is not offered to someone who cannot add areas there', async () => {
    getLandscape.mockResolvedValue(acme({ can_add: false, links: [] }));
    await open();

    expect(document.querySelector('[data-area]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Finance' }));
    expect(screen.queryByText('Move later')).toBeNull();
  });
});

it('shows an area as the documents inside it, and stays on documents', async () => {
  await open('/areas/fin');
  fireEvent.click(screen.getByRole('link', { name: 'Documents' }));

  expect(await screen.findByRole('link', { name: 'PM creates' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '+ Process' })).toBeNull();
  const tree = screen.getByRole('navigation', { name: 'All areas and processes' });
  expect(
    within(tree).getByRole('link', { name: 'Payment run' }).getAttribute('href'),
  ).toBe('/maps/pay/documents');
  expect(screen.getByRole('link', { name: 'Map' }).getAttribute('href')).toBe('/areas/fin');
});

it('keeps the same header on the list, and stays in the area', async () => {
  await open('/areas/fin');
  fireEvent.click(screen.getByRole('link', { name: 'List' }));

  expect(await screen.findByRole('region', { name: 'Processes in Finance' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Finance' })).toBeTruthy();
  const views = within(screen.getByRole('group', { name: 'Show as' }));
  expect(views.getByText('List').getAttribute('aria-current')).toBe('page');
  expect(views.getByRole('link', { name: 'Map' }).getAttribute('href')).toBe('/areas/fin');
  expect(views.getByRole('link', { name: 'Documents' }).getAttribute('href')).toBe(
    '/areas/fin/documents',
  );
  expect(screen.getByRole('button', { name: '+ Process' })).toBeTruthy();
});
