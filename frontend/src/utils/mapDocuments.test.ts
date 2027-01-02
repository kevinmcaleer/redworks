import { describe, expect, it } from 'vitest';
import type { StepDocument } from '../services/api';
import { phase, step } from '../test/outlines';
import { phasesOf } from './capture';
import { documentsHeight, stackDocuments, type DocumentHost } from './mapDocuments';
import { layoutSwimlanes } from './swimlaneLayout';

const box: DocumentHost = {
  id: 'a',
  x: 200,
  y: 300,
  small: false,
  nameHeight: 0,
  width: 132,
  height: 54,
};
const brief: StepDocument = { name: 'Brief', action: 'use' };
const plan: StepDocument = { name: 'Plan', action: 'approve' };

describe('the documents above a step', () => {
  it('points into the step for what it reads, and at the page for the rest', () => {
    const reads = stackDocuments(box, [brief], 132);
    const makes = stackDocuments(box, [plan], 132);

    // The head is on the step's top edge, or on the page's left one.
    expect(reads.arrows).toContain('M144 267');
    expect(makes.arrows).toContain(`M${makes.documents[0].x - 6} `);
    expect(reads.lines).toContain('V273');
    expect(makes.lines).toContain('V273');
  });

  it('puts what comes out above what goes in, so that the lines stay apart', () => {
    const { documents, arrows, box: around } = stackDocuments(box, [brief, plan], 132);

    expect(documents.map(({ said }) => said.name)).toEqual(['Plan', 'Brief']);
    expect(documents[0].y).toBeLessThan(documents[1].y);
    expect(arrows.match(/M/g)).toHaveLength(2);
    expect(around.bottom - around.top).toBe(documentsHeight([brief, plan]));
  });

  it('shares one head for everything a step reads', () => {
    const { arrows, lines } = stackDocuments(
      box,
      [brief, { name: 'Guide', action: 'review' }],
      132
    );

    expect(arrows.match(/M/g)).toHaveLength(1);
    expect(lines.match(/M/g)).toHaveLength(2);
  });

  it('goes to the side of a diamond, past its name', () => {
    const decision = { ...box, small: true, width: 48, height: 48, nameHeight: 30 };
    const { lines, box: around } = stackDocuments(decision, [brief], 132);

    expect(lines).toMatch(/V285\.6H190\.4$/);
    expect(around.bottom).toBeLessThan(300 - 24 - 30);
  });

  it('gives a long name two lines, and none to a step with no documents', () => {
    expect(documentsHeight([{ name: 'Project initiation document', action: 'use' }])).toBeGreaterThan(
      documentsHeight([brief])
    );
    expect(documentsHeight()).toBe(0);
  });
});

describe('room for documents on the process map', () => {
  const layoutOf = (documents: StepDocument[], exception = false) =>
    layoutSwimlanes(
      phasesOf({
        milestones: [
          phase('p', 'Plan', [
            step('a', 'A'),
            step('b', 'B', { documents, data: exception ? { exception: true } : {} }),
          ]),
        ],
        unassigned: [],
      })
    );

  it('makes the lane taller and keeps the pages inside it', () => {
    const many = Array.from({ length: 10 }, (_, at): StepDocument => ({
      name: `Document ${at}`,
      action: 'archive',
    }));
    const plain = layoutOf([]);
    const layout = layoutOf(many);

    expect(layout.documents).toHaveLength(10);
    expect(layout.lanes[0].height).toBe(plain.lanes[0].height + documentsHeight(many));
    expect(Math.min(...layout.documents.map(({ y }) => y))).toBeGreaterThan(layout.top);
    expect(layout.steps[0].y).toBe(layout.steps[1].y);
  });

  it('makes room between the rows for an exception with documents', () => {
    const gap = ({ steps: [one, other] }: ReturnType<typeof layoutOf>) => other.y - one.y;

    expect(gap(layoutOf([plan], true))).toBe(gap(layoutOf([], true)) + documentsHeight([plan]));
  });
});
