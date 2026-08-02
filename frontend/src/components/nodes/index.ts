// The nodeTypes map lives apart from the components themselves so this module
// exports only non-components — a file mixing the two breaks React Fast
// Refresh (eslint react-refresh/only-export-components, issue #17).
import {
  DecisionNode,
  EndNode,
  StartNode,
  SubprocessNode,
  SystemNode,
  TaskNode,
} from './BpmnNodes';
import { SwimlaneNode } from './SwimlaneNode';

export const nodeTypes = {
  start: StartNode,
  end: EndNode,
  task: TaskNode,
  decision: DecisionNode,
  system: SystemNode,
  subprocess: SubprocessNode,
  swimlane: SwimlaneNode,
};

/** Node types offered in the palette, in the order they appear. */
export const NODE_PALETTE = [
  { type: 'start', label: 'Start' },
  { type: 'end', label: 'End' },
  { type: 'task', label: 'Task' },
  { type: 'decision', label: 'Decision' },
  { type: 'system', label: 'System' },
  { type: 'subprocess', label: 'Subprocess' },
] as const;
