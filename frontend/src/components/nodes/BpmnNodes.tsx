import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';

function label(props: NodeProps): string {
  return (props.data?.label as string) ?? '';
}

export function StartNode(props: NodeProps) {
  return (
    <div className="react-flow__node-start" title={label(props)}>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function EndNode(props: NodeProps) {
  return (
    <div className="react-flow__node-end" title={label(props)}>
      <Handle type="target" position={Position.Left} />
    </div>
  );
}

export function TaskNode(props: NodeProps) {
  return (
    <div className="react-flow__node-task">
      <Handle type="target" position={Position.Left} />
      <div>{label(props)}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function DecisionNode(props: NodeProps) {
  return (
    <div className="react-flow__node-decision">
      <Handle type="target" position={Position.Left} style={{ left: -5 }} />
      <div className="node-label">{label(props)}</div>
      <Handle type="source" position={Position.Right} id="yes" style={{ right: -5 }} />
      <Handle type="source" position={Position.Bottom} id="no" style={{ bottom: -5 }} />
    </div>
  );
}

export function SystemNode(props: NodeProps) {
  return (
    <div className="react-flow__node-system">
      <Handle type="target" position={Position.Left} />
      <div>{label(props)}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function SubprocessNode(props: NodeProps) {
  return (
    <div className="react-flow__node-subprocess">
      <Handle type="target" position={Position.Left} />
      <div>{label(props)}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
