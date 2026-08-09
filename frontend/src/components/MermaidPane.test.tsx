/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const render_ = vi.fn();
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: (...a: unknown[]) => render_(...a),
  },
}));

const { default: MermaidPane } = await import('./MermaidPane');

const CODE = 'flowchart LR\n  n1["A"]';

beforeEach(() => {
  render_.mockReset().mockResolvedValue({ svg: '<svg data-testid="svg-out"></svg>' });
});

afterEach(cleanup);

function renderPane(props: Partial<React.ComponentProps<typeof MermaidPane>> = {}) {
  return render(
    <MermaidPane code={CODE} collapsed={false} onToggle={() => {}} {...props} />
  );
}

describe('MermaidPane', () => {
  it('renders the diagram by default rather than the source', async () => {
    renderPane();

    await waitFor(() => expect(render_).toHaveBeenCalled());
    expect(screen.getByTestId('mermaid-diagram').innerHTML).toContain('<svg');
    expect(screen.queryByText(/flowchart LR/)).toBeNull();
  });

  it('passes the generated code to mermaid', async () => {
    renderPane();

    await waitFor(() => expect(render_).toHaveBeenCalled());
    expect(render_.mock.calls[0][1]).toBe(CODE);
  });

  it('toggles to the source view and back', async () => {
    renderPane();
    await waitFor(() => expect(render_).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /source/i }));
    expect(screen.getByText(/flowchart LR/)).toBeTruthy();
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /diagram/i }));
    await waitFor(() => expect(screen.getByTestId('mermaid-diagram')).toBeTruthy());
  });

  it('re-renders when the code changes', async () => {
    const { rerender } = renderPane();
    await waitFor(() => expect(render_).toHaveBeenCalledTimes(1));

    rerender(
      <MermaidPane
        code={'flowchart LR\n  n1["B"]'}
        collapsed={false}
        onToggle={() => {}}
      />
    );

    await waitFor(() => expect(render_).toHaveBeenCalledTimes(2));
  });

  it('shows a readable message and a source escape hatch when rendering fails', async () => {
    render_.mockRejectedValue(new Error('Parse error on line 2'));

    renderPane();

    expect(await screen.findByText(/could not be rendered/i)).toBeTruthy();
    expect(screen.getByText(/parse error on line 2/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /view source/i }));
    expect(screen.getByText(/flowchart LR/)).toBeTruthy();
  });

  it('does not render while collapsed', () => {
    renderPane({ collapsed: true });

    expect(render_).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /mermaid/i })).toBeTruthy();
  });

  it('expands via the collapsed handle', () => {
    const onToggle = vi.fn();
    renderPane({ collapsed: true, onToggle });

    fireEvent.click(screen.getByRole('button', { name: /mermaid/i }));

    expect(onToggle).toHaveBeenCalled();
  });

  it('copies the source to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    renderPane();
    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CODE));
    expect(await screen.findByRole('button', { name: /copied/i })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('reports a clipboard failure instead of failing silently', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('insecure origin')) },
    });

    renderPane();
    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));

    expect(await screen.findByRole('button', { name: /copy failed/i })).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
