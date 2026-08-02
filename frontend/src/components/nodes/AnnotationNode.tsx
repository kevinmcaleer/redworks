import type { NodeProps } from '@xyflow/react';

/**
 * A note on the diagram.
 *
 * An artifact rather than a flow element: nothing sequences through it, so it
 * has no connection handles. BPMN draws annotations as an open bracket — three
 * sides of a box — precisely so they do not read as something the process
 * passes through, and that is worth keeping.
 */
export function AnnotationNode({ data, selected }: NodeProps) {
  const text = String((data as { label?: unknown })?.label ?? '');
  const attached = (data as { attachedToNodeId?: unknown })?.attachedToNodeId;

  return (
    <div
      className={`annotation${selected ? ' annotation-selected' : ''}${
        attached ? ' annotation-attached' : ''
      }`}
      title={attached ? 'Attached to an activity' : 'Free-floating note'}
    >
      {text || <span className="annotation-placeholder">Double-click to write a note</span>}
    </div>
  );
}
