/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import DocumentationEditor from './DocumentationEditor';

/** The editor is controlled, so a fixed value could never observe an edit. */
function Harness({
  initial = '',
  readOnly = false,
  onUploadImage = async () => ({ url: '/api/x/content', name: 'shot.png' }),
}: {
  initial?: string;
  readOnly?: boolean;
  onUploadImage?: (file: File) => Promise<{ url: string; name: string }>;
}) {
  const [value, setValue] = useState(initial);
  return (
    <DocumentationEditor
      value={value}
      readOnly={readOnly}
      onChange={setValue}
      onUploadImage={onUploadImage}
    />
  );
}

const area = () => screen.getByLabelText('Documentation') as HTMLTextAreaElement;
const preview = () => screen.getByLabelText('Documentation preview');

beforeEach(() => {
  // jsdom has no rAF scheduling worth waiting on; run the caret restore now.
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    fn(0);
    return 0;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe('the documentation editor', () => {
  it('shows what is written, rendered, beside the text', () => {
    render(<Harness initial={'## Ordering\n\nEverything queues here.'} />);

    expect(preview().innerHTML).toContain('<h2>Ordering</h2>');
    expect(preview().innerHTML).toContain('Everything queues here.');
  });

  it('renders as it is typed', () => {
    render(<Harness />);

    fireEvent.change(area(), { target: { value: '- first' } });

    expect(preview().innerHTML).toContain('<li>first</li>');
  });

  it('wraps the selection in bold', () => {
    render(<Harness initial="make this bold" />);
    area().setSelectionRange(10, 14);

    fireEvent.click(screen.getByRole('button', { name: 'B' }));

    expect(area().value).toBe('make this **bold**');
  });

  it('marks a line as a heading', () => {
    render(<Harness initial="Ordering" />);
    area().setSelectionRange(0, 0);

    fireEvent.click(screen.getByRole('button', { name: 'H' }));

    expect(area().value).toBe('## Ordering');
  });

  it('marks a line as a list item', () => {
    render(<Harness initial="first" />);
    area().setSelectionRange(0, 0);

    fireEvent.click(screen.getByRole('button', { name: '•' }));

    expect(area().value).toBe('- first');
  });

  it('inserts a link with somewhere to put the address', () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Link' }));

    expect(area().value).toBe('[link text](https://)');
  });

  it('stores a pasted image and references it', async () => {
    /** An attachment rather than bytes in a text column — and so it shows on
        the Attachments tab, which is what the issue asks for. */
    const upload = vi.fn().mockResolvedValue({ url: '/api/x/content', name: 'shot.png' });
    render(<Harness onUploadImage={upload} />);
    const file = new File(['png'], 'shot.png', { type: 'image/png' });

    fireEvent.paste(area(), {
      clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] },
    });

    await waitFor(() => expect(upload).toHaveBeenCalledWith(file));
    await waitFor(() => expect(area().value).toBe('![shot.png](/api/x/content)'));
    expect(preview().innerHTML).toContain('<img src="/api/x/content"');
  });

  it('stores a dropped image too', async () => {
    const upload = vi.fn().mockResolvedValue({ url: '/api/y/content', name: 'diagram.png' });
    render(<Harness onUploadImage={upload} />);
    const file = new File(['png'], 'diagram.png', { type: 'image/png' });

    fireEvent.drop(area(), { dataTransfer: { items: [], files: [file] } });

    await waitFor(() => expect(upload).toHaveBeenCalledWith(file));
  });

  it('ignores a pasted file that is not an image', async () => {
    const upload = vi.fn();
    render(<Harness onUploadImage={upload} />);

    fireEvent.paste(area(), {
      clipboardData: {
        items: [{ kind: 'file', type: 'application/pdf', getAsFile: () => new File([''], 'a.pdf') }],
      },
    });

    expect(upload).not.toHaveBeenCalled();
  });

  it('says so when an image could not be stored', async () => {
    const upload = vi.fn().mockRejectedValue(new Error('512MB quota reached'));
    render(<Harness onUploadImage={upload} />);

    fireEvent.drop(area(), {
      dataTransfer: {
        items: [],
        files: [new File(['png'], 'shot.png', { type: 'image/png' })],
      },
    });

    expect(await screen.findByText('512MB quota reached')).toBeTruthy();
  });

  it('offers a viewer no toolbar and no way to type', () => {
    render(<Harness initial="Read only" readOnly />);

    expect(screen.queryByRole('button', { name: 'B' })).toBeNull();
    expect(area().readOnly).toBe(true);
  });

  it('does not store an image dropped on it by a viewer', () => {
    const upload = vi.fn();
    render(<Harness readOnly onUploadImage={upload} />);

    fireEvent.drop(area(), {
      dataTransfer: {
        items: [],
        files: [new File(['png'], 'shot.png', { type: 'image/png' })],
      },
    });

    expect(upload).not.toHaveBeenCalled();
  });
});
