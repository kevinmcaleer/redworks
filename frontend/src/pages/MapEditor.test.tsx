/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, createEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

/**
 * Pan/zoom conversion that React Flow would normally apply. Chosen so a
 * hardcoded `clientX - 250` offset can never coincidentally produce the same
 * answer.
 */
const screenToFlowPosition = vi.fn(({ x, y }: { x: number; y: number }) => ({
  x: (x - 40) / 2,
  y: (y - 15) / 2,
}));

// React Flow renders a real canvas with viewport measurement, which jsdom
// cannot provide. Only the drop plumbing matters here.
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({
    children,
    onDrop,
    onDragOver,
  }: {
    children?: ReactNode;
    onDrop?: (e: React.DragEvent) => void;
    onDragOver?: (e: React.DragEvent) => void;
  }) => (
    <div data-testid="canvas" onDrop={onDrop} onDragOver={onDragOver}>
      {children}
    </div>
  ),
  ReactFlowProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useReactFlow: () => ({ screenToFlowPosition }),
  Controls: () => null,
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  BackgroundVariant: { Dots: 'dots' },
  applyNodeChanges: (_changes: unknown, nodes: unknown) => nodes,
  applyEdgeChanges: (_changes: unknown, edges: unknown) => edges,
  addEdge: (_connection: unknown, edges: unknown) => edges,
}));

const { default: MapEditor } = await import('./MapEditor');

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/maps/abc']}>
      <MapEditor />
    </MemoryRouter>
  );
}

/**
 * jsdom does not implement DragEvent, so fireEvent falls back to a plain Event
 * and silently discards clientX/clientY from the init dict. They have to be
 * defined on the event object directly.
 */
function dropNode(type: string, clientX: number, clientY: number) {
  const canvas = screen.getByTestId('canvas');
  const event = createEvent.drop(canvas, {
    dataTransfer: { getData: () => type },
  });

  Object.defineProperty(event, 'clientX', { value: clientX });
  Object.defineProperty(event, 'clientY', { value: clientY });

  fireEvent(canvas, event);
}

describe('MapEditor drag and drop', () => {
  // Auto-cleanup only registers when vitest globals are enabled, which they
  // are not here.
  afterEach(cleanup);

  beforeEach(() => {
    screenToFlowPosition.mockClear();
  });

  // Issue #8 — the drop handler previously used `event.clientX - 250`, a
  // hardcoded offset that only held at default pan and 100% zoom.
  it('converts the drop point through the viewport transform', () => {
    renderEditor();

    dropNode('task', 500, 300);

    expect(screenToFlowPosition).toHaveBeenCalledWith({ x: 500, y: 300 });
  });

  it('does not apply a hardcoded offset to the drop coordinates', () => {
    renderEditor();

    dropNode('task', 500, 300);

    const [received] = screenToFlowPosition.mock.calls[0];
    expect(received.x).not.toBe(500 - 250);
    expect(received.y).not.toBe(300 - 100);
  });

  it('adds the dropped node to the canvas', () => {
    renderEditor();
    const before = screen.getByText(/flowchart LR/).textContent ?? '';

    dropNode('decision', 500, 300);

    const after = screen.getByText(/flowchart LR/).textContent ?? '';
    expect(after.split('\n').length).toBeGreaterThan(before.split('\n').length);
    expect(after).toContain('{"Decision"}');
  });

  it('labels the dropped node from its type', () => {
    renderEditor();

    dropNode('subprocess', 100, 100);

    expect(screen.getByText(/flowchart LR/).textContent).toContain('[["Subprocess"]]');
  });

  it('ignores a drop that carries no node type', () => {
    renderEditor();

    fireEvent.drop(screen.getByTestId('canvas'), {
      clientX: 500,
      clientY: 300,
      dataTransfer: { getData: () => '' },
    });

    expect(screenToFlowPosition).not.toHaveBeenCalled();
  });
});
