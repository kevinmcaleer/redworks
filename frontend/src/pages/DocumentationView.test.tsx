/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const getDocumentation = vi.fn();
const propertyDefinitions = vi.fn();
const getDetails = vi.fn();
const saveDetails = vi.fn();
const suggest = vi.fn();

vi.mock('../services/api', () => ({
  documentationApi: {
    get: (...a: unknown[]) => getDocumentation(...a),
  },
  mapsApi: {
    propertyDefinitions: (...a: unknown[]) => propertyDefinitions(...a),
    getDetails: (...a: unknown[]) => getDetails(...a),
    saveDetails: (...a: unknown[]) => saveDetails(...a),
    addProblem: vi.fn(),
    deleteProblem: vi.fn(),
    addLink: vi.fn(),
    uploadAttachment: vi.fn(),
    deleteAttachment: vi.fn(),
    attachmentUrl: () => '/attachment',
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

const { default: DocumentationView } = await import('./DocumentationView');

const DEFINITIONS = [
  {
    id: 'd1',
    key: 'systems',
    label: 'Systems',
    value_type: 'text_list',
    group_name: 'Flow',
    help_text: null,
    order_index: 0,
    color: null,
    enumerated: false,
    organization_id: null,
  },
  {
    id: 'd2',
    key: 'headcount',
    label: 'Headcount',
    value_type: 'number',
    group_name: 'Custom',
    help_text: null,
    order_index: 1,
    color: '#c05621',
    enumerated: false,
    organization_id: 'org-1',
  },
];

function activity(over: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    label: 'Pick stock',
    subtype: 'normal',
    number: '1',
    participant: 'Warehouse',
    documentation: null,
    properties: {},
    cycle_time: null,
    problems: [],
    annotations: [],
    linked_map_id: null,
    children: [],
    ...over,
  };
}

function document_(over: Record<string, unknown> = {}) {
  return {
    map_id: 'm1',
    name: 'Order to Cash',
    description: 'How an order becomes money',
    documentation: null,
    properties: {},
    problems: [],
    milestones: [
      {
        id: 'ms1',
        name: 'Ordering',
        color: '#ff0000',
        description: null,
        documentation: null,
        properties: {},
        problems: [],
        activities: [
          activity({
            properties: { systems: ['SAP'], headcount: 3 },
            cycle_time: 90,
            documentation: '**Walk** to aisle four',
            annotations: ['Fragile!'],
          }),
          activity({ id: 'a2', label: 'Confirm order', number: '2', participant: null }),
        ],
      },
    ],
    unassigned: [activity({ id: 'a3', label: 'Audit sometimes', number: '3' })],
    ...over,
  };
}

function renderView(hash = '') {
  return render(
    <MemoryRouter initialEntries={[`/maps/m1/documentation${hash}`]}>
      <Routes>
        <Route path="/maps/:mapId/:view" element={<DocumentationView />} />
      </Routes>
    </MemoryRouter>
  );
}

async function renderLoaded(hash = '') {
  const view = renderView(hash);
  await waitFor(() => screen.getByText('Order to Cash'));
  return view;
}

/** The details body wrapping an element, to ask whether it is shown. */
function bodyAround(text: string): HTMLElement {
  const body = screen.getByText(text).closest('.doc-entry-body');
  expect(body).toBeTruthy();
  return body as HTMLElement;
}

beforeEach(() => {
  getDocumentation.mockReset().mockResolvedValue(document_());
  propertyDefinitions.mockReset().mockResolvedValue(DEFINITIONS);
  getDetails.mockReset().mockResolvedValue({
    target_kind: 'node',
    target_id: 'a1',
    name: 'Pick stock',
    properties: {},
    cycle_time: null,
    documentation: null,
    problems: [],
    attachments: [],
  });
  suggest.mockReset().mockResolvedValue([]);
  window.Element.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

describe('DocumentationView', () => {
  it('reads the blueprint in order: process, milestone, numbered activities', async () => {
    await renderLoaded();

    expect(screen.getByText('Ordering')).toBeTruthy();
    const labels = ['Pick stock', 'Confirm order', 'Audit sometimes'].map(
      (label) => screen.getByText(label)
    );
    // Document order, not just presence.
    expect(
      labels[0].compareDocumentPosition(labels[1]) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      labels[1].compareDocumentPosition(labels[2]) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getAllByText('Warehouse').length).toBeGreaterThan(0);
  });

  it('keeps details tucked away until Show all details', async () => {
    await renderLoaded();

    expect(bodyAround('SAP').className).toContain('d-none');

    fireEvent.click(screen.getByLabelText('Show all details'));

    expect(bodyAround('SAP').className).not.toContain('d-none');
    // Custom properties ride along with the predefined ones.
    expect(screen.getByText('Headcount')).toBeTruthy();
    expect(screen.getByText('1.5 hours (work + wait)')).toBeTruthy();
  });

  it('expands one element from its hover menu', async () => {
    await renderLoaded();

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Expand' })[2] // Pick stock's menu
    );

    expect(bodyAround('SAP').className).not.toContain('d-none');
  });

  it('renders documentation as markdown, not markup', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Show all details'));

    const bold = screen.getByText('Walk');
    expect(bold.tagName).toBe('STRONG');
  });

  it('shows docked notes and hides them on request', async () => {
    await renderLoaded();

    expect(screen.getByText('Fragile!')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Hide notes' }));
    expect(screen.queryByText('Fragile!')).toBeNull();

    // The toolbar switch speaks for every element again.
    fireEvent.click(screen.getByLabelText('Annotations'));
    expect(screen.queryByText('Fragile!')).toBeNull();
  });

  it('copies a deep link that lands on the element', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await renderLoaded();

    fireEvent.click(screen.getAllByRole('button', { name: 'Copy link' })[2]);

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('/maps/m1/documentation#el-a1')
    );
    expect(screen.getByText('Copied!')).toBeTruthy();
  });

  it('a deep link arrives with its element expanded and scrolled to', async () => {
    await renderLoaded('#el-a1');

    await waitFor(() => {
      expect(bodyAround('SAP').className).not.toContain('d-none');
    });
  });

  it('opens the Details dialog from the hover menu', async () => {
    await renderLoaded();

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit details' })[2]);

    await waitFor(() => {
      expect(getDetails).toHaveBeenCalledWith('m1', 'node', 'a1');
    });
  });

  it('counts the work, children included', async () => {
    await renderLoaded();

    expect(screen.getByText('3 activities')).toBeTruthy();
  });

  it('says what to do when there is nothing to read', async () => {
    getDocumentation.mockResolvedValue(
      document_({ milestones: [], unassigned: [] })
    );
    renderView();

    await waitFor(() => {
      expect(screen.getByText(/capture the process in the discovery map/i)).toBeTruthy();
    });
  });

  it('explains a load failure', async () => {
    getDocumentation.mockRejectedValue(new Error('That map is gone'));
    renderView();

    await waitFor(() => {
      expect(screen.getByText('That map is gone')).toBeTruthy();
    });
  });
});
