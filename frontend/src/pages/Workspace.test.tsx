/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { demandPlanning, phase, problem, step } from '../test/outlines';

const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
const addProblem = vi.fn();
const updateProblem = vi.fn();
const deleteProblem = vi.fn();
const listCatalogue = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  mapsApi: {
    getStates: () => Promise.resolve({ current: null, future: null }),
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
    addProblem: (...a: unknown[]) => addProblem(...a),
    updateProblem: (...a: unknown[]) => updateProblem(...a),
    deleteProblem: (...a: unknown[]) => deleteProblem(...a),
  },
  catalogueApi: { list: (...a: unknown[]) => listCatalogue(...a) },
}));
vi.mock('../components/details/DetailsDialog', () => ({
  default: ({ targetId, onClose }: { targetId: string; onClose: () => void }) => (
    <button onClick={onClose}>Details of {targetId}</button>
  ),
}));

const { ApiError } = await import('../services/api');
const { default: Workspace } = await import('./Workspace');

type Props = Partial<React.ComponentProps<typeof Workspace>>;

const onOpenLinked = vi.fn();
const onOpenDiagram = vi.fn();
let statusSlot: HTMLElement;

function workspace(props: Props) {
  return (
    <Workspace
      mapId="map-1"
      view="discovery"
      published={false}
      readOnly={false}
      organizationName="Acme Foods"
      tabs={null}
      statusSlot={statusSlot}
      onOpenLinked={onOpenLinked}
      onOpenState={vi.fn()}
      onOpenDiagram={onOpenDiagram}
      {...props}
    />
  );
}

/** Open the workspace, and hand back a way to change its props. */
async function open(props: Props = {}) {
  const { rerender } = render(workspace(props));
  await screen.findByLabelText('Maps');
  return (next: Props) => rerender(workspace(next));
}

function discovery(over: Record<string, unknown> = {}) {
  return { map_id: 'map-1', version: 1, ...demandPlanning(), ...over };
}

const entry = (name: string, aliases: string[] = []) => ({
  id: name,
  name,
  aliases,
  lifecycle: 'in_use',
  uses: [],
});

const stepBox = (number: number) => 
  screen.getByLabelText<HTMLInputElement>(`Step ${number}`, { selector: 'input' });
const systemCell = (number: number) =>
  screen.getByLabelText(new RegExp(`^Which system for step ${number}\\?`));
const roleCell = (number: number) =>
  screen.getByLabelText(new RegExp(`^Who does step ${number}\\?`));
const stepNames = () =>
  within(screen.getByLabelText('Capture'))
    .getAllByLabelText(/^Step \d+$/)
    .map((box) => (box as HTMLInputElement).value);

beforeEach(() => {
  vi.resetAllMocks();
  statusSlot = document.createElement('div');
  document.body.append(statusSlot);
  getDiscovery.mockResolvedValue(discovery());
  saveDiscovery.mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
  listCatalogue.mockImplementation((kind: string) =>
    Promise.resolve(
      kind === 'systems'
        ? [entry('SAP APO', ['Advanced Planner']), entry('Excel'), entry('SAP ECC')]
        : [entry('Demand planner'), entry('Sales manager')]
    )
  );
});

afterEach(() => {
  cleanup();
  statusSlot.remove();
  localStorage.clear();
});

describe('writing a process down', () => {
  it('starts an empty process with a box to type in', async () => {
    getDiscovery.mockResolvedValue(discovery({ milestones: [] }));
    await open();

    expect(screen.getByText('What happens first?')).toBeTruthy();
    fireEvent.change(stepBox(1), { target: { value: 'Extract history' } });

    expect(screen.getByRole('button', { name: 'Extract history' })).toBeTruthy();
  });

  it('goes on to a new step on Enter, with the caret in it', async () => {
    await open();

    fireEvent.keyDown(stepBox(4), { key: 'Enter' });

    expect(stepBox(5).value).toBe('');
    expect(document.activeElement).toBe(stepBox(5));
    // One is waiting already, so Enter goes to it rather than making another.
    fireEvent.keyDown(stepBox(4), { key: 'Enter' });
    expect(stepNames()).toHaveLength(5);
  });

  it('takes a typed line to mean what it says', async () => {
    await open();
    fireEvent.change(stepBox(4), {
      target: { value: 'If over £50,000, ask the director' },
    });
    expect(screen.getByText('Only sometimes needed: “Over £50,000?”')).toBeTruthy();

    fireEvent.keyDown(stepBox(4), { key: 'Enter' });

    expect(stepBox(4).value).toBe('Ask the director');
    expect(screen.getByText('Only if: Over £50,000')).toBeTruthy();
    // A name that was there already is only a name.
    expect(stepBox(5).value).toBe('');
  });

  it('removes a blank step on Backspace, but not the steps inside one', async () => {
    await open();
    fireEvent.change(stepBox(1), { target: { value: '' } });
    fireEvent.keyDown(stepBox(1), { key: 'Backspace' });
    expect(stepNames()).toHaveLength(4);

    fireEvent.change(stepBox(3), { target: { value: '' } });
    fireEvent.keyDown(stepBox(3), { key: 'Backspace' });

    expect(stepNames()).toHaveLength(3);
    expect(document.activeElement).toBe(stepBox(2));
  });

  it('moves and nests steps with Alt and the arrows', async () => {
    await open();

    fireEvent.keyDown(stepBox(3), { key: 'ArrowUp', altKey: true });
    expect(stepNames()[0]).toBe('Is the data complete?');
    fireEvent.keyDown(stepBox(2), { key: 'ArrowRight', altKey: true });
    fireEvent.click(screen.getByLabelText('Details of step 1'));
    expect(screen.getAllByText('1 inside')).toHaveLength(2);
    fireEvent.keyDown(stepBox(2), { key: 'ArrowLeft', altKey: true });

    expect(stepNames()).toEqual([
      'Is the data complete?',
      'Extract sales history',
      'Clean sales history',
      'Agree the plan',
    ]);
  });

  it('adds, names, enters and removes phases', async () => {
    await open();

    fireEvent.click(screen.getByRole('button', { name: '+ Phase' }));
    const added = screen.getAllByLabelText('Phase name')[2];
    expect(document.activeElement).toBe(added);
    fireEvent.change(added, { target: { value: 'Release' } });
    fireEvent.keyDown(added, { key: 'Enter' });
    expect(document.activeElement).toBe(stepBox(5));
    fireEvent.keyDown(screen.getAllByLabelText('Phase name')[0], { key: 'Enter' });
    expect(document.activeElement).toBe(stepBox(1));

    fireEvent.click(screen.getByRole('button', { name: '+ Phase' }));
    fireEvent.keyDown(screen.getAllByLabelText('Phase name')[3], { key: 'Backspace' });
    expect(screen.getAllByLabelText('Phase name')).toHaveLength(3);
  });

  it('adds a pasted list', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Paste a list' }));

    fireEvent.change(screen.getByLabelText(/one step per line/i), {
      target: { value: 'Release:\nSend plan, Demand planner, advanced planner' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add steps' }));

    expect(stepNames()).toContain('Send plan');
    expect(systemCell(5).textContent).toBe('SAP APO');
  });

  it('saves what was typed, and undoes it', async () => {
    await open();
    expect(within(statusSlot).getByText<HTMLButtonElement>('Undo').disabled).toBe(true);

    fireEvent.change(stepBox(1), { target: { value: 'Pull history' } });
    expect(await within(statusSlot).findByText('Saved', {}, { timeout: 2000 })).toBeTruthy();
    fireEvent.click(within(statusSlot).getByText('Undo'));

    expect(stepBox(1).value).toBe('Extract sales history');
  });

  it('undoes and redoes from the keyboard, even in a step being typed', async () => {
    await open();
    fireEvent.change(stepBox(1), { target: { value: 'Pull history' } });

    fireEvent.keyDown(stepBox(1), { key: 'z', ctrlKey: true });
    expect(stepBox(1).value).toBe('Extract sales history');

    fireEvent.keyDown(stepBox(1), { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(stepBox(1).value).toBe('Pull history');

    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(stepBox(1).value).toBe('Extract sales history');
    fireEvent.click(within(statusSlot).getByText('Redo'));
    expect(stepBox(1).value).toBe('Pull history');
  });

  it('leaves undo to the browser in a search box or a dialog', async () => {
    await open();
    fireEvent.change(stepBox(1), { target: { value: 'Pull history' } });

    fireEvent.click(systemCell(1));
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'z', ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: /paste/i }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'z', ctrlKey: true });

    expect(stepBox(1).value).toBe('Pull history');
  });

  it('offers to try again when a save fails', async () => {
    saveDiscovery.mockRejectedValueOnce(new Error('Offline'));
    await open();
    fireEvent.change(stepBox(1), { target: { value: 'Pull history' } });

    fireEvent.click(
      await within(statusSlot).findByText('Try again', {}, { timeout: 2000 })
    );

    expect(await within(statusSlot).findByText('Saved')).toBeTruthy();
  });

  it('says when somebody else saved first, and loads theirs', async () => {
    saveDiscovery.mockRejectedValue(new ApiError(409, 'Stale'));
    await open();
    fireEvent.change(stepBox(1), { target: { value: 'Pull history' } });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Load their version' }, { timeout: 2000 })
    );

    await waitFor(() => expect(getDiscovery).toHaveBeenCalledTimes(2));
  });
});

describe('the documents of a step', () => {
  const action = (name: string) =>
    screen.getByLabelText<HTMLSelectElement>(`What this step does to ${name}`);

  const addDocument = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: '+ Document' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Find or add a document' }), {
      target: { value: name },
    });
    fireEvent.click(screen.getByText(new RegExp(`Add “${name}”`)));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Find or add a document' }), {
      key: 'Escape',
    });
  };

  it('opens on the step it was asked for, adds, changes and takes away', async () => {
    await open({ initialStep: 's4' });
    addDocument('Demand plan');
    expect(action('Demand plan').value).toBe('create');

    fireEvent.change(action('Demand plan'), { target: { value: 'approve' } });
    expect(action('Demand plan').value).toBe('approve');

    fireEvent.click(
      screen.getByRole('button', { name: 'Take Demand plan off this step' })
    );
    expect(screen.queryByLabelText('What this step does to Demand plan')).toBeNull();
  });

  it('only shows them when nothing can be changed', async () => {
    const outline = demandPlanning();
    outline.milestones[1].activities[0].documents = [{ name: 'Plan', action: 'approve' }];
    getDiscovery.mockResolvedValue(discovery(outline as never));
    await open({ initialStep: 's4', readOnly: true });

    expect(action('Plan').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '+ Document' })).toBeNull();
  });
});

describe('choosing roles and systems', () => {
  it('finds a system by another name for it, from the first letter typed', async () => {
    await open();
    await waitFor(() => expect(listCatalogue).toHaveBeenCalledTimes(3));

    fireEvent.keyDown(systemCell(3), { key: 'a' });
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'advanced' } });
    expect(screen.getByText('also Advanced Planner')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(systemCell(3).textContent).toBe('SAP APO');
    // A step can use several, so the list stays open until Enter on nothing.
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(stepBox(4));
  });

  it('adds a system nobody has listed, to this organisation', async () => {
    await open();
    fireEvent.click(systemCell(3));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Kinaxis' } });
    fireEvent.click(screen.getByText(/Add “Kinaxis” to Acme Foods/));

    expect(systemCell(3).textContent).toBe('Kinaxis');
    expect(screen.getByRole('option', { name: /Kinaxis/ })).toBeTruthy();
  });

  it('takes a system away again when it is chosen twice', async () => {
    await open();
    fireEvent.click(systemCell(4));

    fireEvent.click(await screen.findByRole('option', { name: /SAP ECC/ }));

    expect(systemCell(4).textContent).toBe('Add system');
  });

  it('goes on to the system once a role is chosen', async () => {
    await open();
    fireEvent.click(roleCell(2));
    const box = screen.getByRole('combobox');
    await screen.findByRole('option', { name: 'Sales manager' });

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(roleCell(2).textContent).toBe('Demand planner');
    expect(document.activeElement).toBe(systemCell(2));
  });

  it('gives the caret back when it is closed', async () => {
    await open();
    fireEvent.click(roleCell(1));

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });

    expect(document.activeElement).toBe(roleCell(1));
  });

  it('clears an answer from the cell', async () => {
    await open();

    fireEvent.keyDown(systemCell(1), { key: 'Backspace' });
    fireEvent.keyDown(roleCell(1), { key: 'Delete' });

    expect(systemCell(1).textContent).toBe('SAP ECC');
    expect(roleCell(1).textContent).toBe('Add role');
  });

  it('still takes names when the lists will not load', async () => {
    listCatalogue.mockRejectedValue(new Error('offline'));
    await open();
    fireEvent.click(roleCell(2));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Buyer' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

    expect(roleCell(2).textContent).toBe('Buyer');
  });
});

describe('the two maps', () => {
  it('sums up who and what in each phase of the discovery map', async () => {
    await open();

    const column = within(screen.getByRole('region', { name: 'Prepare data' }));
    expect(column.getByText('Demand planner')).toBeTruthy();
    expect(column.getByRole('button', { name: 'SAP BW' })).toBeTruthy();
  });

  it('draws a lane for each role on the process map', async () => {
    await open({ view: 'map' });

    expect(document.querySelectorAll('.ws-lane-name')).toHaveLength(2);
    expect(document.querySelectorAll('[data-step]')).toHaveLength(3);
    expect(screen.getByText('No')).toBeTruthy();
  });

  it('picks out a system on both maps, and lets go again', async () => {
    const change = await open({ initialHighlight: 'Excel' });
    const dimmed = () => document.querySelectorAll('.ws-stage .is-dimmed').length;
    expect(dimmed()).toBe(3);

    change({ view: 'map' });
    expect(dimmed()).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Excel 1' }));

    expect(dimmed()).toBe(0);
  });

  it('adds a step after the chosen one, in the panel when the table is hidden', async () => {
    await open({ view: 'map' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    fireEvent.click(document.querySelector('[data-step="s4"]')!);

    fireEvent.click(screen.getByLabelText('Add a step after this one'));
    fireEvent.click(screen.getByRole('button', { name: /^Another step/ }));

    expect(document.activeElement).toBe(screen.getByLabelText('What happens?'));
    fireEvent.click(screen.getByRole('button', { name: 'Show capture' }));
    expect(stepNames()).toHaveLength(5);
  });

  describe('leaving a step', () => {
    const chosen = () => document.querySelectorAll('.ws-stage .is-selected').length;
    const canvas = () => document.querySelector('.ws-canvas')!;
    const choose = () => fireEvent.click(document.querySelector('[data-step="s4"]')!);
    const expectNoneChosen = () => {
      expect(chosen()).toBe(0);
      expect(screen.queryByLabelText('Add a step after this one')).toBeNull();
      expect(screen.queryByLabelText('What happens?')).toBeNull();
    };

    it.each([
      ['a click on empty map', () => fireEvent.click(canvas().querySelector('svg')!)],
      ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
      [
        'closing its panel',
        () => fireEvent.click(screen.getByRole('button', { name: 'Close' })),
      ],
    ])('%s leaves no step chosen', async (_, leave) => {
      await open({ view: 'map' });
      choose();
      expect(chosen()).toBe(1);
      expect(screen.getByLabelText('Add a step after this one')).toBeTruthy();

      leave();

      expectNoneChosen();
    });

    it('works on the discovery map too', async () => {
      await open();
      choose();

      fireEvent.click(canvas());

      expectNoneChosen();
    });

    it('takes the caret out of the capture table on Escape', async () => {
      await open({ view: 'map' });
      act(() => stepBox(4).focus());
      expect(chosen()).toBe(1);

      fireEvent.keyDown(stepBox(4), { key: 'Escape' });

      expectNoneChosen();
      expect(document.activeElement).toBe(document.body);
    });

    it('keeps the step when Escape only closes the list of roles', async () => {
      await open({ view: 'map' });
      choose();
      fireEvent.click(screen.getByLabelText(/^Who does it\?/));

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

      expect(screen.queryByRole('listbox')).toBeNull();
      expect(chosen()).toBe(1);
    });

    it('leaves Escape in a box outside the workspace alone', async () => {
      await open({ view: 'map' });
      choose();
      const outside = document.createElement('input');
      statusSlot.append(outside);

      fireEvent.keyDown(outside, { key: 'Escape' });

      expect(chosen()).toBe(1);
    });

    it('keeps a pain point that was half typed', async () => {
      await open({ view: 'map' });
      choose();
      fireEvent.change(screen.getByLabelText('Describe a pain point'), {
        target: { value: 'Always late' },
      });

      fireEvent.click(canvas());
      choose();

      expect(screen.getByDisplayValue('Always late')).toBeTruthy();
    });
  });

  it('fits the map to the space there is', async () => {
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly onResize: () => void;
        constructor(onResize: () => void) {
          this.onResize = onResize;
        }
        observe = () => {
          observe();
          this.onResize();
        };
        disconnect = vi.fn();
      }
    );
    await open({ view: 'map' });

    fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }));

    expect(observe).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Actual size' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('says when a map has grown too long to follow', async () => {
    const many = Array.from({ length: 13 }, (_, i) => step(`x${i}`, `Do ${i}`));
    getDiscovery.mockResolvedValue(discovery({ milestones: [phase('p', 'All', many)] }));

    await open();

    expect(screen.getByText(/this map has 13 steps/i)).toBeTruthy();
  });

  it('points to the diagram for what was drawn by hand', async () => {
    getDiscovery.mockResolvedValue(discovery({ hand_drawn: true }));
    await open({ view: 'map' });

    fireEvent.click(screen.getByRole('button', { name: 'Open the detailed diagram' }));

    expect(onOpenDiagram).toHaveBeenCalled();
  });
});

describe('one step in detail', () => {
  it('changes everything about it', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 3'));

    fireEvent.change(screen.getByLabelText('What happens?'), {
      target: { value: 'Is it\nready?' },
    });
    fireEvent.change(screen.getByLabelText('If no, go to'), { target: { value: 's4' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Three days' } });
    fireEvent.click(screen.getByLabelText('Still to confirm'));

    expect(stepBox(3).value).toBe('Is it ready?');
    expect(screen.getByText('To confirm')).toBeTruthy();
    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    expect(saveDiscovery.mock.calls[0][1].milestones[0].activities[1]).toMatchObject({
      label: 'Is it ready?',
      description: 'Three days',
      data: { no_to: 's4', to_confirm: true },
    });
  });

  it('puts it on an exception path, and says where that goes', async () => {
    await open({ view: 'map' });
    fireEvent.click(screen.getByLabelText('Details of step 4'));

    fireEvent.click(screen.getByRole('radio', { name: 'If it goes wrong' }));
    expect(screen.getByText('Exception')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Then go to'), { target: { value: 's1' } });

    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    expect(saveDiscovery.mock.calls[0][1].milestones[1].activities[0].data).toEqual({
      exception: true,
      then_to: 's1',
    });
  });

  it('starts exception paths from it, each on its own', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 1'));
    const add = () => {
      fireEvent.click(screen.getByRole('button', { name: 'What happens next?' }));
      fireEvent.click(screen.getByRole('button', { name: /What if it goes wrong/ }));
    };

    add();
    expect(document.activeElement).toBe(screen.getByLabelText('What happens?'));
    fireEvent.change(screen.getByLabelText('What happens?'), {
      target: { value: 'Ask for a file' },
    });
    fireEvent.click(screen.getByLabelText('Details of step 1'));
    add();

    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    const [, second, first] = saveDiscovery.mock.calls[0][1].milestones[0].activities;
    expect(first).toMatchObject({ label: 'Ask for a file', data: { exception: true } });
    expect(second.data).toEqual({ exception: true, then_to: 's3' });
  });

  it('makes it a wait, on the map and in what is saved', async () => {
    await open({ view: 'map' });
    fireEvent.click(screen.getByLabelText('Details of step 4'));

    fireEvent.click(screen.getByRole('radio', { name: 'Wait' }));

    expect(document.querySelector('[data-step="s4"].is-wait')).toBeTruthy();
    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    expect(saveDiscovery.mock.calls[0][1].milestones[1].activities[0].subtype).toBe(
      'wait'
    );
  });

  it('chooses a role there, and stays there', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 3'));
    fireEvent.click(screen.getByLabelText(/^Who does it\?/));

    fireEvent.click(await screen.findByRole('option', { name: 'Sales manager' }));

    expect(document.activeElement).toBe(screen.getByLabelText('Who does it? Sales manager'));
  });

  it('deletes it', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 3'));

    fireEvent.click(screen.getByRole('button', { name: 'Delete step' }));

    expect(stepNames()).not.toContain('Is the data complete?');
    expect(screen.queryByLabelText('What happens?')).toBeNull();
  });

  it('opens its full details, then shows what they changed', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 3'));
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));

    fireEvent.click(await screen.findByText('Details of s3'));

    await waitFor(() => expect(getDiscovery).toHaveBeenCalledTimes(2));
  });

  it('opens the process a step stands for', async () => {
    const linked = step('s1', 'Plan supply', { linked_map_id: 'map-2' });
    getDiscovery.mockResolvedValue(discovery({ milestones: [phase('p', 'P', [linked])] }));
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 1'));

    fireEvent.click(screen.getByRole('button', { name: 'Open the map below' }));

    expect(onOpenLinked).toHaveBeenCalledWith('map-2');
  });
});

describe('pain points', () => {
  it('records one, and ranks it on the map', async () => {
    addProblem.mockResolvedValue(
      problem('new', { title: 'Slow', severity: 'critical', frequency: 'constant' })
    );
    getDiscovery.mockResolvedValue(discovery({ problems: { s1: [problem('old')] } }));
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 3'));

    fireEvent.change(screen.getByLabelText('Describe a pain point'), {
      target: { value: ' Slow ' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Critical' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Every time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add pain point' }));

    expect(await screen.findByRole('button', { name: '2 pain points' })).toBeTruthy();
    expect(addProblem).toHaveBeenCalledWith('map-1', 'node', 's3', {
      title: 'Slow',
      severity: 'critical',
      frequency: 'constant',
    });
    expect(screen.getByRole('button', { name: /Is the data complete\?\s*Pain 1/ })).toBeTruthy();
  });

  it('lists them worst first, each leading to its step', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        problems: {
          s1: [problem('mild', { severity: 'low' })],
          s4: [problem('bad', { severity: 'critical', frequency: 'constant' })],
        },
      })
    );
    await open();

    fireEvent.click(screen.getByRole('button', { name: '2 pain points' }));
    const list = within(screen.getByLabelText('Pain points, worst first'));
    const [, first] = list.getAllByRole('button');
    expect(first.textContent).toContain('Problem bad');
    fireEvent.click(first);

    expect(screen.getByLabelText<HTMLInputElement>('What happens?').value).toBe(
      'Agree the plan'
    );
  });

  it('can be left off both maps, and still counted', async () => {
    getDiscovery.mockResolvedValue(discovery({ problems: { s1: [problem('a')] } }));
    const show = await open();
    expect(screen.getByText('Pain 1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Hide pain labels' }));
    expect(screen.queryByText('Pain 1')).toBeNull();
    show({ view: 'map' });
    expect(screen.queryByText('Pain 1')).toBeNull();
    expect(screen.getByRole('button', { name: '1 pain point' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show pain labels' }));
    expect(screen.getByText('Pain 1')).toBeTruthy();
  });

  it('offers no label switch when there are none', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /pain labels/ })).toBeNull();
  });

  it('resolves and removes them', async () => {
    getDiscovery.mockResolvedValue(discovery({ problems: { s1: [problem('a')] } }));
    updateProblem.mockResolvedValue(problem('a', { status: 'resolved' }));
    deleteProblem.mockResolvedValue(undefined);
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 1'));

    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(await screen.findByRole('button', { name: 'Reopen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No open pain points' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(screen.queryByText('Problem a')).toBeNull());
  });

  it('says when one could not be saved', async () => {
    getDiscovery.mockResolvedValue(discovery({ problems: { s1: [problem('a')] } }));
    deleteProblem.mockRejectedValue(new Error('Not allowed'));
    await open();
    fireEvent.click(screen.getByLabelText('Details of step 1'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not allowed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByText('Not allowed')).toBeNull();
  });
});

describe('only reading', () => {
  it('shows the published maps with nothing to change', async () => {
    await open({ published: true, readOnly: true });

    expect(getDiscovery).toHaveBeenCalledWith('map-1', true);
    expect(screen.queryByLabelText('Capture')).toBeNull();
    expect(screen.queryByText('+ Step')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Agree the plan' }));
    expect(screen.queryByRole('button', { name: 'Delete step' })).toBeNull();
    // A published version does not carry pain points, so it must not deny them.
    expect(screen.queryByText(/pain point/i)).toBeNull();
    expect(statusSlot.textContent).toBe('');
  });

  it('offers another go when it will not load', async () => {
    getDiscovery.mockRejectedValueOnce(new Error('Offline'));
    render(workspace({}));

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByLabelText('Maps')).toBeTruthy();
  });
});

describe('making the map complete BPMN', () => {
  const panel = () => within(document.querySelector<HTMLElement>('.ws-side')!);
  const saved = async () => {
    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 2000 });
    return saveDiscovery.mock.calls[saveDiscovery.mock.calls.length - 1][1];
  };
  const openStepPanel = (number: number) =>
    fireEvent.click(screen.getByLabelText(`Details of step ${number}`));

  it('says when it is, and explains the symbols', async () => {
    await open({ view: 'map' });

    fireEvent.click(screen.getByRole('button', { name: '✓ BPMN compliant' }));
    expect(panel().getByText(/Nothing to fix/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'What the symbols mean' }));

    expect(panel().getByText('Diamond with a cross')).toBeTruthy();
    expect(panel().queryByText('Three bars')).toBeNull();
  });

  it('adds the missing way out of a decision', async () => {
    getDiscovery.mockResolvedValue(
      discovery({ milestones: [phase('p', 'Plan', [step('a', 'Right?')])] })
    );
    await open({ view: 'map' });

    fireEvent.click(screen.getByRole('button', { name: 'BPMN: 1 to fix' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add what happens on “no”' }));
    fireEvent.change(screen.getByLabelText('What happens?'), { target: { value: 'Fix' } });

    expect(screen.getByRole('button', { name: '✓ BPMN compliant' })).toBeTruthy();
  });

  it('opens the step when only its words are missing', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [phase('p', 'Plan', [step('a', 'A', { data: { optional: true } })])],
      })
    );
    await open({ view: 'map' });
    fireEvent.click(screen.getByRole('button', { name: 'BPMN: 1 to fix' }));
    fireEvent.click(screen.getByRole('button', { name: 'Say when' }));

    fireEvent.change(screen.getByLabelText('When is it needed?'), {
      target: { value: 'Over £10' },
    });

    expect((await saved()).milestones[0].activities[0].data).toEqual({
      optional: true,
      needed_when: 'Over £10',
    });
    expect(screen.getByRole('button', { name: 'Over £10?' })).toBeTruthy();
  });

  it('asks plain questions about a step', async () => {
    getDiscovery.mockResolvedValue(
      discovery({
        milestones: [
          phase('p', 'Plan', [step('a', 'A'), step('b', 'B'), step('c', 'C')]),
        ],
      })
    );
    await open({ view: 'map' });
    openStepPanel(2);
    fireEvent.click(screen.getByLabelText('At the same time as 1. A'));
    fireEvent.change(screen.getByLabelText('Does it repeat?'), {
      target: { value: 'multi_instance' },
    });
    fireEvent.change(screen.getByLabelText('For each what?'), {
      target: { value: 'invoice' },
    });
    openStepPanel(3);
    fireEvent.click(screen.getByRole('radio', { name: 'If it goes wrong' }));
    fireEvent.change(screen.getByLabelText('What goes wrong with “B”?'), {
      target: { value: 'late' },
    });
    fireEvent.change(screen.getByLabelText('After how long?'), {
      target: { value: '2 days' },
    });
    expect(screen.getByLabelText('Then go to')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('“B” carries on meanwhile'));
    expect(screen.queryByLabelText('Then go to')).toBeNull();

    const [, b, c] = (await saved()).milestones[0].activities;
    expect(b.data).toEqual({
      with_previous: true,
      loop: 'multi_instance',
      repeats_for: 'invoice',
    });
    expect(c.data).toEqual({
      exception: true,
      trigger: 'late',
      trigger_detail: '2 days',
      carries_on: true,
    });
    expect(screen.getByRole('button', { name: 'After 2 days' })).toBeTruthy();
  });

  it('asks who a message is for, and draws them outside', async () => {
    await open({ view: 'map' });
    openStepPanel(4);
    fireEvent.click(screen.getByRole('radio', { name: 'Message' }));
    fireEvent.change(screen.getByLabelText(/is it sent to\?/), {
      target: { value: 'Supplier' },
    });
    expect(document.querySelector('.ws-party')!.textContent).toBe('Supplier');

    fireEvent.click(screen.getByRole('radio', { name: 'Wait' }));
    expect(document.querySelector('.ws-party')).toBeNull();
    fireEvent.change(screen.getByLabelText('What is it waiting for?'), {
      target: { value: 'message' },
    });
    expect(screen.getByLabelText(/is it from\?/)).toBeTruthy();
    expect(document.querySelector('.ws-party')!.textContent).toBe('Supplier');
  });

  it('asks what starts and ends the process', async () => {
    await open({ view: 'map' });
    fireEvent.click(screen.getByRole('button', { name: 'What starts it: Start' }));
    fireEvent.change(screen.getByLabelText('What sets it off?'), {
      target: { value: 'message' },
    });
    fireEvent.change(screen.getByLabelText('In a few words'), {
      target: { value: 'Invoice arrives' },
    });
    fireEvent.change(screen.getByLabelText(/is it from\?/), {
      target: { value: 'Supplier' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'How it ends: End' }));
    fireEvent.change(screen.getByLabelText('In a few words'), {
      target: { value: 'Paid' },
    });

    expect((await saved()).procedure).toMatchObject({
      start_kind: 'message',
      start_name: 'Invoice arrives',
      start_party: 'Supplier',
      end_name: 'Paid',
    });
    expect(screen.getByRole('button', { name: 'How it ends: Paid' })).toBeTruthy();
  });

  it('ends an exception path, or opens the end of the process', async () => {
    await open({ view: 'map' });
    openStepPanel(4);
    fireEvent.click(screen.getByRole('button', { name: 'What happens next?' }));
    fireEvent.click(screen.getByRole('button', { name: /^It ends, or hands over/ }));
    expect(panel().getByText('How does it end?')).toBeTruthy();

    openStepPanel(4);
    fireEvent.click(screen.getByRole('radio', { name: 'If it goes wrong' }));
    fireEvent.click(screen.getByRole('button', { name: 'What happens next?' }));
    fireEvent.click(screen.getByRole('button', { name: /^It ends here/ }));

    expect((await saved()).milestones[1].activities[0].data).toEqual({
      exception: true,
      then_to: 'end',
    });
  });

  it('hides the systems when asked', async () => {
    await open({ view: 'map' });
    const systems = () => document.querySelectorAll('.ws-node-systems button').length;
    expect(systems()).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Show systems' }));

    expect(systems()).toBe(0);
  });

  it('draws documents only when asked, and opens the step from one', async () => {
    getDiscovery.mockResolvedValue({
      ...(await getDiscovery()),
      milestones: [
        phase('p1', 'Plan', [
          step('s1', 'Agree the brief', {
            documents: [
              { name: 'Project brief', action: 'approve' },
              { name: 'Guide', action: 'use' },
            ],
          }),
        ]),
      ],
    });
    await open({ view: 'map' });
    const page = () =>
      screen.queryByRole('button', { name: 'Agree the brief: approves Project brief' });
    expect(page()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Documents 2' }));
    expect(page()?.textContent).toBe('Project brief[Approved]');
    fireEvent.click(screen.getByRole('button', { name: 'What the symbols mean' }));
    expect(screen.getByText(/A document, with its status/)).toBeTruthy();

    fireEvent.click(page()!);
    expect(screen.getByText('Which documents?')).toBeTruthy();
  });
});
