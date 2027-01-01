// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { step } from '../../test/outlines';
import StepKindPicker from './StepKindPicker';

const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });

afterEach(cleanup);

describe('choosing the kind of step', () => {
  it('starts as a task, and passes on what is chosen', () => {
    const onPick = vi.fn();
    render(<StepKindPicker step={step('a', 'Pack')} readOnly={false} onPick={onPick} />);

    expect(radio('Task').checked).toBe(true);
    fireEvent.click(radio('Wait'));

    expect(onPick).toHaveBeenCalledWith('wait');
  });

  it('says why a question cannot be a plain task', () => {
    render(<StepKindPicker step={step('a', 'Ready?')} readOnly={false} onPick={vi.fn()} />);

    expect(radio('Decision').checked).toBe(true);
    expect(radio('Task').disabled).toBe(true);
    expect(radio('Check').disabled).toBe(false);
    expect(screen.getByText(/Take the “\?” off/)).toBeTruthy();
  });

  it('lets a chosen decision go back to a task', () => {
    render(
      <StepKindPicker
        step={step('a', 'Stock level', { subtype: 'decision' })}
        readOnly={false}
        onPick={vi.fn()}
      />
    );

    expect(radio('Task').disabled).toBe(false);
  });
});
