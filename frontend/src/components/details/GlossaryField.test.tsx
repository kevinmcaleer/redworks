/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';

const suggest = vi.fn();

vi.mock('../../services/api', () => ({
  glossaryApi: {
    suggest: (...a: unknown[]) => suggest(...a),
  },
}));

const { default: GlossaryField, EnumeratedField } = await import('./GlossaryField');

function term(value: string, over: Record<string, unknown> = {}) {
  return { value, description: null, preferred: false, ...over };
}

/** The field is controlled; tests need somewhere for the value to live. */
function Host({
  list = false,
  initial = '',
  category = 'systems',
}: {
  list?: boolean;
  initial?: string;
  category?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <GlossaryField
      category={category}
      list={list}
      value={value}
      onChange={setValue}
      placeholder="type here"
    />
  );
}

beforeEach(() => {
  suggest.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('GlossaryField', () => {
  it('offers the glossary back while typing', async () => {
    suggest.mockResolvedValue([term('Salesforce'), term('SAP')]);
    render(<Host />);

    fireEvent.change(screen.getByPlaceholderText('type here'), {
      target: { value: 'sa' },
    });

    await waitFor(() => {
      expect(screen.getByText('Salesforce')).toBeTruthy();
      expect(screen.getByText('SAP')).toBeTruthy();
    });
    expect(suggest).toHaveBeenCalledWith('systems', 'sa');
  });

  it('marks preferred terms', async () => {
    suggest.mockResolvedValue([term('Zuora', { preferred: true })]);
    render(<Host />);

    fireEvent.change(screen.getByPlaceholderText('type here'), {
      target: { value: 'z' },
    });

    await waitFor(() => {
      expect(screen.getByTitle('Preferred term')).toBeTruthy();
    });
  });

  it('adopts a clicked suggestion as the whole value', async () => {
    suggest.mockResolvedValue([term('Salesforce')]);
    render(<Host />);
    const input = screen.getByPlaceholderText('type here') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'sales' } });
    await waitFor(() => screen.getByText('Salesforce'));
    fireEvent.mouseDown(screen.getByText('Salesforce'));

    expect(input.value).toBe('Salesforce');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('completes only the entry after the last comma for a list', async () => {
    suggest.mockResolvedValue([term('Finance Dept')]);
    render(<Host list initial="Warehouse, fin" />);
    const input = screen.getByPlaceholderText('type here') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'Warehouse, fina' } });

    await waitFor(() => {
      expect(suggest).toHaveBeenCalledWith('systems', 'fina');
    });
    fireEvent.mouseDown(screen.getByText('Finance Dept'));
    expect(input.value).toBe('Warehouse, Finance Dept');
  });

  it('adopts the highlighted term with the keyboard', async () => {
    suggest.mockResolvedValue([term('Salesforce'), term('SAP')]);
    render(<Host />);
    const input = screen.getByPlaceholderText('type here') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'sa' } });
    await waitFor(() => screen.getByText('SAP'));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(input.value).toBe('SAP');
  });

  it('does not offer back exactly what is already typed', async () => {
    suggest.mockResolvedValue([term('SAP')]);
    render(<Host />);

    fireEvent.change(screen.getByPlaceholderText('type here'), {
      target: { value: 'sap' },
    });

    await waitFor(() => expect(suggest).toHaveBeenCalled());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('typing goes on working when the glossary cannot answer', async () => {
    suggest.mockRejectedValue(new Error('down'));
    render(<Host />);
    const input = screen.getByPlaceholderText('type here') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'anything' } });

    await waitFor(() => expect(suggest).toHaveBeenCalled());
    expect(input.value).toBe('anything');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('EnumeratedField', () => {
  function SelectHost({ initial = '' }: { initial?: string }) {
    const [value, setValue] = useState(initial);
    return <EnumeratedField category="region" value={value} onChange={setValue} />;
  }

  it('offers the whole defined set as a select', async () => {
    suggest.mockResolvedValue([term('EMEA', { preferred: true }), term('APAC')]);
    render(<SelectHost />);

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'EMEA ★' })).toBeTruthy();
      expect(screen.getByRole('option', { name: 'APAC' })).toBeTruthy();
    });
    expect(suggest).toHaveBeenCalledWith('region', '', 100);
  });

  it('keeps showing a stored value that is no longer in the set', async () => {
    suggest.mockResolvedValue([term('EMEA')]);
    render(<SelectHost initial="Old Region" />);

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Old Region' })).toBeTruthy();
    });
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe(
      'Old Region'
    );
  });

  it('changing the selection reports the value', async () => {
    suggest.mockResolvedValue([term('EMEA'), term('APAC')]);
    render(<SelectHost />);
    await waitFor(() => screen.getByRole('option', { name: 'APAC' }));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'APAC' } });

    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('APAC');
  });
});
