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
import { MilestoneColumnNode } from './MilestoneColumnNode';
import type { NodeKind } from '../../services/api';

/**
 * React Flow picks a component from one string, but a node's identity is now
 * `kind` plus `subtype` (Roadmap 05, #25). The canvas flattens the pair with a
 * slash rather than inventing a third naming scheme, so the key here reads the
 * same as the two columns it comes from.
 */
export function flowType(kind: string, subtype: string): string {
  return `${kind}/${subtype}`;
}

const KINDS: readonly string[] = ['activity', 'gateway', 'event'];

/** Split a flattened type back into the pair the API expects. */
export function splitFlowType(type: string | undefined): {
  kind: NodeKind;
  subtype: string;
} {
  const [kind, subtype] = (type ?? '').split('/');
  if (kind && subtype && KINDS.includes(kind)) {
    return { kind: kind as NodeKind, subtype };
  }
  // A node whose type the canvas does not recognise still has to save as
  // something valid, and a plain activity is the least surprising box.
  return { kind: 'activity', subtype: 'normal' };
}

export const nodeTypes = {
  'event/start_normal': StartNode,
  'event/end_normal': EndNode,
  'activity/normal': TaskNode,
  'gateway/exclusive': DecisionNode,
  'activity/service': SystemNode,
  'activity/subprocess': SubprocessNode,
  swimlane: SwimlaneNode,
  'milestone-column': MilestoneColumnNode,
};

/** Node types offered in the palette, in the order they appear. */
export const NODE_PALETTE = [
  { type: 'event/start_normal', label: 'Start' },
  { type: 'event/end_normal', label: 'End' },
  { type: 'activity/normal', label: 'Task' },
  { type: 'gateway/exclusive', label: 'Decision' },
  { type: 'activity/service', label: 'System' },
  { type: 'activity/subprocess', label: 'Subprocess' },
] as const;
