// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProcessName from './ProcessName';

function open(onRename: (name: string) => Promise<void>) {
  render(
    <ProcessName
      name="Untitled process"
      readOnly={false}
      isNew
      onRename={onRename}
      onDone={vi.fn()}
    />,
  );
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Process name' });
}

afterEach(cleanup);

describe('ProcessName', () => {
  it('saves the name when the box is left', async () => {
    const onRename = vi.fn().mockResolvedValue(undefined);
    const box = open(onRename);

    fireEvent.change(box, { target: { value: ' Create Quality Log ' } });
    fireEvent.blur(box);

    await waitFor(() => expect(onRename).toHaveBeenCalledWith('Create Quality Log'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why a name was refused, until another is typed', async () => {
    const box = open(vi.fn().mockRejectedValue(new Error('Name already used')));

    fireEvent.change(box, { target: { value: 'Invoicing' } });
    fireEvent.blur(box);

    expect((await screen.findByRole('alert')).textContent).toBe('Name already used');
    expect(box.value).toBe('Untitled process');

    fireEvent.change(box, { target: { value: 'Invoicing 2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
