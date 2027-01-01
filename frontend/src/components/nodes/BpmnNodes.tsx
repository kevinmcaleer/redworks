import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import type { CSSProperties } from 'react';

/**
 * The curated element set, one component per type.
 *
 * Blueworks omits most of BPMN on the grounds that a process map read by the
 * people who do the work is worth more than one that is technically complete.
 * This follows it: five task types, three gateways and a limited event subset.
 *
 * Each activity type is the same box with a different icon, because they are
 * all "work that gets done" and only differ in who or what does it. Making
 * them different shapes would suggest a difference in kind that is not there.
 */

function label(props: NodeProps): string {
  return (props.data?.label as string) ?? '';
}

/** The classification colour, when one has been applied. */
function paint(props: NodeProps): CSSProperties | undefined {
  const color = (props.data as { color?: unknown })?.color;
  return typeof color === 'string' && color ? { backgroundColor: color } : undefined;
}

/**
 * The Analyze overlay: a bar sized against the map's largest value, so the
 * expensive step is visibly the expensive step. Rendered only on elements
 * that hold a value — a zero-width bar everywhere would say "measured,
 * nothing found", which is not what an absent answer means.
 */
function AnalyzeBar({ props }: { props: NodeProps }) {
  const data = props.data as { analyzeRatio?: unknown; analyzeDisplay?: unknown };
  const display = typeof data?.analyzeDisplay === 'string' ? data.analyzeDisplay : null;
  const ratio = typeof data?.analyzeRatio === 'number' ? data.analyzeRatio : null;
  if (display === null && ratio === null) return null;

  return (
    <span className="node-analyze" title={display ?? ''}>
      {ratio !== null && (
        <span
          className="node-analyze-bar"
          style={{ width: `${Math.round(Math.min(1, Math.max(0.04, ratio)) * 100)}%` }}
        />
      )}
      {display !== null && <span className="node-analyze-value">{display}</span>}
    </span>
  );
}

function markers(props: NodeProps): string {
  const loop = (props.data as { loop?: unknown })?.loop;
  if (loop === 'simple') return '↻';
  if (loop === 'multi_instance') return '⫴';
  return '';
}

function party(props: NodeProps): string {
  const name = (props.data as { external_participant?: unknown })
    ?.external_participant;
  return typeof name === 'string' ? name.trim() : '';
}

/**
 * The number, when the blueprint shows them.
 *
 * A clash is flagged rather than resolved: which number to keep is the
 * modeller's decision, and renumbering silently would make it for them.
 */
function Number({ props }: { props: NodeProps }) {
  const data = props.data as { number?: unknown; numberClash?: unknown };
  if (typeof data?.number !== 'string') return null;

  return (
    <span
      className={`node-number${data.numberClash ? ' node-number-clash' : ''}`}
      title={
        data.numberClash
          ? `Number ${data.number} is used more than once`
          : `Step ${data.number}`
      }
    >
      {data.number}
    </span>
  );
}

/**
 * What goes wrong here, if anything does.
 *
 * A count rather than a dot: "three problems" and "a problem" are different
 * things to a reader deciding where to look first.
 */
function Problems({ props }: { props: NodeProps }) {
  // `Number` is the badge component above, so the global is out of reach here.
  const raw = (props.data as { problemCount?: unknown })?.problemCount;
  const count = typeof raw === 'number' ? raw : 0;
  if (count < 1) return null;

  return (
    <span
      className="node-problems"
      title={count === 1 ? '1 problem recorded here' : `${count} problems recorded here`}
    >
      {count}
    </span>
  );
}

/** Every activity type: one box, one icon, one optional loop marker. */
function Activity({ props, icon }: { props: NodeProps; icon?: string }) {
  const mark = markers(props);
  return (
    <div className="react-flow__node-task" style={paint(props)}>
      <Number props={props} />
      <Problems props={props} />
      <Handle type="target" position={Position.Left} />
      <div className="node-body">
        {icon && (
          <span className="node-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="node-text">{label(props)}</span>
      </div>
      {mark && (
        <span className="node-marker" title="Loop marker">
          {mark}
        </span>
      )}
      <AnalyzeBar props={props} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function TaskNode(props: NodeProps) {
  return <Activity props={props} />;
}

export function DecisionTaskNode(props: NodeProps) {
  return <Activity props={props} icon="❓" />;
}

export function UserTaskNode(props: NodeProps) {
  return <Activity props={props} icon="👤" />;
}

export function RobotTaskNode(props: NodeProps) {
  return <Activity props={props} icon="🤖" />;
}

export function CheckTaskNode(props: NodeProps) {
  return <Activity props={props} icon="☑" />;
}

export function WaitNode(props: NodeProps) {
  return <Activity props={props} icon="⏱" />;
}

export function MessageTaskNode(props: NodeProps) {
  return <Activity props={props} icon="✉" />;
}

export function SystemNode(props: NodeProps) {
  return (
    <div className="react-flow__node-system" style={paint(props)}>
      <Number props={props} />
      <Problems props={props} />
      <Handle type="target" position={Position.Left} />
      <div className="node-body">
        <span className="node-icon" aria-hidden="true">
          ⚙
        </span>
        <span className="node-text">{label(props)}</span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/**
 * A subprocess: work with a level underneath it.
 *
 * Which level, and where it lives, is what the two markers say. The plus or
 * minus is BPMN's own way of showing that detail is hidden or shown, and the
 * arrow means the detail is a process of its own — one that other maps may
 * call too, which is why it is linked rather than contained.
 */
export function SubprocessNode(props: NodeProps) {
  const mark = markers(props);
  const data = props.data as {
    collapsed?: unknown;
    hasChildren?: unknown;
    linkedMapId?: unknown;
    linked_map_deleted?: unknown;
  };
  const collapsed = data?.collapsed === true;
  const lostLink =
    typeof data?.linked_map_deleted === 'string' ? data.linked_map_deleted : null;

  return (
    <div className="react-flow__node-subprocess" style={paint(props)}>
      <Number props={props} />
      <Problems props={props} />
      <Handle type="target" position={Position.Left} />
      <div className="node-body">
        <span className="node-text">{label(props)}</span>
      </div>
      {data?.hasChildren === true && (
        <span
          className="node-collapse"
          title={collapsed ? 'Steps inside are hidden' : 'Steps inside are shown'}
        >
          {collapsed ? '＋' : '－'}
        </span>
      )}
      {typeof data?.linkedMapId === 'string' && data.linkedMapId && (
        <span className="node-link" title="Calls another process">
          ↗
        </span>
      )}
      {lostLink && (
        <span
          className="node-link node-link-lost"
          title={`${lostLink} no longer exists`}
        >
          ⚠
        </span>
      )}
      {mark && <span className="node-marker">{mark}</span>}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/**
 * Gateways: one diamond, a symbol for how it branches.
 *
 * Exclusive takes one path, parallel takes all of them, inclusive takes any
 * that apply — which is exactly what ×, + and ○ say in BPMN.
 */
function Gateway({ props, symbol }: { props: NodeProps; symbol: string }) {
  return (
    <div className="react-flow__node-decision" style={paint(props)} title={label(props)}>
      <Handle type="target" position={Position.Left} style={{ left: -5 }} />
      <span className="gateway-symbol" aria-hidden="true">
        {symbol}
      </span>
      <div className="node-label">{label(props)}</div>
      <Handle type="source" position={Position.Right} id="yes" style={{ right: -5 }} />
      <Handle type="source" position={Position.Bottom} id="no" style={{ bottom: -5 }} />
    </div>
  );
}

export function ExclusiveGatewayNode(props: NodeProps) {
  return <Gateway props={props} symbol="×" />;
}

export function ParallelGatewayNode(props: NodeProps) {
  return <Gateway props={props} symbol="+" />;
}

export function InclusiveGatewayNode(props: NodeProps) {
  return <Gateway props={props} symbol="○" />;
}

/**
 * Events: a circle, with a symbol for what happened.
 *
 * The ring says when in the process it can happen — thin for a start, thick
 * for an end, doubled for something that happens in between. That is BPMN's
 * own convention and worth keeping, because it is the part people recognise.
 */
function Event({
  props,
  variant,
  symbol,
  incoming,
  outgoing,
}: {
  props: NodeProps;
  variant: string;
  symbol?: string;
  incoming?: boolean;
  outgoing?: boolean;
}) {
  const name = label(props);
  const external = party(props);
  const title = external ? `${name} (${external})` : name;

  return (
    <div className={`react-flow__node-event event-${variant}`} style={paint(props)} title={title}>
      {incoming && <Handle type="target" position={Position.Left} />}
      {symbol && (
        <span className="event-symbol" aria-hidden="true">
          {symbol}
        </span>
      )}
      {external && (
        <span className="event-party" title={`Exchanged with ${external}`}>
          {external}
        </span>
      )}
      {outgoing && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

export function StartNode(props: NodeProps) {
  return <Event props={props} variant="start" outgoing />;
}

export function StartMessageNode(props: NodeProps) {
  return <Event props={props} variant="start" symbol="✉" outgoing />;
}

export function StartTimerNode(props: NodeProps) {
  return <Event props={props} variant="start" symbol="⏱" outgoing />;
}

export function EndNode(props: NodeProps) {
  return <Event props={props} variant="end" incoming />;
}

export function EndMessageNode(props: NodeProps) {
  return <Event props={props} variant="end" symbol="✉" incoming />;
}

export function EndErrorNode(props: NodeProps) {
  return <Event props={props} variant="end" symbol="⚡" incoming />;
}

export function IntermediateMessageNode(props: NodeProps) {
  return <Event props={props} variant="intermediate" symbol="✉" incoming outgoing />;
}

export function IntermediateTimerNode(props: NodeProps) {
  return <Event props={props} variant="intermediate" symbol="⏱" incoming outgoing />;
}

/**
 * Boundary events sit on an activity's edge and interrupt it — or, when
 * non-interrupting, fire alongside it. A dashed ring is BPMN's way of saying
 * "this does not stop the work", so the flag is visible rather than buried in
 * a properties panel.
 */
function Boundary({ props, symbol }: { props: NodeProps; symbol: string }) {
  const interrupting =
    (props.data as { interrupting?: unknown })?.interrupting !== false;

  return (
    <div
      className={`react-flow__node-event event-boundary${
        interrupting ? '' : ' event-non-interrupting'
      }`}
      title={`${label(props)}${interrupting ? '' : ' (non-interrupting)'}`}
    >
      <span className="event-symbol" aria-hidden="true">
        {symbol}
      </span>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export function BoundaryMessageNode(props: NodeProps) {
  return <Boundary props={props} symbol="✉" />;
}

export function BoundaryTimerNode(props: NodeProps) {
  return <Boundary props={props} symbol="⏱" />;
}

export function BoundaryErrorNode(props: NodeProps) {
  return <Boundary props={props} symbol="⚡" />;
}

/**
 * Decision artifacts (Roadmap 19): a decision is a hard-edged box — a
 * question with a defined answer — and a data input is the softer, rounded
 * shape beneath it. Dependency lines run bottom-up: inputs feed decisions,
 * decisions feed the one above them.
 */
export function DecisionNode(props: NodeProps) {
  return (
    <div className="react-flow__node-task decision-node" style={paint(props)}>
      <Handle type="target" position={Position.Bottom} />
      <div className="node-body">
        <span className="node-icon" aria-hidden="true">⬙</span>
        <span className="node-text">{label(props)}</span>
      </div>
      <Handle type="source" position={Position.Top} />
    </div>
  );
}

export function DataInputNode(props: NodeProps) {
  return (
    <div className="react-flow__node-task decision-input-node" style={paint(props)}>
      <div className="node-body">
        <span className="node-icon" aria-hidden="true">▤</span>
        <span className="node-text">{label(props)}</span>
      </div>
      <Handle type="source" position={Position.Top} />
    </div>
  );
}
