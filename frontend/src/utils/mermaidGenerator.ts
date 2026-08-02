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
 * One node's shape, keyed on its React Flow type.
 *
 * React Flow needs a single string to pick a component, so the canvas carries
 * `kind/subtype` flattened into one — see `flowTypeFor` in canvasMapper. An
 * unrecognised type falls through to the plain activity box, so a map authored
 * by a newer version still renders.
 */
function nodeDefinition(node: Node, alias: string, indent = '  '): string {
  const label = nodeLabel(node);

  switch (node.type) {
    case 'event/start_normal':
    case 'event/end_normal':
      return `${indent}${alias}(("${label}"))`;
    case 'gateway/exclusive':
      return `${indent}${alias}{"${label}"}`;
    case 'activity/service':
      return `${indent}${alias}[/"${label}"/]`;
    case 'activity/subprocess':
      return `${indent}${alias}[["${label}"]]`;
    default:
      return `${indent}${alias}["${label}"]`;
  }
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
export function generateMermaid(nodes: Node[], edges: Edge[]): string {
  const aliases = new Map(nodes.map((node, index) => [node.id, `n${index + 1}`]));

  return [
    'flowchart LR',
    ...nodes.map((node) => nodeDefinition(node, aliases.get(node.id)!)),
    '',
    // A dangling edge would reference an alias that was never defined.
    ...edges
      .filter((edge) => aliases.has(edge.source) && aliases.has(edge.target))
      .map((edge) => edgeDefinition(edge, aliases)),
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
