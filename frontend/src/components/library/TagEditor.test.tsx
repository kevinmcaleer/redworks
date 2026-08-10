/** @vitest-environment jsdom */
/**
 * The tag chip editor.
 *
 * Its whole job is reuse: a tag the organisation already files under must come
 * back as that tag, not as a second spelling of it. Everything here is about
 * what reaches `onChange`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const suggest = vi.fn();

vi.mock('../../services/api', () => ({
  tagsApi: { suggest: (...a: unknown[]) => suggest(...a) },
}));

import TagEditor from './TagEditor';

const onChange = vi.fn();

function renderEditor(props: Partial<Parameters<typeof TagEditor>[0]> = {}) {
  return render(
    <TagEditor tags={['finance']} onChange={onChange} {...props} />
  );
}

/** Open the input and type into it. */
async function typeTag(text: string) {
  fireEvent.click(screen.getByRole('button', { name: '+ tag' }));
  fireEvent.change(screen.getByLabelText('New tag'), { target: { value: text } });
}

beforeEach(() => {
  vi.clearAllMocks();
  suggest.mockResolvedValue([]);
});

afterEach(cleanup);

describe('what it renders at all', () => {
  it('renders nothing when read-only and compact — there is no affordance left', () => {
    const { container } = renderEditor({ readOnly: true, compact: true });

    expect(container.firstChild).toBeNull();
  });

  it('shows a chip per tag', () => {
    renderEditor({ tags: ['finance', 'core'] });

    expect(screen.getByText('finance')).toBeTruthy();
    expect(screen.getByText('core')).toBeTruthy();
  });

  it('hides the chips in compact mode, keeping only the add affordance', () => {
    renderEditor({ compact: true });

    expect(screen.queryByText('finance')).toBeNull();
    expect(screen.getByRole('button', { name: '+ tag' })).toBeTruthy();
  });

  it('offers no editing at all when read-only', () => {
    renderEditor({ readOnly: true });

    expect(screen.getByText('finance')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ tag' })).toBeNull();
    expect(screen.queryByLabelText('Remove tag finance')).toBeNull();
  });
});

describe('removing', () => {
  it('drops just that tag', () => {
    renderEditor({ tags: ['finance', 'core'] });

    fireEvent.click(screen.getByLabelText('Remove tag finance'));

    expect(onChange).toHaveBeenCalledWith(['core']);
  });
});

describe('adding', () => {
  it('opens an input', () => {
    renderEditor();

    fireEvent.click(screen.getByRole('button', { name: '+ tag' }));

    expect(screen.getByLabelText('New tag')).toBeTruthy();
  });

  it('commits what was typed on Enter', async () => {
    renderEditor();

    await typeTag('legal');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(['finance', 'legal']);
  });

  it('trims what was typed', async () => {
    renderEditor();

    await typeTag('  legal  ');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(['finance', 'legal']);
  });

  it('refuses a tag the artifact already has, whatever the casing', async () => {
    renderEditor();

    await typeTag('FINANCE');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('ignores an empty commit', async () => {
    renderEditor();

    await typeTag('   ');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('abandons the input on Escape', async () => {
    renderEditor();

    await typeTag('legal');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Escape' });

    expect(screen.queryByLabelText('New tag')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('reuse', () => {
  it('offers what the organisation already files under', async () => {
    suggest.mockResolvedValue(['Finance', 'Financial crime']);
    renderEditor({ tags: [] });

    await typeTag('fin');

    expect(await screen.findByText('Financial crime')).toBeTruthy();
    expect(suggest).toHaveBeenCalledWith('fin');
  });

  it('takes the existing casing when the typed tag is the same word', async () => {
    // The whole point: typing "finance" must not create a second spelling of
    // an existing "Finance".
    suggest.mockResolvedValue(['Finance']);
    renderEditor({ tags: [] });

    await typeTag('finance');
    await screen.findByRole('option');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(['Finance']);
  });

  it('keeps what was typed when the offer is a different word', async () => {
    suggest.mockResolvedValue(['Financial crime']);
    renderEditor({ tags: [] });

    await typeTag('fin');
    await screen.findByRole('option');
    fireEvent.keyDown(screen.getByLabelText('New tag'), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(['fin']);
  });

  it('commits an offer that is clicked', async () => {
    suggest.mockResolvedValue(['Financial crime']);
    renderEditor({ tags: [] });

    await typeTag('fin');
    fireEvent.mouseDown(await screen.findByRole('option'));

    expect(onChange).toHaveBeenCalledWith(['Financial crime']);
  });

  it('asks for nothing on an empty box, and clears any standing offers', async () => {
    suggest.mockResolvedValue(['Finance']);
    renderEditor({ tags: [] });
    await typeTag('fin');
    await screen.findByRole('option');

    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: '' } });

    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    expect(suggest).toHaveBeenCalledTimes(1);
  });

  it('shows no offers when the lookup fails', async () => {
    suggest.mockRejectedValue(new Error('offline'));
    renderEditor({ tags: [] });

    await typeTag('fin');

    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
  });
});

describe('losing focus', () => {
  it('closes the input shortly after blur, so a click on an offer still lands', async () => {
    vi.useFakeTimers();
    try {
      renderEditor();
      fireEvent.click(screen.getByRole('button', { name: '+ tag' }));

      fireEvent.blur(screen.getByLabelText('New tag'));
      expect(screen.getByLabelText('New tag')).toBeTruthy();

      act(() => vi.advanceTimersByTime(200));
      expect(screen.queryByLabelText('New tag')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
