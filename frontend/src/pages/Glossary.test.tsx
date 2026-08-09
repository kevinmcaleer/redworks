/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const browse = vi.fn();
const add = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const propertyDefinitions = vi.fn();

vi.mock('../services/api', async () => {
  const actual = await vi.importActual<typeof import('../services/api')>(
    '../services/api'
  );
  return {
    ...actual,
    glossaryApi: {
      browse: (...a: unknown[]) => browse(...a),
      add: (...a: unknown[]) => add(...a),
      update: (...a: unknown[]) => update(...a),
      remove: (...a: unknown[]) => remove(...a),
    },
    mapsApi: {
      ...actual.mapsApi,
      propertyDefinitions: (...a: unknown[]) => propertyDefinitions(...a),
    },
  };
});

const { default: Glossary } = await import('./Glossary');
const { WithAuth, makeUser } = await import('../test/authHarness');

const DEFINITIONS = [
  {
    id: 'd1',
    key: 'participants',
    label: 'Participants',
    value_type: 'text_list',
    group_name: 'People',
    help_text: null,
    order_index: 0,
    color: null,
    enumerated: false,
    organization_id: null,
  },
  {
    id: 'd2',
    key: 'systems',
    label: 'Systems',
    value_type: 'text_list',
    group_name: 'Flow',
    help_text: null,
    order_index: 1,
    color: null,
    enumerated: false,
    organization_id: null,
  },
];

function term(over: Record<string, unknown> = {}) {
  return {
    id: 't1',
    category: 'participants',
    value: 'Warehouse',
    description: null,
    visibility_status: 'when_used',
    used_count: 3,
    ...over,
  };
}

function renderPage(isAdmin = true) {
  return render(
    <WithAuth state={{ user: makeUser({ is_admin: isAdmin }) }}>
      <Glossary />
    </WithAuth>
  );
}

async function renderLoaded(isAdmin = true) {
  const page = renderPage(isAdmin);
  await waitFor(() => screen.getByText('Warehouse'));
  return page;
}

beforeEach(() => {
  browse.mockReset().mockResolvedValue([
    term(),
    term({
      id: 't2',
      category: 'systems',
      value: 'SAP',
      description: 'The ERP',
      visibility_status: 'preferred',
      used_count: 0,
    }),
  ]);
  propertyDefinitions.mockReset().mockResolvedValue(DEFINITIONS);
  add.mockReset().mockResolvedValue(term({ id: 't3' }));
  update.mockReset().mockResolvedValue(term());
  remove.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('Glossary', () => {
  it('groups terms under the property they were said in', async () => {
    await renderLoaded();

    // Also present as options in the admin add form, so "at least one".
    expect(screen.getAllByText('Participants').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Systems').length).toBeGreaterThan(0);
    expect(screen.getByText('Warehouse')).toBeTruthy();
    expect(screen.getByText('The ERP')).toBeTruthy();
  });

  it('says how much each term is used', async () => {
    await renderLoaded();

    expect(screen.getByText('used 3 times')).toBeTruthy();
    expect(screen.getByText('unused')).toBeTruthy();
  });

  it('finds terms by value or description', async () => {
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('Find a term'), {
      target: { value: 'erp' },
    });

    expect(screen.queryByText('Warehouse')).toBeNull();
    expect(screen.getByText('SAP')).toBeTruthy();
  });

  it('keeps curation away from non-admins', async () => {
    await renderLoaded(false);

    expect(screen.queryByText('Add a term ahead of use')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('lets an admin add a term ahead of use', async () => {
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('Category'), {
      target: { value: 'systems' },
    });
    fireEvent.change(screen.getByLabelText('Term'), {
      target: { value: 'Workday' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add term' }));

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith({
        category: 'systems',
        value: 'Workday',
        description: null,
        visibility_status: 'always',
      });
    });
  });

  it('curates a description and visibility', async () => {
    await renderLoaded();

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const modal = within(screen.getByRole('dialog'));
    fireEvent.change(modal.getByLabelText('Description'), {
      target: { value: 'The people in the warehouse' },
    });
    fireEvent.change(modal.getByLabelText('Visibility'), {
      target: { value: 'preferred' },
    });
    fireEvent.click(modal.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('t1', {
        description: 'The people in the warehouse',
        visibility_status: 'preferred',
      });
    });
  });

  it('removal asks first and then removes', async () => {
    await renderLoaded();

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(screen.getByText(/keep their answers/i)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);

    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('t1');
    });
  });
});
