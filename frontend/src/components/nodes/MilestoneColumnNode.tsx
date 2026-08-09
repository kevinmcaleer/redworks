import type { NodeProps } from '@xyflow/react';

export interface MilestoneColumnData {
  label: string;
  /** Column bands alternate shading so adjacent stages are told apart. */
  alternate: boolean;
}

/**
 * A vertical band behind the canvas, one per milestone.
 *
 * Together with the lane rows this makes the diagram a grid rather than a free
 * canvas: an activity's column says when it happens and its row says who does
 * it. Purely decorative — placement is decided by `utils/diagramGrid`, not by
 * what a node happens to overlap.
 */
export function MilestoneColumnNode({ data }: NodeProps) {
  const column = data as unknown as MilestoneColumnData;

  return (
    <div className={`milestone-column${column.alternate ? ' milestone-column-alt' : ''}`}>
      <div className="milestone-column-header">{column.label || 'Untitled stage'}</div>
    </div>
  );
}
