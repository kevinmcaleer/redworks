/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const doSearch = vi.fn();

vi.mock('../services/api', () => ({
  searchApi: {
    search: (...a: unknown[]) => doSearch(...a),
    csvUrl: (q: string) => `/api/search?q=${q}&format=csv`,
  },
  spacesApi: {
    list: () =>
      Promise.resolve([
        {
          id: 's1',
          name: 'Finance',
          parent_space_id: null,
          archived: false,
          tags: [],
        },
      ]),
  },
}));

const { default: Search } = await import('./Search');

function result(over: Record<string, unknown> = {}) {
  return {
    artifact_type: 'blueprint',
    id: 'm1',
    name: 'Budget process',
    space_id: 's1',
    space_name: 'Finance',
    matched_in: ['property'],
    status: 'draft',
    published: false,
    ...over,
  };
}

function renderSearch(path = '/search') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Search />
    </MemoryRouter>
  );
}

beforeEach(() => {
  doSearch.mockReset().mockResolvedValue({ results: [result()], total: 1 });
});

afterEach(cleanup);

describe('Search', () => {
  it('searches and says where each result matched', async () => {
    renderSearch();

    fireEvent.change(screen.getByLabelText('Search term'), {
      target: { value: 'Finance' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('Budget process')).toBeTruthy();
    expect(screen.getByText(/matched: property/)).toBeTruthy();
    expect(screen.getByText(/1 result for/)).toBeTruthy();
  });

  it('passes the filters through', async () => {
    renderSearch();
    fireEvent.change(screen.getByLabelText('Search term'), {
      target: { value: 'Finance' },
    });
    fireEvent.change(screen.getByLabelText('Publication'), {
      target: { value: 'true' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(doSearch).toHaveBeenCalledWith(
        'Finance',
        expect.objectContaining({ published: true })
      );
    });
  });

  it('offers the CSV of what was asked', async () => {
    renderSearch();
    fireEvent.change(screen.getByLabelText('Search term'), {
      target: { value: 'Finance' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('Budget process');

    const link = screen.getByRole('link', { name: /download csv/i });
    expect(link.getAttribute('href')).toContain('format=csv');
  });

  it('runs straight away when the address carries a query', async () => {
    renderSearch('/search?q=ombudsman');

    await waitFor(() => {
      expect(doSearch).toHaveBeenCalledWith('ombudsman', expect.anything());
    });
  });
});
