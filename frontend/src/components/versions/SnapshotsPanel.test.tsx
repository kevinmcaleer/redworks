/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const list = vi.fn();
const create = vi.fn();
const restore = vi.fn();
const publish = vi.fn();
const unpublish = vi.fn();
const remove = vi.fn();

vi.mock('../../services/api', () => ({
  snapshotsApi: {
    list: (...a: unknown[]) => list(...a),
    create: (...a: unknown[]) => create(...a),
    restore: (...a: unknown[]) => restore(...a),
    publish: (...a: unknown[]) => publish(...a),
    unpublish: (...a: unknown[]) => unpublish(...a),
    remove: (...a: unknown[]) => remove(...a),
  },
}));

// Offcanvas asks the window about breakpoints; jsdom has no matchMedia.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const { default: SnapshotsPanel } = await import('./SnapshotsPanel');

function snapshot(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    map_id: 'm1',
    name: 'Before the audit',
    version: 3,
    schema_version: 1,
    created_by_label: 'Kev',
    published: false,
    created_at: '2026-08-01T10:00:00Z',
    ...over,
  };
}

function renderPanel() {
  return render(
    <SnapshotsPanel mapId="m1" onClose={() => {}} onChanged={onChanged} />
  );
}

const onChanged = vi.fn();

beforeEach(() => {
  list.mockReset().mockResolvedValue([snapshot()]);
  create.mockReset().mockResolvedValue(snapshot({ id: 's2', version: 4 }));
  restore.mockReset().mockResolvedValue(snapshot());
  publish.mockReset().mockResolvedValue(snapshot({ published: true }));
  unpublish.mockReset().mockResolvedValue(undefined);
  remove.mockReset().mockResolvedValue(undefined);
  onChanged.mockReset();
});

afterEach(cleanup);

describe('SnapshotsPanel', () => {
  it('lists versions with number, author and date', async () => {
    renderPanel();

    expect(await screen.findByText('Before the audit')).toBeTruthy();
    expect(screen.getByText('v3')).toBeTruthy();
    expect(screen.getByText(/Kev/)).toBeTruthy();
  });

  it('takes a named snapshot', async () => {
    renderPanel();
    await screen.findByText('Before the audit');

    fireEvent.change(screen.getByLabelText('Snapshot name'), {
      target: { value: 'Reviewed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith('m1', 'Reviewed');
    });
    // Taking a snapshot changes nothing anyone is looking at.
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('restore asks first, then restores and tells the shell', async () => {
    renderPanel();
    await screen.findByText('Before the audit');

    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    // The Offcanvas is a dialog too, so scope by the confirm text.
    const modal = within(
      screen.getByText(/will be overwritten/i).closest('.modal') as HTMLElement
    );
    fireEvent.click(modal.getByRole('button', { name: 'Restore' }));

    await waitFor(() => {
      expect(restore).toHaveBeenCalledWith('m1', 's1');
      expect(onChanged).toHaveBeenCalled();
    });
  });

  it('publishes a version', async () => {
    renderPanel();
    await screen.findByText('Before the audit');

    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => {
      expect(publish).toHaveBeenCalledWith('m1', 's1');
      expect(onChanged).toHaveBeenCalled();
    });
  });

  it('the published version offers Unpublish, not Delete', async () => {
    list.mockResolvedValue([snapshot({ published: true })]);
    renderPanel();
    await screen.findByText('Before the audit');

    expect(screen.getByText('published')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unpublish' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(unpublish).toHaveBeenCalledWith('m1'));
  });

  it('delete asks first', async () => {
    renderPanel();
    await screen.findByText('Before the audit');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const modal = within(
      screen.getByText(/stops being restorable/i).closest('.modal') as HTMLElement
    );
    fireEvent.click(modal.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith('m1', 's1'));
  });

  it('shows a refusal instead of pretending', async () => {
    publish.mockRejectedValue(new Error('Unpublish the other one first'));
    renderPanel();
    await screen.findByText('Before the audit');

    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    expect(await screen.findByText('Unpublish the other one first')).toBeTruthy();
  });
});
