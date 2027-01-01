import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useDrag } from '../../hooks/useDrag';
import DragGhost from '../workspace/DragGhost';
import {
  BLOCK_HEIGHT,
  BLOCK_WIDTH,
  placePath,
  plural,
  type AreaDrop,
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

/** The area nearest the pointer, and which side of it a drop would go. */
function dropAt(canvas: HTMLElement | null, x: number, y: number): AreaDrop | null {
  let nearest: AreaDrop | null = null;
  let least = Infinity;
  canvas?.querySelectorAll<HTMLElement>('[data-area]').forEach((block) => {
    const { left, top, width, height } = block.getBoundingClientRect();
    const middle = left + width / 2;
    const distance = Math.hypot(x - middle, y - (top + height / 2));
    if (distance < least) {
      least = distance;
      nearest = { besideId: block.dataset.area!, after: x > middle };
    }
  });
  return nearest;
}

interface Props {
  map: AreaMap;
  /** The menu of things to do to a block, when there are any. */
  menu?: (block: Block) => ReactNode;
  /** What sits where the next block would go. */
  add?: ReactNode;
  /** Put one area beside another. Left out when the order cannot be changed. */
  onPlace?: (id: string, drop: AreaDrop) => void;
}

/** The map of one area: its children as blocks, and the hand-overs between them. */
export function AreaMapView({ map, menu, add, onPlace }: Props) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const { drag, start } = useDrag<AreaDrop>({
    targetAt: (x, y) => dropAt(canvasRef.current, x, y),
    onDrop: (id, drop) => onPlace?.(id, drop),
  });
  // Where a linked block goes is decided by its arrows, not by the order.
  const movable = (block: Block) => !!onPlace && block.kind === 'area' && block.loose;
  const dropSide = (block: Block) => {
    const target = drag?.target;
    if (target?.besideId !== block.id || drag?.id === block.id) return '';
    return target.after ? 'is-drop-after' : 'is-drop-before';
  };

  return (
    <div
      ref={canvasRef}
      className={`ls-canvas${drag ? ' is-dragging' : ''}`}
      style={{ width: map.width, height: map.height }}
    >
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
          className={[
            'ls-block',
            `ls-block-${block.kind}`,
            drag?.id === block.id && 'is-lifted',
            dropSide(block),
          ]
            .filter(Boolean)
            .join(' ')}
          data-area={movable(block) ? block.id : undefined}
          onPointerDown={
            movable(block) ? (event) => start(event, block.id) : undefined
          }
          style={{
            left: block.x,
            top: block.y,
            width: BLOCK_WIDTH,
            height: BLOCK_HEIGHT,
          }}
        >
          <span className="ls-kind">{block.kind === 'area' ? 'Area' : 'Process'}</span>
          <Link
            to={placePath(block)}
            className="ls-name stretched-link"
            draggable={false}
          >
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
          {menu && (
            <span
              className="ls-menu"
              onPointerDown={(event) => event.stopPropagation()}
            >
              {menu(block)}
            </span>
          )}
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
      {drag && (
        <DragGhost x={drag.x} y={drag.y}>
          {map.blocks.find((block) => block.id === drag.id)?.name ?? ''}
        </DragGhost>
      )}
    </div>
  );
}
