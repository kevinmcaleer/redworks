import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  BLOCK_HEIGHT,
  BLOCK_WIDTH,
  placePath,
  plural,
  type AreaMap,
  type Block,
} from '../../utils/landscape';

function facts(block: Block): string {
  const { sums } = block;
  const parts: string[] = [];
  if (block.kind === 'area') parts.push(plural(sums.processes, 'process'));
  if (sums.steps !== null) parts.push(plural(sums.steps, 'step'));
  if (block.kind === 'process' && block.roles !== null)
    parts.push(plural(block.roles, 'role'));
  return parts.join(' · ');
}

interface Props {
  map: AreaMap;
  /** The menu of things to do to a block, when there are any. */
  menu?: (block: Block) => ReactNode;
  /** What sits where the next block would go. */
  add?: ReactNode;
}

/** The map of one area: its children as blocks, and the hand-overs between them. */
export function AreaMapView({ map, menu, add }: Props) {
  return (
    <div className="ls-canvas" style={{ width: map.width, height: map.height }}>
      <svg
        width={map.width}
        height={map.height}
        aria-hidden="true"
        className="ls-arrows"
      >
        <path d={map.lines} className="ls-line" />
        <path d={map.heads} className="ls-head" />
      </svg>
      {map.labels.map((label) => (
        <span
          key={`${label.x}-${label.y}`}
          className="ls-label"
          style={{ left: label.x, top: label.y }}
        >
          {label.text}
        </span>
      ))}
      {map.looseHeadingY !== null && (
        <p className="ls-loose" style={{ top: map.looseHeadingY }}>
          Not linked to anything yet
        </p>
      )}
      {map.blocks.map((block) => (
        <div
          key={block.id}
          className={`ls-block ls-block-${block.kind}`}
          style={{
            left: block.x,
            top: block.y,
            width: BLOCK_WIDTH,
            height: BLOCK_HEIGHT,
          }}
        >
          <span className="ls-kind">{block.kind === 'area' ? 'Area' : 'Process'}</span>
          <Link to={placePath(block)} className="ls-name stretched-link">
            {block.name}
          </Link>
          <span className="ls-facts">{facts(block)}</span>
          <span className="ls-foot">
            {!!block.sums.painPoints && (
              <span className="ls-pain">
                {plural(block.sums.painPoints, 'pain point')}
              </span>
            )}
            {block.beyond.map((text) => (
              <span key={text} className="ls-beyond">
                {text}
              </span>
            ))}
          </span>
          {menu && <span className="ls-menu">{menu(block)}</span>}
        </div>
      ))}
      {add && (
        <div
          className="ls-add"
          style={{
            left: map.add.x,
            top: map.add.y,
            width: BLOCK_WIDTH,
            height: BLOCK_HEIGHT,
          }}
        >
          {add}
        </div>
      )}
    </div>
  );
}
