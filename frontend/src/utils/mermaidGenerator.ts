import type { Node, Edge } from '@xyflow/react';

export function generateMermaid(nodes: Node[], edges: Edge[]): string {
  const lines: string[] = ['flowchart LR'];

  // Generate node definitions
  for (const node of nodes) {
    const label = (node.data?.label as string) || node.id;
    const safeLabel = label.replace(/"/g, "'");

    switch (node.type) {
      case 'start':
        lines.push(`  ${node.id}(("Start"))`);
        break;
      case 'end':
        lines.push(`  ${node.id}(("End"))`);
        break;
      case 'task':
        lines.push(`  ${node.id}["${safeLabel}"]`);
        break;
      case 'decision':
        lines.push(`  ${node.id}{"${safeLabel}"}`);
        break;
      case 'system':
        lines.push(`  ${node.id}[/"${safeLabel}"/]`);
        break;
      case 'subprocess':
        lines.push(`  ${node.id}[["${safeLabel}"]]`);
        break;
      default:
        lines.push(`  ${node.id}["${safeLabel}"]`);
    }
  }

  lines.push('');

  // Generate edge definitions
  for (const edge of edges) {
    if (edge.label) {
      lines.push(`  ${edge.source} -->|${edge.label}| ${edge.target}`);
    } else {
      lines.push(`  ${edge.source} --> ${edge.target}`);
    }
  }

  return lines.join('\n');
}
