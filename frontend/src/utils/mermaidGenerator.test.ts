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
      const output = generateMermaid([node('n2', 'end', 'Order shipped')], []);

      expect(output).toContain('n2(("Order shipped"))');
      expect(output).not.toContain('"End"');
    });
  });

  // Issue #7 — edge labels were interpolated raw into |...| delimiters, so a
  // pipe terminated the label early and broke the diagram.
  describe('label escaping', () => {
    it('quotes edge labels', () => {
      expect(generateMermaid([], [edge('a', 'b', 'Yes')])).toContain('a -->|"Yes"| b');
    });

    it('escapes a pipe in an edge label', () => {
      const output = generateMermaid([], [edge('a', 'b', 'Yes | fast track')]);

      expect(output).toContain('a -->|"Yes #124; fast track"| b');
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
      const output = generateMermaid([], [edge('a', 'b', 'Yes\r\nreally')]);

      expect(output).toContain('a -->|"Yes really"| b');
    });

    it('trims surrounding whitespace', () => {
      expect(generateMermaid([node('n1', 'task', '  Padded  ')], [])).toContain('n1["Padded"]');
    });
  });

  describe('edges', () => {
    it('renders an unlabelled edge without pipes', () => {
      expect(generateMermaid([], [edge('a', 'b')])).toContain('a --> b');
    });

    it('renders yes/no branches from a decision', () => {
      const output = generateMermaid(
        [node('d', 'decision', 'Approved?'), node('y', 'task', 'Process'), node('n', 'task', 'Reject')],
        [edge('d', 'y', 'Yes'), edge('d', 'n', 'No')]
      );

      expect(output).toContain('d -->|"Yes"| y');
      expect(output).toContain('d -->|"No"| n');
    });
  });

  it('renders a full flow with nodes then edges', () => {
    const output = generateMermaid(
      [node('1', 'start', 'Start'), node('2', 'task', 'Review'), node('3', 'end', 'End')],
      [edge('1', '2'), edge('2', '3', 'Done')]
    );

    expect(output).toBe(
      [
        'flowchart LR',
        '  1(("Start"))',
        '  2["Review"]',
        '  3(("End"))',
        '',
        '  1 --> 2',
        '  2 -->|"Done"| 3',
      ].join('\n')
    );
  });
});
