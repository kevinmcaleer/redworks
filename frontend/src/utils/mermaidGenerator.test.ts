import { describe, it, expect } from 'vitest';
import type { Node, Edge } from '@xyflow/react';
import { generateMermaid } from './mermaidGenerator';

function node(id: string, type: string, label?: string): Node {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: label === undefined ? {} : { label },
  };
}

function edge(source: string, target: string, label?: string): Edge {
  return { id: `${source}-${target}`, source, target, label };
}

describe('generateMermaid', () => {
  it('starts with a flowchart header', () => {
    expect(generateMermaid([], [])).toBe('flowchart LR\n');
  });

  describe('node shapes', () => {
    it.each([
      ['start', 'n1(("Begin"))'],
      ['end', 'n1(("Finish"))'],
      ['task', 'n1["Begin"]'],
      ['decision', 'n1{"Begin"}'],
      ['system', 'n1[/"Begin"/]'],
      ['subprocess', 'n1[["Begin"]]'],
    ])('renders a %s node', (type, expected) => {
      const label = type === 'end' ? 'Finish' : 'Begin';
      expect(generateMermaid([node('n1', type, label)], [])).toContain(expected);
    });

    it('falls back to a task shape for unknown types', () => {
      expect(generateMermaid([node('n1', 'mystery', 'Thing')], [])).toContain('n1["Thing"]');
    });

    it('falls back to the node id when no label is set', () => {
      expect(generateMermaid([node('n1', 'task')], [])).toContain('n1["n1"]');
    });
  });

  // Issue #6 — start and end nodes previously hardcoded "Start" and "End",
  // silently discarding any custom label.
  describe('custom labels on start and end nodes', () => {
    it('keeps a renamed start node label', () => {
      const output = generateMermaid([node('n1', 'start', 'Order received')], []);

      expect(output).toContain('n1(("Order received"))');
      expect(output).not.toContain('"Start"');
    });

    it('keeps a renamed end node label', () => {
      const output = generateMermaid([node('e', 'end', 'Order shipped')], []);

      expect(output).toContain('n1(("Order shipped"))');
      expect(output).not.toContain('"End"');
    });
  });

  // Issue #7 — edge labels were interpolated raw into |...| delimiters, so a
  // pipe terminated the label early and broke the diagram.
  describe('label escaping', () => {
    it('quotes edge labels', () => {
      const nodes = [node('a', 'task', 'A'), node('b', 'task', 'B')];

      expect(generateMermaid(nodes, [edge('a', 'b', 'Yes')])).toContain('n1 -->|"Yes"| n2');
    });

    it('escapes a pipe in an edge label', () => {
      const nodes = [node('a', 'task', 'A'), node('b', 'task', 'B')];
      const output = generateMermaid(nodes, [edge('a', 'b', 'Yes | fast track')]);

      expect(output).toContain('n1 -->|"Yes #124; fast track"| n2');
      expect(output.split('-->')[1]).not.toContain('| fast track');
    });

    it('escapes a pipe in a node label', () => {
      expect(generateMermaid([node('n1', 'task', 'Approve | reject')], [])).toContain(
        'n1["Approve #124; reject"]'
      );
    });

    it('replaces double quotes so the label does not close early', () => {
      const output = generateMermaid([node('n1', 'task', 'Say "hello"')], []);

      expect(output).toContain(`n1["Say 'hello'"]`);
    });

    it('collapses newlines to a single space', () => {
      const output = generateMermaid([node('n1', 'task', 'Line one\nLine two')], []);

      expect(output).toContain('n1["Line one Line two"]');
    });

    it('collapses carriage returns in edge labels', () => {
      const nodes = [node('a', 'task', 'A'), node('b', 'task', 'B')];
      const output = generateMermaid(nodes, [edge('a', 'b', 'Yes\r\nreally')]);

      expect(output).toContain('n1 -->|"Yes really"| n2');
    });

    it('trims surrounding whitespace', () => {
      expect(generateMermaid([node('n1', 'task', '  Padded  ')], [])).toContain('n1["Padded"]');
    });
  });

  describe('edges', () => {
    it('renders an unlabelled edge without pipes', () => {
      const nodes = [node('a', 'task', 'A'), node('b', 'task', 'B')];

      expect(generateMermaid(nodes, [edge('a', 'b')])).toContain('n1 --> n2');
    });

    it('drops an edge whose endpoints are not on the canvas', () => {
      // Otherwise the output references an alias that was never defined.
      expect(generateMermaid([node('a', 'task', 'A')], [edge('a', 'ghost')])).not.toContain(
        '-->'
      );
    });

    it('renders yes/no branches from a decision', () => {
      const output = generateMermaid(
        [node('d', 'decision', 'Approved?'), node('y', 'task', 'Process'), node('n', 'task', 'Reject')],
        [edge('d', 'y', 'Yes'), edge('d', 'n', 'No')]
      );

      expect(output).toContain('n1 -->|"Yes"| n2');
      expect(output).toContain('n1 -->|"No"| n3');
    });
  });

  it('renders a full flow with nodes then edges', () => {
    // Ids become short aliases: raw ids are UUIDs once a map is saved, which
    // makes the source unreadable and useless to paste elsewhere.
    const output = generateMermaid(
      [
        node('4614ed14-95b6-4f51-8faa-69948da0524f', 'start', 'Start'),
        node('20230c0d-6032-4c2d-aab4-947e70d79308', 'task', 'Review'),
        node('e14b5db9-d829-4949-b4d9-2eac8576eb01', 'end', 'End'),
      ],
      [
        edge('4614ed14-95b6-4f51-8faa-69948da0524f', '20230c0d-6032-4c2d-aab4-947e70d79308'),
        edge(
          '20230c0d-6032-4c2d-aab4-947e70d79308',
          'e14b5db9-d829-4949-b4d9-2eac8576eb01',
          'Done'
        ),
      ]
    );

    expect(output).toBe(
      [
        'flowchart LR',
        '  n1(("Start"))',
        '  n2["Review"]',
        '  n3(("End"))',
        '',
        '  n1 --> n2',
        '  n2 -->|"Done"| n3',
      ].join('\n')
    );
  });
});
