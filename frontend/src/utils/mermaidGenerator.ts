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

function nodeDefinition(node: Node): string {
  const label = nodeLabel(node);

  switch (node.type) {
    case 'start':
    case 'end':
      return `  ${node.id}(("${label}"))`;
    case 'decision':
      return `  ${node.id}{"${label}"}`;
    case 'system':
      return `  ${node.id}[/"${label}"/]`;
    case 'subprocess':
      return `  ${node.id}[["${label}"]]`;
    case 'task':
    default:
      return `  ${node.id}["${label}"]`;
  }
}

function edgeDefinition(edge: Edge): string {
  if (!edge.label) {
    return `  ${edge.source} --> ${edge.target}`;
  }

  const label = escapeLabel(String(edge.label));
  return `  ${edge.source} -->|"${label}"| ${edge.target}`;
}

export function generateMermaid(nodes: Node[], edges: Edge[]): string {
  return [
    'flowchart LR',
    ...nodes.map(nodeDefinition),
    '',
    ...edges.map(edgeDefinition),
  ].join('\n');
}
