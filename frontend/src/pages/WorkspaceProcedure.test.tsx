/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { phase, step } from '../test/outlines';
import { acme } from '../test/landscapes';
import { buildTree } from '../utils/landscape';
import type { Procedure } from '../services/api';

const getDiscovery = vi.fn();
const saveDiscovery = vi.fn();
const uploadAttachment = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  mapsApi: {
    getStates: () => Promise.resolve({ current: null, future: null }),
    getDiscovery: (...a: unknown[]) => getDiscovery(...a),
    saveDiscovery: (...a: unknown[]) => saveDiscovery(...a),
    uploadAttachment: (...a: unknown[]) => uploadAttachment(...a),
    attachmentUrl: (map: string, id: string) => `/files/${map}/${id}`,
  },
  catalogueApi: { list: () => Promise.resolve([]) },
}));

const { default: Workspace } = await import('./Workspace');

const PROCEDURE: Procedure = {
  purpose: 'Pay only correct invoices',
  when: 'An invoice arrives',
  needs: '',
  owner: 'Finance manager',
  check_by: '2020-06-01',
};

/** Find the order, compare it, query a mismatch, release it. */
function matching() {
  return {
    milestones: [
      phase('p1', 'Match', [
        step('s1', 'Find the order', {
          participant: 'AP clerk',
          systems: ['SAP'],
          data: {
            instructions: [
              { id: 'i1', text: 'Type ME23N', warning: 'No number? Stop.' },
              { id: 'i2', text: 'Press Enter', picture: { id: 'pic', name: 'a.png' } },
            ],
            done_when: 'The supplier matches',
          },
        }),
        step('s2', 'Do they agree?', { participant: 'AP clerk', data: { no_to: 's3' } }),
        step('s4', 'Release it', { participant: 'AP clerk' }),
        step('s3', 'Query it', { participant: 'Buyer', data: { exception: true } }),
      ]),
    ],
    unassigned: [],
  };
}

type Props = Partial<React.ComponentProps<typeof Workspace>>;

async function open(props: Props = {}, outline: object = matching()) {
  getDiscovery.mockResolvedValue({
    map_id: 'map-1',
    version: 1,
    procedure: PROCEDURE,
    ...outline,
  });
  const landscape = acme();
  render(
    <Workspace
      mapId="map-1"
      name="3-way match"
      view="procedure"
      published={false}
      readOnly={false}
      organizationName="Acme Co"
      tabs={null}
      statusSlot={null}
      onOpenLinked={vi.fn()}
      onOpenState={vi.fn()}
      onOpenDiagram={vi.fn()}
      levels={{ landscape, tree: buildTree(landscape), reload: vi.fn() }}
      {...props}
    />
  );
  await screen.findByRole('heading', { name: '3-way match' });
}

const box = (name: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (name: string, value: string) =>
  fireEvent.change(box(name), { target: { value } });
const stepShown = (number: number) =>
  within(screen.getByRole('region', { name: `Step ${number}` }));
const lastSaved = () => saveDiscovery.mock.calls[saveDiscovery.mock.calls.length - 1][1];

beforeEach(() => {
  vi.resetAllMocks();
  saveDiscovery.mockResolvedValue({ version: 2, milestone_ids: {}, activity_ids: {} });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('writing a procedure', () => {
  it('shows each step with its instructions, and marks those with none', async () => {
    await open();
    expect(box('Instruction 1.1').value).toBe('Type ME23N');
    expect(box('Watch out for 1.1').value).toBe('No number? Stop.');
    expect(box('Step 1 is done when').value).toBe('The supplier matches');
    expect(screen.getByAltText('Screenshot for instruction 1.2').getAttribute('src')).toBe(
      '/files/map-1/pic'
    );
    expect(screen.getByText('1 of 4 steps written')).toBeTruthy();
    expect(within(screen.getByLabelText('Capture')).getAllByText('Not written')).toHaveLength(3);
  });

  it('asks what to know first, and says who does it from the steps', async () => {
    await open();
    expect(box('Purpose').value).toBe('Pay only correct invoices');
    expect(screen.getByText('AP clerk, Buyer')).toBeTruthy();
    expect(screen.getByText('Due a check')).toBeTruthy();
    type('You need', 'SAP access');
    fireEvent.change(screen.getByLabelText('Check it again by'), {
      target: { value: '2999-01-01' },
    });
    await waitFor(() => expect(saveDiscovery).toHaveBeenCalled(), { timeout: 3000 });
    expect(lastSaved().procedure).toEqual({
      ...PROCEDURE,
      needs: 'SAP access',
      check_by: '2999-01-01',
    });
  });

  it('goes from one instruction to the next with Enter, and back with Backspace', async () => {
    await open();
    fireEvent.keyDown(box('Instruction 1.1'), { key: 'Enter' });
    expect(document.activeElement).toBe(box('Instruction 1.2'));
    expect(box('Instruction 1.3').value).toBe('Press Enter');

    fireEvent.keyDown(box('Instruction 1.1'), { key: 'Enter' });
    expect(screen.queryByRole('textbox', { name: 'Instruction 1.4' })).toBeNull();

    fireEvent.keyDown(box('Instruction 1.2'), { key: 'Backspace' });
    expect(document.activeElement).toBe(box('Instruction 1.1'));
    expect(screen.queryByRole('textbox', { name: 'Instruction 1.3' })).toBeNull();
  });

  it('starts a step that has none, and takes the last one away again', async () => {
    await open();
    press('Add an instruction to step 2');
    type('Instruction 2.1', 'Check the price');
    expect(screen.getByText('2 of 4 steps written')).toBeTruthy();
    press('Remove instruction 2.1');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add an instruction to step 2' })
    );
  });

  it('moves an instruction with Alt and an arrow', async () => {
    await open();
    fireEvent.keyDown(box('Instruction 1.2'), { key: 'ArrowUp', altKey: true });
    expect(box('Instruction 1.1').value).toBe('Press Enter');
    fireEvent.keyDown(box('Instruction 1.1'), { key: 'ArrowDown', altKey: true });
    expect(box('Instruction 1.1').value).toBe('Type ME23N');
  });

  it('adds and clears a warning and a “done when”', async () => {
    await open();
    fireEvent.click(stepShown(1).getByRole('button', { name: 'Watch out' }));
    expect(document.activeElement).toBe(box('Watch out for 1.2'));
    fireEvent.keyDown(box('Watch out for 1.2'), { key: 'Backspace' });
    expect(screen.queryByRole('textbox', { name: 'Watch out for 1.2' })).toBeNull();

    press('Say when step 2 is done');
    type('Step 2 is done when', 'Both agree');
    fireEvent.keyDown(box('Step 2 is done when'), { key: 'Backspace' });
    expect(box('Step 2 is done when').value).toBe('Both agree');
    type('Step 2 is done when', '');
    fireEvent.keyDown(box('Step 2 is done when'), { key: 'Backspace' });
    expect(screen.queryByRole('textbox', { name: 'Step 2 is done when' })).toBeNull();
  });

  const paste = (name: string, clipboardData: object) => {
    const event = createEvent.paste(box(name), { clipboardData });
    fireEvent(box(name), event);
    return event;
  };

  it('makes an instruction of each pasted line', async () => {
    await open();
    press('Add an instruction to step 2');
    paste('Instruction 2.1', { files: [], getData: () => '1. Open SAP\n2) Log in\n\n- Wait' });
    expect([1, 2, 3].map((n) => box(`Instruction 2.${n}`).value)).toEqual([
      'Open SAP',
      'Log in',
      'Wait',
    ]);
    paste('Instruction 1.1', { files: [], getData: () => 'One\nTwo' });
    expect(box('Instruction 1.1').value).toBe('Type ME23N');
    expect(box('Instruction 1.3').value).toBe('Two');
    const plain = paste('Instruction 1.1', { files: [], getData: () => 'just words' });
    expect(plain.defaultPrevented).toBe(false);
  });

  it('stores a pasted picture with the step, and can take it off', async () => {
    uploadAttachment.mockResolvedValue({ id: 'new', name: 'screen.png' });
    await open();
    const file = new File(['x'], 'screen.png', { type: 'image/png' });
    paste('Instruction 1.1', { files: [file], getData: () => '' });
    const image = await screen.findByAltText('Screenshot for instruction 1.1');
    expect(image.getAttribute('src')).toBe('/files/map-1/new');
    expect(uploadAttachment).toHaveBeenCalledWith('map-1', 'node', 's1', file, true);
    press('Remove the screenshot for 1.1');
    expect(screen.queryByAltText('Screenshot for instruction 1.1')).toBeNull();
  });

  it('says so when a picture could not be stored', async () => {
    uploadAttachment.mockRejectedValue(new Error('No room left'));
    await open();
    const file = new File(['x'], 'screen.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Screenshot for instruction 1.1'), {
      target: { files: [file] },
    });
    expect((await screen.findByRole('alert')).textContent).toContain('No room left');
  });

  it('can be undone', async () => {
    await open();
    type('Instruction 1.1', 'Something else');
    fireEvent.keyDown(box('Instruction 1.1'), { key: 'z', ctrlKey: true });
    expect(box('Instruction 1.1').value).toBe('Type ME23N');
  });

  it('prints the page', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await open();
    press('Print');
    expect(print).toHaveBeenCalled();
  });
});

describe('reading a procedure', () => {
  it('has the words and no boxes', async () => {
    await open({ readOnly: true });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Type ME23N')).toBeTruthy();
    expect(screen.getByText('The supplier matches')).toBeTruthy();
    expect(screen.queryByText('You need')).toBeNull();
  });

  it('opens the process a step has of its own', async () => {
    const onOpenLinked = vi.fn();
    const own = step('s1', 'Pay it', { linked_map_id: 'map-2' });
    await open({ onOpenLinked }, { milestones: [phase('p', 'P', [own])], unassigned: [] });
    press('Open it');
    expect(onOpenLinked).toHaveBeenCalledWith('map-2');
  });
});

describe('following a procedure', () => {
  const heading = () => screen.getByRole('heading', { level: 3 }).textContent;

  it('takes one step at a time, and keeps the ticks when going back to edit', async () => {
    await open();
    press('Follow it');
    expect(heading()).toBe('1. Find the order');
    fireEvent.click(screen.getByLabelText('Type ME23N'));
    press('Back to editing');
    press('Follow it');
    expect(screen.getByLabelText<HTMLInputElement>('Type ME23N').checked).toBe(true);
    fireEvent.click(screen.getByLabelText('Type ME23N'));
    expect(screen.getByLabelText<HTMLInputElement>('Type ME23N').checked).toBe(false);
    press('Next: 2. Do they agree?');
    expect(screen.getByRole('status').textContent).toBe('Step 2 of 4');
    expect(document.activeElement?.textContent).toBe('2. Do they agree?');
  });

  it('asks at a decision, and says when the work changes hands', async () => {
    await open();
    press('Follow it');
    press('Next: 2. Do they agree?');
    expect(screen.queryByRole('note')).toBeNull();
    press('No, go to 4. Query it');
    expect(screen.getByRole('note').textContent).toContain('the Buyer does this one');
  });

  it('does not call it a hand-over when a step is only looked at', async () => {
    await open();
    press('Follow it');
    const rail = within(screen.getByRole('navigation', { name: 'Steps' }));
    fireEvent.click(rail.getByRole('button', { name: /Query it/ }));
    expect(heading()).toBe('4. Query it');
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('finishes, starts again, and saves nothing', async () => {
    await open({ readOnly: true });
    press('Follow it');
    press('Next: 2. Do they agree?');
    press('Yes, go to 3. Release it');
    press('Finish');
    expect(heading()).toBe('All done');
    fireEvent.click(screen.getAllByRole('button', { name: 'Start again' })[0]);
    expect(heading()).toBe('1. Find the order');
    press('Back to the whole procedure');
    expect(saveDiscovery).not.toHaveBeenCalled();
  });

  it('starts a step afresh when the work comes back to it', async () => {
    const loop = [
      step('a', 'Ask', { data: { instructions: [{ id: 'i', text: 'Ring them' }] } }),
      step('b', 'Did they answer?', { data: { no_to: 'a' } }),
    ];
    await open({}, { milestones: [phase('p', 'P', loop)], unassigned: [] });
    press('Follow it');
    fireEvent.click(screen.getByLabelText('Ring them'));
    press('Next: 2. Did they answer?');
    press('No, go to 1. Ask');
    expect(screen.getByLabelText<HTMLInputElement>('Ring them').checked).toBe(false);
  });
});
