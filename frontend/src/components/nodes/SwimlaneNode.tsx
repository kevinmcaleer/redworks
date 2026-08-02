import type { NodeProps } from '@xyflow/react';
import type { SwimlaneNodeData } from '../../utils/canvasMapper';

/**
 * A horizontal band behind the canvas. Nodes belong to whichever band they sit
 * in, so dragging a node into a lane is what assigns it.
 */
export function SwimlaneNode({ data, selected }: NodeProps) {
  const lane = data as Partial<SwimlaneNodeData>;

  return (
    <div
      className={`swimlane${selected ? ' swimlane-selected' : ''}`}
      style={lane.color ? { borderColor: lane.color } : undefined}
    >
      <div
        className="swimlane-header"
        style={lane.color ? { background: lane.color } : undefined}
      >
        {lane.label || 'Untitled lane'}
        {lane.role ? <span className="swimlane-role"> · {lane.role}</span> : null}
      </div>
    </div>
  );
}
