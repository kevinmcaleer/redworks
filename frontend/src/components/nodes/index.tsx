import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';

function StartNode(_props: NodeProps) {
  return (
    <div className="react-flow__node-start">
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function EndNode(_props: NodeProps) {
  return (
    <div className="react-flow__node-end">
      <Handle type="target" position={Position.Left} />
    </div>
  );
}

function TaskNode({ data }: NodeProps) {
  return (
    <div className="react-flow__node-task">
      <Handle type="target" position={Position.Left} />
      <div>{data.label as string}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function DecisionNode({ data }: NodeProps) {
  return (
    <div className="react-flow__node-decision">
      <Handle type="target" position={Position.Left} style={{ left: -5 }} />
      <div className="node-label">{data.label as string}</div>
      <Handle type="source" position={Position.Right} id="yes" style={{ right: -5 }} />
      <Handle type="source" position={Position.Bottom} id="no" style={{ bottom: -5 }} />
    </div>
  );
}

function SystemNode({ data }: NodeProps) {
  return (
    <div className="react-flow__node-system">
      <Handle type="target" position={Position.Left} />
      <div>{data.label as string}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function SubprocessNode({ data }: NodeProps) {
  return (
    <div className="react-flow__node-subprocess">
      <Handle type="target" position={Position.Left} />
      <div>{data.label as string}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const nodeTypes = {
  start: StartNode,
  end: EndNode,
  task: TaskNode,
  decision: DecisionNode,
  system: SystemNode,
  subprocess: SubprocessNode,
};
