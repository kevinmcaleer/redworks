import type { Node, Edge } from '@xyflow/react';
import type { DiscoveryActivity, DiscoveryMilestone } from '../services/api';

/**
 * Makes a label safe to embed in Mermaid source.
 *
 * Double quotes would close the label early, and pipes terminate an edge
 * label's `|...|` delimiters. Mermaid renders `#124;` as a literal pipe, so the
 * character survives the round trip rather than being dropped.
 */
function escapeLabel(label: string): string {
  return label
    .replace(/"/g, "'")
    .replace(/\|/g, '#124;')
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim();
}

function nodeLabel(node: Node): string {
  const label = (node.data?.label as string) || node.id;
  return escapeLabel(label);
}

/**
 * Mermaid has fewer shapes than BPMN, so several element types share one and
 * are told apart by a prefix on the label. That is honest about what Mermaid
 * can express — the canvas is the source of truth and this is a best-effort
 * export, as it has been since Roadmap 01.
 *
 * Mirrors `_PREFIXES` in `backend/app/services/mermaid.py`.
 */
const PREFIXES: Record<string, string> = {
  'activity/decision': 'Decision: ',
  'activity/user': 'User: ',
  'activity/robot': 'Robot: ',
  'activity/check': 'Check: ',
  'activity/wait': 'Wait: ',
  'activity/message': 'Message: ',
  'event/start_message': 'Message: ',
  'event/start_timer': 'Timer: ',
  'event/end_message': 'Message: ',
  'event/end_error': 'Error: ',
  'event/intermediate_message': 'Message: ',
  'event/intermediate_timer': 'Timer: ',
  'event/boundary_message': 'Message: ',
  'event/boundary_timer': 'Timer: ',
  'event/boundary_error': 'Error: ',
};

const LOOP_SUFFIX: Record<string, string> = {
  simple: ' ↻',
  multi_instance: ' ⫴',
};

const MESSAGE_TYPES = new Set([
  'event/start_message',
  'event/end_message',
  'event/intermediate_message',
  'event/boundary_message',
]);

/** The label as Mermaid should show it, with what the shape cannot say. */
function decoratedLabel(node: Node): string {
  const label = nodeLabel(node);
  const type = node.type ?? '';
  const prefix = PREFIXES[type] ?? '';

  const data = (node.data ?? {}) as {
    loop?: unknown;
    external_participant?: unknown;
    linkedMapId?: unknown;
    linked_map_deleted?: unknown;
  };
  let suffix =
    type.startsWith('activity/') && typeof data.loop === 'string'
      ? (LOOP_SUFFIX[data.loop] ?? '')
      : '';

  // A step that calls another process, and one whose target has been deleted.
  // Mermaid has no shape for either, so the fact rides on the label rather than
  // being dropped — a linked process drawn as an ordinary task would claim the
  // detail lives here when it does not.
  if (typeof data.linkedMapId === 'string' && data.linkedMapId) suffix += ' ↗';
  else if (data.linked_map_deleted) suffix += ' ⚠';

  if (MESSAGE_TYPES.has(type) && typeof data.external_participant === 'string') {
    const party = escapeLabel(data.external_participant);
    if (party) suffix += ` (${party})`;
  }

  return `${prefix}${label}${suffix}`;
}

/**
 * One node's shape, keyed on its React Flow type.
 *
 * React Flow needs a single string to pick a component, so the canvas carries
 * `kind/subtype` flattened into one — see `flowType` in components/nodes. An
 * unrecognised type falls through to the plain activity box, so a map authored
 * by a newer version still renders.
 */
function nodeDefinition(node: Node, alias: string, indent = '  '): string {
  const label = decoratedLabel(node);
  const type = node.type ?? '';

  // Circles, as BPMN draws every event. Which kind rides on the prefix,
  // because Mermaid has one circle.
  if (type.startsWith('event/')) return `${indent}${alias}(("${label}"))`;

  switch (type) {
    case 'gateway/exclusive':
    case 'gateway/parallel':
    case 'gateway/inclusive':
      return `${indent}${alias}{"${label}"}`;
    case 'activity/service':
      return `${indent}${alias}[/"${label}"/]`;
    case 'activity/subprocess':
      return `${indent}${alias}[["${label}"]]`;
    default:
      return `${indent}${alias}["${label}"]`;
  }
}

/**
 * A boundary event drawn as a dotted line back to its activity.
 *
 * Mermaid cannot draw an event sitting on an activity's edge, so the
 * attachment is shown as the relationship it is rather than being dropped — an
 * unattached exception event would read as part of the main flow.
 */
function attachmentDefinition(node: Node, aliases: Map<string, string>): string | null {
  const attachedTo = (node.data as { attachedToNodeId?: unknown } | undefined)
    ?.attachedToNodeId;
  if (typeof attachedTo !== 'string' || !aliases.has(attachedTo)) return null;
  return `  ${aliases.get(attachedTo)} -.- ${aliases.get(node.id)}`;
}

function edgeDefinition(edge: Edge, aliases: Map<string, string>): string {
  const source = aliases.get(edge.source);
  const target = aliases.get(edge.target);

  if (!edge.label) {
    return `  ${source} --> ${target}`;
  }

  const label = escapeLabel(String(edge.label));
  return `  ${source} -->|"${label}"| ${target}`;
}

/**
 * Render nodes and edges as a Mermaid flowchart.
 *
 * Node ids become short aliases (n1, n2, …). Raw ids are valid Mermaid but
 * they are UUIDs once a map has been saved, which makes the source unreadable
 * and useless to paste elsewhere. Mirrors `backend/app/services/mermaid.py`.
 */
function parentOf(node: Node): string | null {
  const parent = (node.data as { parentNodeId?: unknown } | undefined)?.parentNodeId;
  return typeof parent === 'string' ? parent : null;
}

function isCollapsed(node: Node): boolean {
  return (node.data as { collapsed?: unknown } | undefined)?.collapsed === true;
}

/**
 * Everything inside a subprocess that is drawn shut.
 *
 * Collapsing is how a map says "read this as one step", so what is inside is
 * not merely undrawn — it is out of the picture for the export too. Mirrors
 * `hidden_by_collapse` in `backend/app/services/hierarchy.py`.
 */
export function hiddenByCollapse(nodes: Node[]): Set<string> {
  const childrenOf = new Map<string, Node[]>();
  for (const node of nodes) {
    const parent = parentOf(node);
    if (parent) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node]);
  }

  const hidden = new Set<string>();
  const bury = (id: string): void => {
    for (const child of childrenOf.get(id) ?? []) {
      if (hidden.has(child.id)) continue;
      hidden.add(child.id);
      bury(child.id);
    }
  };
  for (const node of nodes) if (isCollapsed(node)) bury(node.id);
  return hidden;
}

/**
 * Nodes at one level, with an expanded subprocess drawn as a subgraph.
 *
 * A subgraph here and indentation in the discovery map is not an
 * inconsistency: the outline shows one level of indent for a step that has
 * steps, while the diagram has to show flow lines crossing into and out of the
 * subprocess, and a box is the only thing in Mermaid that they can cross.
 */
function diagramLines(
  parentId: string | null,
  nodes: Node[],
  aliases: Map<string, string>,
  indent: string
): string[] {
  const lines: string[] = [];
  for (const node of nodes) {
    if (parentOf(node) !== parentId) continue;
    const alias = aliases.get(node.id)!;
    const children = nodes.filter((child) => parentOf(child) === node.id);
    if (children.length) {
      lines.push(`${indent}subgraph ${alias}["${decoratedLabel(node)}"]`);
      lines.push(...diagramLines(node.id, nodes, aliases, `${indent}  `));
      lines.push(`${indent}end`);
    } else {
      lines.push(nodeDefinition(node, alias, indent));
    }
  }
  return lines;
}

export function generateMermaid(nodes: Node[], edges: Edge[]): string {
  const hidden = hiddenByCollapse(nodes);
  const shown = nodes.filter((node) => !hidden.has(node.id));
  const aliases = new Map(shown.map((node, index) => [node.id, `n${index + 1}`]));
  const present = new Set(shown.map((node) => node.id));

  return [
    'flowchart LR',
    ...diagramLines(null, shown, aliases, '  '),
    // Work nested under something not on this map — a fragment left behind by
    // an edit elsewhere — is still drawn, at the top level, rather than
    // silently disappearing from the export.
    ...shown
      .filter((node) => {
        const parent = parentOf(node);
        return parent !== null && !present.has(parent);
      })
      .map((node) => nodeDefinition(node, aliases.get(node.id)!)),
    '',
    // A dangling edge would reference an alias that was never defined.
    ...edges
      .filter((edge) => aliases.has(edge.source) && aliases.has(edge.target))
      .map((edge) => edgeDefinition(edge, aliases)),
    ...shown
      .map((node) => attachmentDefinition(node, aliases))
      .filter((line): line is string => line !== null),
  ].join('\n');
}

// ---------------------------------------------------------- discovery map

/** Assigns a1, a2, … in the order the outline reads, depth-first. */
function assignAliases(
  activities: DiscoveryActivity[],
  aliases: Map<DiscoveryActivity, string>
): void {
  for (const activity of activities) {
    aliases.set(activity, `a${aliases.size + 1}`);
    assignAliases(activity.children, aliases);
  }
}

/**
 * One activity per line, its children indented beneath it.
 *
 * Nesting is indentation rather than a subgraph per parent: a subgraph would
 * draw a box around every activity that happens to have steps, which is a lot
 * of boxes for something the outline shows as one level of indent.
 */
function activityLines(
  activities: DiscoveryActivity[],
  aliases: Map<DiscoveryActivity, string>,
  depth: number
): string[] {
  return activities.flatMap((activity) => [
    `${'  '.repeat(depth + 1)}${aliases.get(activity)}["${escapeLabel(activity.label)}"]`,
    ...activityLines(activity.children, aliases, depth + 1),
  ]);
}

/**
 * Render the discovery map: a subgraph per milestone, activities inside.
 *
 * Activities in no milestone are grouped last under "Unassigned", the same
 * place the editor shows them, rather than being left out of the picture.
 * Mirrors `generate_discovery_mermaid` in `backend/app/services/mermaid.py`.
 */
export function generateDiscoveryMermaid(
  milestones: DiscoveryMilestone[],
  unassigned: DiscoveryActivity[]
): string {
  const aliases = new Map<DiscoveryActivity, string>();
  for (const milestone of milestones) assignAliases(milestone.activities, aliases);
  assignAliases(unassigned, aliases);

  const lines = ['flowchart TB'];

  milestones.forEach((milestone, index) => {
    lines.push(`  subgraph m${index + 1}["${escapeLabel(milestone.name)}"]`);
    lines.push(...activityLines(milestone.activities, aliases, 1));
    lines.push('  end');
  });

  if (unassigned.length) {
    lines.push('  subgraph unassigned["Unassigned"]');
    lines.push(...activityLines(unassigned, aliases, 1));
    lines.push('  end');
  }

  return lines.join('\n');
}
