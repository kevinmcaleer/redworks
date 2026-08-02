import { describe, it, expect } from 'vitest';
import type { Node, Edge } from '@xyflow/react';
import { generateDiscoveryMermaid, generateMermaid } from './mermaidGenerator';
import type { DiscoveryActivity, DiscoveryMilestone } from '../services/api';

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
      ['event/start_normal', 'n1(("Begin"))'],
      ['event/end_normal', 'n1(("Finish"))'],
      ['activity/normal', 'n1["Begin"]'],
      ['gateway/exclusive', 'n1{"Begin"}'],
      ['activity/service', 'n1[/"Begin"/]'],
      ['activity/subprocess', 'n1[["Begin"]]'],
    ])('renders a %s node', (type, expected) => {
      const label = type === 'event/end_normal' ? 'Finish' : 'Begin';
      expect(generateMermaid([node('n1', type, label)], [])).toContain(expected);
    });

    it('falls back to a task shape for unknown types', () => {
      expect(generateMermaid([node('n1', 'mystery', 'Thing')], [])).toContain('n1["Thing"]');
    });

    it('falls back to the node id when no label is set', () => {
      expect(generateMermaid([node('n1', 'activity/normal')], [])).toContain('n1["n1"]');
    });
  });

  // Issue #6 — start and end nodes previously hardcoded "Start" and "End",
  // silently discarding any custom label.
  describe('custom labels on start and end nodes', () => {
    it('keeps a renamed start node label', () => {
      const output = generateMermaid([node('n1', 'event/start_normal', 'Order received')], []);

      expect(output).toContain('n1(("Order received"))');
      expect(output).not.toContain('"Start"');
    });

    it('keeps a renamed end node label', () => {
      const output = generateMermaid([node('e', 'event/end_normal', 'Order shipped')], []);

      expect(output).toContain('n1(("Order shipped"))');
      expect(output).not.toContain('"End"');
    });
  });

  // Issue #7 — edge labels were interpolated raw into |...| delimiters, so a
  // pipe terminated the label early and broke the diagram.
  describe('label escaping', () => {
    it('quotes edge labels', () => {
      const nodes = [node('a', 'activity/normal', 'A'), node('b', 'activity/normal', 'B')];

      expect(generateMermaid(nodes, [edge('a', 'b', 'Yes')])).toContain('n1 -->|"Yes"| n2');
    });

    it('escapes a pipe in an edge label', () => {
      const nodes = [node('a', 'activity/normal', 'A'), node('b', 'activity/normal', 'B')];
      const output = generateMermaid(nodes, [edge('a', 'b', 'Yes | fast track')]);

      expect(output).toContain('n1 -->|"Yes #124; fast track"| n2');
      expect(output.split('-->')[1]).not.toContain('| fast track');
    });

    it('escapes a pipe in a node label', () => {
      expect(generateMermaid([node('n1', 'activity/normal', 'Approve | reject')], [])).toContain(
        'n1["Approve #124; reject"]'
      );
    });

    it('replaces double quotes so the label does not close early', () => {
      const output = generateMermaid([node('n1', 'activity/normal', 'Say "hello"')], []);

      expect(output).toContain(`n1["Say 'hello'"]`);
    });

    it('collapses newlines to a single space', () => {
      const output = generateMermaid([node('n1', 'activity/normal', 'Line one\nLine two')], []);

      expect(output).toContain('n1["Line one Line two"]');
    });

    it('collapses carriage returns in edge labels', () => {
      const nodes = [node('a', 'activity/normal', 'A'), node('b', 'activity/normal', 'B')];
      const output = generateMermaid(nodes, [edge('a', 'b', 'Yes\r\nreally')]);

      expect(output).toContain('n1 -->|"Yes really"| n2');
    });

    it('trims surrounding whitespace', () => {
      expect(generateMermaid([node('n1', 'activity/normal', '  Padded  ')], [])).toContain('n1["Padded"]');
    });
  });

  describe('edges', () => {
    it('renders an unlabelled edge without pipes', () => {
      const nodes = [node('a', 'activity/normal', 'A'), node('b', 'activity/normal', 'B')];

      expect(generateMermaid(nodes, [edge('a', 'b')])).toContain('n1 --> n2');
    });

    it('drops an edge whose endpoints are not on the canvas', () => {
      // Otherwise the output references an alias that was never defined.
      expect(generateMermaid([node('a', 'activity/normal', 'A')], [edge('a', 'ghost')])).not.toContain(
        '-->'
      );
    });

    it('renders yes/no branches from a decision', () => {
      const output = generateMermaid(
        [node('d', 'gateway/exclusive', 'Approved?'), node('y', 'activity/normal', 'Process'), node('n', 'activity/normal', 'Reject')],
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
        node('4614ed14-95b6-4f51-8faa-69948da0524f', 'event/start_normal', 'Start'),
        node('20230c0d-6032-4c2d-aab4-947e70d79308', 'activity/normal', 'Review'),
        node('e14b5db9-d829-4949-b4d9-2eac8576eb01', 'event/end_normal', 'End'),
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

describe('generateDiscoveryMermaid', () => {
  /**
   * Mirrors the discovery-map tests in `backend/tests/test_mermaid.py`. The two
   * implementations must agree, and these are what catch it if they drift.
   */
  const activity = (label: string, children: DiscoveryActivity[] = []): DiscoveryActivity => ({
    local_id: label,
    label,
    children,
  });
  const stage = (name: string, activities: DiscoveryActivity[] = []): DiscoveryMilestone => ({
    local_id: name,
    name,
    activities,
  });

  it('renders an empty map as just a header', () => {
    expect(generateDiscoveryMermaid([], [])).toBe('flowchart TB');
  });

  it('makes each milestone a subgraph holding its activities', () => {
    const output = generateDiscoveryMermaid(
      [stage('Capture', [activity('Take the order'), activity('Check stock')])],
      []
    );

    expect(output).toBe(
      [
        'flowchart TB',
        '  subgraph m1["Capture"]',
        '    a1["Take the order"]',
        '    a2["Check stock"]',
        '  end',
      ].join('\n')
    );
  });

  it('indents children under their parent', () => {
    const output = generateDiscoveryMermaid(
      [stage('Capture', [activity('Pack', [activity('Print label')])])],
      []
    );

    expect(output).toContain('    a1["Pack"]');
    expect(output).toContain('      a2["Print label"]');
  });

  it('renders milestones in the order given', () => {
    const output = generateDiscoveryMermaid([stage('First'), stage('Second')], []);

    expect(output.indexOf('"First"')).toBeLessThan(output.indexOf('"Second"'));
  });

  it('shows unassigned activities rather than dropping them', () => {
    const output = generateDiscoveryMermaid([stage('Capture')], [activity('Loose')]);

    expect(output).toContain('  subgraph unassigned["Unassigned"]');
    expect(output).toContain('    a1["Loose"]');
  });

  it('escapes a quote in a milestone name', () => {
    const output = generateDiscoveryMermaid([stage('The "urgent" path')], []);

    expect(output).toContain("The 'urgent' path");
  });
});

/**
 * The same cases as `test_hierarchy` in `backend/tests/test_mermaid.py`. If the
 * two generators drift, one of these pairs is what should catch it.
 */
describe('hierarchy', () => {
  function nested(id: string, parentId: string, label: string): Node {
    return {
      id,
      type: 'activity/normal',
      position: { x: 0, y: 0 },
      data: { label, parentNodeId: parentId },
    };
  }

  it('draws an expanded subprocess as a box around its steps', () => {
    const parent = node('p', 'activity/subprocess', 'Fulfil');

    const output = generateMermaid([parent, nested('c', 'p', 'Pick')], []);

    expect(output).toContain('subgraph n1["Fulfil"]');
    expect(output).toContain('n2["Pick"]');
    expect(output).toContain('\n  end');
  });

  it('hides what is inside a collapsed subprocess', () => {
    const parent: Node = {
      id: 'p',
      type: 'activity/subprocess',
      position: { x: 0, y: 0 },
      data: { label: 'Fulfil', collapsed: true },
    };

    const output = generateMermaid([parent, nested('c', 'p', 'Pick')], []);

    expect(output).toContain('Fulfil');
    expect(output).not.toContain('Pick');
    expect(output).not.toContain('subgraph');
  });

  it('leaves out a line into a hidden step rather than dangling it', () => {
    const parent: Node = {
      id: 'p',
      type: 'activity/subprocess',
      position: { x: 0, y: 0 },
      data: { label: 'Fulfil', collapsed: true },
    };
    const outside = node('o', 'activity/normal', 'Invoice');

    const output = generateMermaid(
      [parent, nested('c', 'p', 'Pick'), outside],
      [edge('o', 'c')]
    );

    expect(output).not.toContain('-->');
  });

  it('says on the label that a step calls another process', () => {
    const calling: Node = {
      id: 'l',
      type: 'activity/subprocess',
      position: { x: 0, y: 0 },
      data: { label: 'Check credit', linkedMapId: 'other-map' },
    };

    expect(generateMermaid([calling], [])).toContain('Check credit ↗');
  });

  it('marks a link whose target is gone as broken', () => {
    const lost: Node = {
      id: 'l',
      type: 'activity/subprocess',
      position: { x: 0, y: 0 },
      data: { label: 'Check credit', linked_map_deleted: 'Credit check' },
    };

    expect(generateMermaid([lost], [])).toContain('Check credit ⚠');
  });

  it('still draws work nested under something off this map', () => {
    const orphan = nested('c', 'gone', 'Pick');

    expect(generateMermaid([orphan], [])).toContain('n1["Pick"]');
  });
});
