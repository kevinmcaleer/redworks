/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const getDetails = vi.fn();
const saveDetails = vi.fn();
const addProblem = vi.fn();
const deleteProblem = vi.fn();
const addLink = vi.fn();
const uploadAttachment = vi.fn();
const deleteAttachment = vi.fn();
const propertyDefinitions = vi.fn();
const suggest = vi.fn();

vi.mock('../../services/api', () => ({
  mapsApi: {
    getDetails: (...a: unknown[]) => getDetails(...a),
    saveDetails: (...a: unknown[]) => saveDetails(...a),
    addProblem: (...a: unknown[]) => addProblem(...a),
    deleteProblem: (...a: unknown[]) => deleteProblem(...a),
    addLink: (...a: unknown[]) => addLink(...a),
    uploadAttachment: (...a: unknown[]) => uploadAttachment(...a),
    deleteAttachment: (...a: unknown[]) => deleteAttachment(...a),
    propertyDefinitions: (...a: unknown[]) => propertyDefinitions(...a),
    attachmentUrl: (mapId: string, id: string) =>
      `/api/maps/${mapId}/attachments/${id}/content`,
  },
  glossaryApi: {
    suggest: (...a: unknown[]) => suggest(...a),
  },
  commentsApi: {
    list: () => Promise.resolve({ threads: [], unread: 0 }),
    markRead: () => Promise.resolve(undefined),
  },
  followsApi: {
    list: () => Promise.resolve([]),
  },
}));

const { default: DetailsDialog } = await import('./DetailsDialog');

const DEFINITIONS = [
  {
    id: 'd1',
    key: 'participants',
    label: 'Participants',
    value_type: 'text_list',
    group_name: 'People',
    help_text: 'Who does this work.',
    order_index: 0,
  },
  {
    id: 'd2',
    key: 'work_time',
    label: 'Work Time',
    value_type: 'duration',
    group_name: 'Timing',
    help_text: null,
    order_index: 1,
  },
  {
    id: 'd3',
    key: 'wait_time',
    label: 'Wait Time',
    value_type: 'duration',
    group_name: 'Timing',
    help_text: null,
    order_index: 2,
  },
  {
    id: 'd4',
    key: 'risk',
    label: 'Risk',
    value_type: 'choice',
    group_name: 'Value',
    help_text: null,
    order_index: 3,
  },
];

function details(over: Record<string, unknown> = {}) {
  return {
    target_kind: 'node',
    target_id: 'n1',
    name: 'Take the order',
    properties: {},
    cycle_time: null,
    documentation: null,
    problems: [],
    attachments: [],
    ...over,
  };
}

function renderDialog(over: Record<string, unknown> = {}) {
  return render(
    <DetailsDialog
      mapId="m1"
      targetKind="node"
      targetId="n1"
      onClose={() => {}}
      {...over}
    />
  );
}

beforeEach(() => {
  getDetails.mockReset().mockResolvedValue(details());
  saveDetails.mockReset().mockImplementation(async (_m, _k, _t, body) =>
    details({ properties: body.properties ?? {}, documentation: body.documentation })
  );
  addProblem.mockReset().mockResolvedValue({ id: 'p1' });
  deleteProblem.mockReset().mockResolvedValue(undefined);
  addLink.mockReset().mockResolvedValue({ id: 'a1' });
  uploadAttachment.mockReset().mockResolvedValue({ id: 'a2', name: 'shot.png' });
  deleteAttachment.mockReset().mockResolvedValue(undefined);
  propertyDefinitions.mockReset().mockResolvedValue(DEFINITIONS);
  suggest.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('the details dialog', () => {
  it('names what is being documented', async () => {
    renderDialog();

    expect(await screen.findByText('Take the order')).toBeTruthy();
  });

  it('offers the four tabs', async () => {
    renderDialog();

    await screen.findByText('Take the order');
    for (const tab of ['Details', 'Problems', 'Documentation', 'Attachments']) {
      expect(screen.getByRole('tab', { name: new RegExp(tab) })).toBeTruthy();
    }
  });

  it('renders the properties the server defines rather than a list of its own', async () => {
    /** So Roadmap 11's custom properties appear without this changing. */
    renderDialog();

    expect(await screen.findByLabelText(/Participants/)).toBeTruthy();
    expect(screen.getByText('People')).toBeTruthy();
    expect(screen.getByText('Timing')).toBeTruthy();
  });

  it('shows what an element already said', async () => {
    getDetails.mockResolvedValue(
      details({ properties: { participants: ['Warehouse', 'Finance'] } })
    );

    renderDialog();

    const field = (await screen.findByLabelText(/Participants/)) as HTMLInputElement;
    expect(field.value).toBe('Warehouse, Finance');
  });

  it('offers the glossary back while typing a text property', async () => {
    suggest.mockResolvedValue([
      { value: 'Warehouse Team', description: null, preferred: false },
    ]);
    renderDialog();

    fireEvent.change(await screen.findByLabelText(/Participants/), {
      target: { value: 'ware' },
    });

    expect(await screen.findByText('Warehouse Team')).toBeTruthy();
    expect(suggest).toHaveBeenCalledWith('participants', 'ware');
  });

  it('an enumerated property is a choice among its defined set', async () => {
    propertyDefinitions.mockResolvedValue([
      ...DEFINITIONS,
      {
        id: 'd5',
        key: 'region',
        label: 'Region',
        value_type: 'text',
        group_name: 'Custom',
        help_text: null,
        order_index: 4,
        color: null,
        enumerated: true,
        organization_id: 'org-1',
      },
    ]);
    suggest.mockResolvedValue([
      { value: 'EMEA', description: null, preferred: false },
    ]);
    renderDialog();

    await screen.findByText('Take the order');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'EMEA' })).toBeTruthy();
    });
    expect(suggest).toHaveBeenCalledWith('region', '', 100);
  });

  it('sends a list property as a list', async () => {
    renderDialog();

    fireEvent.change(await screen.findByLabelText(/Participants/), {
      target: { value: 'Warehouse, Finance' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saveDetails).toHaveBeenCalled());
    expect(saveDetails.mock.calls[0][3].properties.participants).toEqual([
      'Warehouse',
      'Finance',
    ]);
  });

  it('totals cycle time as work plus wait, as it is typed', async () => {
    /** The two are asked separately because the gap between them is the point. */
    renderDialog();

    fireEvent.change(await screen.findByLabelText('Work Time'), {
      target: { value: '15' },
    });
    fireEvent.change(screen.getByLabelText('Wait Time'), { target: { value: '2880' } });

    expect(screen.getByTestId('cycle-time').textContent).toContain('2.0 days');
    expect(screen.getByTestId('cycle-time').textContent).toContain('work + wait');
  });

  it('says nothing about cycle time when neither half is known', async () => {
    renderDialog();

    expect((await screen.findByTestId('cycle-time')).textContent).toContain('—');
  });

  it('sends a duration as a number, so it can be totalled', async () => {
    renderDialog();

    fireEvent.change(await screen.findByLabelText('Work Time'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saveDetails).toHaveBeenCalled());
    expect(saveDetails.mock.calls[0][3].properties.work_time).toBe(15);
  });

  it('clears an answer that is emptied rather than sending a blank', async () => {
    getDetails.mockResolvedValue(details({ properties: { work_time: 15 } }));
    renderDialog();

    fireEvent.change(await screen.findByLabelText('Work Time'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saveDetails).toHaveBeenCalled());
    expect('work_time' in saveDetails.mock.calls[0][3].properties).toBe(false);
  });

  it('offers a choice property as its fixed set', async () => {
    renderDialog();

    const risk = (await screen.findByLabelText('Risk')) as HTMLSelectElement;
    expect([...risk.options].map((o) => o.value)).toEqual(['', 'low', 'medium', 'high']);
  });

  it('says when the details could not be loaded', async () => {
    getDetails.mockRejectedValue(new Error('Network is down'));

    renderDialog();

    expect(await screen.findByText('Network is down')).toBeTruthy();
  });

  it('offers a viewer no way to change anything', async () => {
    renderDialog({ readOnly: true });

    await screen.findByText('Take the order');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('the problems tab', () => {
  const openProblems = async () => {
    renderDialog();
    await screen.findByText('Take the order');
    fireEvent.click(screen.getByRole('tab', { name: /Problems/ }));
  };

  it('records severity and frequency, which are two questions', async () => {
    await openProblems();

    fireEvent.change(screen.getByLabelText('Problem'), {
      target: { value: 'The form is rejected half the time' },
    });
    fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'high' } });
    fireEvent.change(screen.getByLabelText('Frequency'), { target: { value: 'frequent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(addProblem).toHaveBeenCalled());
    expect(addProblem.mock.calls[0][3]).toMatchObject({
      title: 'The form is rejected half the time',
      severity: 'high',
      frequency: 'frequent',
    });
  });

  it('lists what has been recorded, with both answers', async () => {
    getDetails.mockResolvedValue(
      details({
        problems: [
          {
            id: 'p1',
            title: 'Orders sit for days',
            description: null,
            severity: 'critical',
            frequency: 'constant',
            priority: 'medium',
            status: 'identified',
          },
        ],
      })
    );
    await openProblems();

    expect(screen.getByText('Orders sit for days')).toBeTruthy();
    const summary = screen.getByText(/critical severity/);
    expect(summary.textContent).toContain('critical severity');
    expect(summary.textContent).toContain('constant');
  });

  it('counts them on the tab', async () => {
    getDetails.mockResolvedValue(
      details({
        problems: [
          { id: 'p1', title: 'One', description: null, severity: null, frequency: null, priority: 'medium', status: 'identified' },
          { id: 'p2', title: 'Two', description: null, severity: null, frequency: null, priority: 'medium', status: 'identified' },
        ],
      })
    );
    renderDialog();

    const tab = await screen.findByRole('tab', { name: /Problems/ });
    expect(within(tab).getByText('2')).toBeTruthy();
  });

  it('will not add a problem with nothing said about it', async () => {
    await openProblems();

    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true);
  });
});

describe('the attachments tab', () => {
  const openAttachments = async (over: Record<string, unknown> = {}) => {
    renderDialog(over);
    await screen.findByText('Take the order');
    fireEvent.click(screen.getByRole('tab', { name: /Attachments/ }));
  };

  it('lists a file and a link differently', async () => {
    getDetails.mockResolvedValue(
      details({
        attachments: [
          {
            id: 'a1',
            kind: 'file',
            name: 'form.pdf',
            url: null,
            content_type: 'application/pdf',
            size_bytes: 2048,
            embedded: false,
          },
          {
            id: 'a2',
            kind: 'link',
            name: 'The policy',
            url: 'https://example.com/policy',
            content_type: null,
            size_bytes: null,
            embedded: false,
          },
        ],
      })
    );
    await openAttachments();

    expect(screen.getByText('form.pdf')).toBeTruthy();
    expect(screen.getByText('2 KB')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'The policy' }).getAttribute('href')).toBe(
      'https://example.com/policy'
    );
  });

  it('says which attachments are in the documentation', async () => {
    getDetails.mockResolvedValue(
      details({
        attachments: [
          {
            id: 'a1',
            kind: 'file',
            name: 'shot.png',
            url: null,
            content_type: 'image/png',
            size_bytes: 100,
            embedded: true,
          },
        ],
      })
    );
    await openAttachments();

    expect(screen.getByText(/in the documentation/)).toBeTruthy();
  });

  it('adds a link', async () => {
    await openAttachments();

    fireEvent.change(screen.getByLabelText('Link name'), {
      target: { value: 'The policy' },
    });
    fireEvent.change(screen.getByLabelText('Link address'), {
      target: { value: 'https://example.com/policy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(addLink).toHaveBeenCalled());
    expect(addLink.mock.calls[0][3]).toEqual({
      name: 'The policy',
      url: 'https://example.com/policy',
    });
  });

  it('shows a quota refusal rather than swallowing it', async () => {
    /** "No room" is not actionable; "512MB of 512MB used" is. */
    uploadAttachment.mockRejectedValue(
      new Error('This organisation has used 512MB of its 512MB attachment quota')
    );
    await openAttachments();

    const input = screen.getByLabelText('Add a file');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'big.bin', { type: 'application/octet-stream' })] },
    });

    expect(await screen.findByText(/512MB attachment quota/)).toBeTruthy();
  });
});
