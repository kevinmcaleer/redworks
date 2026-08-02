import type { Node, Edge } from '@xyflow/react';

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

function nodeDefinition(node: Node, alias: string): string {
  const label = nodeLabel(node);

  switch (node.type) {
    case 'start':
    case 'end':
      return `  ${alias}(("${label}"))`;
    case 'decision':
      return `  ${alias}{"${label}"}`;
    case 'system':
      return `  ${alias}[/"${label}"/]`;
    case 'subprocess':
      return `  ${alias}[["${label}"]]`;
    case 'task':
    default:
      return `  ${alias}["${label}"]`;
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
