// The nodeTypes map lives apart from the components themselves so this module
// exports only non-components — a file mixing the two breaks React Fast
// Refresh (eslint react-refresh/only-export-components, issue #17).
import {
  BoundaryErrorNode,
  DataInputNode,
  DecisionNode,
  BoundaryMessageNode,
  BoundaryTimerNode,
  CheckTaskNode,
  DecisionTaskNode,
  EndErrorNode,
  EndMessageNode,
  EndNode,
  ExclusiveGatewayNode,
  InclusiveGatewayNode,
  IntermediateMessageNode,
  IntermediateTimerNode,
  MessageTaskNode,
  ParallelGatewayNode,
  RobotTaskNode,
  StartMessageNode,
  StartNode,
  StartTimerNode,
  SubprocessNode,
  SystemNode,
  TaskNode,
  UserTaskNode,
  WaitNode,
} from './BpmnNodes';
import { SwimlaneNode } from './SwimlaneNode';
import { MilestoneColumnNode } from './MilestoneColumnNode';
import { AnnotationNode } from './AnnotationNode';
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

const KINDS: readonly string[] = ['activity', 'gateway', 'event', 'annotation', 'decision'];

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
  // Activities — the same box, told apart by an icon, because they are all
  // "work that gets done" and differ only in who or what does it.
  'activity/normal': TaskNode,
  'activity/decision': DecisionTaskNode,
  'activity/user': UserTaskNode,
  'activity/service': SystemNode,
  'activity/robot': RobotTaskNode,
  'activity/subprocess': SubprocessNode,
  'activity/check': CheckTaskNode,
  'activity/wait': WaitNode,
  'activity/message': MessageTaskNode,

  // Gateways — one diamond, a symbol for how flow branches.
  'gateway/exclusive': ExclusiveGatewayNode,
  'gateway/parallel': ParallelGatewayNode,
  'gateway/inclusive': InclusiveGatewayNode,

  // Events — a circle whose ring says when, and whose symbol says what.
  'event/start_normal': StartNode,
  'event/start_message': StartMessageNode,
  'event/start_timer': StartTimerNode,
  'event/end_normal': EndNode,
  'event/end_message': EndMessageNode,
  'event/end_error': EndErrorNode,
  'event/intermediate_message': IntermediateMessageNode,
  'event/intermediate_timer': IntermediateTimerNode,
  'event/boundary_message': BoundaryMessageNode,
  'event/boundary_timer': BoundaryTimerNode,
  'event/boundary_error': BoundaryErrorNode,

  // An artifact, not a flow element — nothing sequences through it.
  'annotation/text': AnnotationNode,

  // Decision artifacts (Roadmap 19): decisions and the data inputs they
  // consider, joined by dependency lines rather than flow.
  'decision/decision': DecisionNode,
  'decision/input': DataInputNode,

  // Grid decoration, not process elements.
  swimlane: SwimlaneNode,
  'milestone-column': MilestoneColumnNode,
};

export interface PaletteEntry {
  type: string;
  label: string;
  /** Which drawer of the palette it belongs in. */
  group: 'Tasks' | 'Gateways' | 'Events' | 'Notes';
  /**
   * Boundary events are attached to an activity rather than dropped on the
   * canvas, so they are offered where that gesture makes sense and nowhere
   * else — a boundary event on empty canvas is not a thing.
   */
  attachesToActivity?: boolean;
  /**
   * Chosen for a step on the process map. A step can be changed to or from one
   * here, but the palette, which has the BPMN event for the same thing, does
   * not offer it as another shape to drag.
   */
  forExistingSteps?: boolean;
}

/** Every element type, in the order the palette shows them. */
export const NODE_PALETTE: readonly PaletteEntry[] = [
  { type: 'activity/normal', label: 'Task', group: 'Tasks' },
  { type: 'activity/decision', label: 'Decision', group: 'Tasks' },
  { type: 'activity/user', label: 'User', group: 'Tasks' },
  { type: 'activity/service', label: 'Service', group: 'Tasks' },
  { type: 'activity/robot', label: 'Robot', group: 'Tasks' },
  { type: 'activity/subprocess', label: 'Subprocess', group: 'Tasks' },
  { type: 'activity/check', label: 'Check', group: 'Tasks', forExistingSteps: true },
  { type: 'activity/wait', label: 'Wait', group: 'Tasks', forExistingSteps: true },
  {
    type: 'activity/message',
    label: 'Send message',
    group: 'Tasks',
    forExistingSteps: true,
  },

  { type: 'gateway/exclusive', label: 'Exclusive', group: 'Gateways' },
  { type: 'gateway/parallel', label: 'Parallel', group: 'Gateways' },
  { type: 'gateway/inclusive', label: 'Inclusive', group: 'Gateways' },

  { type: 'event/start_normal', label: 'Start', group: 'Events' },
  { type: 'event/start_message', label: 'Start (message)', group: 'Events' },
  { type: 'event/start_timer', label: 'Start (timer)', group: 'Events' },
  { type: 'event/intermediate_message', label: 'Message', group: 'Events' },
  { type: 'event/intermediate_timer', label: 'Timer', group: 'Events' },
  { type: 'event/end_normal', label: 'End', group: 'Events' },
  { type: 'event/end_message', label: 'End (message)', group: 'Events' },
  { type: 'event/end_error', label: 'End (error)', group: 'Events' },

  {
    type: 'event/boundary_message',
    label: 'Boundary message',
    group: 'Events',
    attachesToActivity: true,
  },
  {
    type: 'event/boundary_timer',
    label: 'Boundary timer',
    group: 'Events',
    attachesToActivity: true,
  },
  {
    type: 'event/boundary_error',
    label: 'Boundary error',
    group: 'Events',
    attachesToActivity: true,
  },

  { type: 'annotation/text', label: 'Note', group: 'Notes' },
] as const;

export const PALETTE_GROUPS = ['Tasks', 'Gateways', 'Events', 'Notes'] as const;

/** What an element can be changed into: the other flavours of its own kind. */
export function alternativesFor(type: string | undefined): PaletteEntry[] {
  const kind = (type ?? '').split('/')[0];
  return NODE_PALETTE.filter(
    (entry) => entry.type.startsWith(`${kind}/`) && entry.type !== type
  );
}

/** Whether an element is a boundary event, which several rules single out. */
export function isBoundaryType(type: string | undefined): boolean {
  return (type ?? '').startsWith('event/boundary_');
}

export function isActivityType(type: string | undefined): boolean {
  return (type ?? '').startsWith('activity/');
}

export function isGatewayType(type: string | undefined): boolean {
  return (type ?? '').startsWith('gateway/');
}

export function carriesMessage(type: string | undefined): boolean {
  return (type ?? '').includes('message');
}

export const MAX_BOUNDARY_EVENTS = 3;
