import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ReactFlow,
  ReactFlowProvider,
  Controls,
  ControlButton,
  Background,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  getViewportForBounds,
  useReactFlow,
  useStore,
  BackgroundVariant,
} from '@xyflow/react';
import type {
  CoordinateExtent,
  Node,
  OnConnect,
  OnConnectEnd,
  OnEdgesChange,
  OnNodesChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Alert, Button, Spinner } from 'react-bootstrap';
import Toolbar from '../components/Toolbar';
import MermaidPane from '../components/MermaidPane';
import ContextMenu, { type MenuPosition } from '../components/discovery/ContextMenu';
import ParticipantPanel from '../components/diagram/ParticipantPanel';
import DetailsDialog from '../components/details/DetailsDialog';
import {
  alternativesFor,
  carriesMessage,
  isActivityType,
  isBoundaryType,
  isGatewayType,
  NODE_PALETTE,
  nodeTypes,
} from '../components/nodes';
import {
  alignParallelFlows,
  clippedCount,
  copySelection,
  dockEdge,
  DOCKING_POINTS,
  isAnnotation,
  newAnnotation,
  pasteOnEdge,
  readClipboard,
  resizeNamesToFit,
  setCustomNumber,
  withNumbers,
  writeNote,
  type Clipboard,
} from '../utils/powerEditing';
import {
  addBoundaryEvent,
  changeType,
  insertOnEdge,
  relabelEdge,
  setColor,
  setExternalParticipant,
  setLoopMarker,
  toggleInterrupting,
  withGatewayBranches,
  wouldBreakStartRule,
  type EditResult,
} from '../utils/elementEdits';
import { generateMermaid } from '../utils/mermaidGenerator';
import { drillPath, parseTrail } from '../utils/breadcrumbs';
import {
  hasChildren,
  hiddenByCollapse,
  isCollapsed,
  linkedMapOf,
  linkProcess,
  lostLinkOf,
  selectedIds,
  subprocessRefusal,
  toggleCollapsed,
  unlinkProcess,
} from '../utils/hierarchy';
// The id helper the discovery outline already uses, for the same reason:
// `crypto.randomUUID` does not exist on insecure origins, and an editor that
// throws when opened over plain HTTP is a poor trade for prettier ids.
import { newLocalId } from '../utils/outline';
import {
  isGridNode,
  isLaneNode,
  isUserEdit,
  laneNodeId,
  laneWidth,
} from '../utils/canvasMapper';
import {
  gridBands,
  gridLastColumn,
  positioningBar,
  resolveDrop,
  type DropTarget,
} from '../utils/diagramGrid';
import {
  assignLaneByDrop,
  assignParticipant,
  knownParticipants,
  togglePin,
} from '../utils/diagramEdits';
import { useCanvas } from '../hooks/useCanvas';
import { legendsApi, mapsApi, type LegendEntry, type ProcessMap } from '../services/api';
import * as realtime from '../services/realtime';
import type { PresencePerson } from '../services/realtime';

/**
 * How far out the canvas may be zoomed.
 *
 * Named rather than left to React Flow's default because the bands are sized
 * to cover the pane at exactly this zoom: the two numbers have to agree or
 * zooming out past it would reveal the empty canvas the bands exist to hide.
 */
const MIN_ZOOM = 0.4;

/** How far in. React Flow's own default, named so the initial fit agrees. */
const MAX_ZOOM = 2;

/**
 * The bands' own movement bound: none.
 *
 * `nodeExtent` says where an *element* may sit, and a band is deliberately
 * bigger than that bound — it stretches past the grid to cover the pane.
 * Without its own extent React Flow clamps the band's box into the element
 * bound, which shoves a stretched column hundreds of pixels above the grid
 * and takes the milestone name at its top along with it.
 */
const BAND_EXTENT: CoordinateExtent = [
  [-Infinity, -Infinity],
  [Infinity, Infinity],
];

/** The classification palette. Muted fills, so labels stay readable on them. */
const ANALYSIS_COLORS: { value: string; name: string }[] = [
  { value: '#fecaca', name: 'Red' },
  { value: '#fed7aa', name: 'Orange' },
  { value: '#fef08a', name: 'Yellow' },
  { value: '#bbf7d0', name: 'Green' },
  { value: '#bfdbfe', name: 'Blue' },
  { value: '#e9d5ff', name: 'Purple' },
];

function MapEditorCanvas() {
  const { mapId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Which element is being pointed at another blueprint, while the list of
  // blueprints to choose from is open.
  const [linkingId, setLinkingId] = useState<string | null>(null);
  // Which element's Details dialog is open. A milestone and the process itself
  // document exactly as an activity does, so this carries the kind too.
  const [detailsOf, setDetailsOf] = useState<
    { kind: 'node' | 'milestone' | 'map'; id: string } | null
  >(null);
  const [linkable, setLinkable] = useState<ProcessMap[]>([]);
  const { screenToFlowPosition, setViewport, getViewport } = useReactFlow();
  const [mermaidCollapsed, setMermaidCollapsed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [canvasMenu, setCanvasMenu] = useState<MenuPosition | null>(null);
  const [elementMenu, setElementMenu] = useState<
    { nodeId: string; at: MenuPosition } | null
  >(null);
  const [edgeMenu, setEdgeMenu] = useState<{ edgeId: string; at: MenuPosition } | null>(
    null
  );
  const [resetting, setResetting] = useState(false);
  const [clipboard, setClipboard] = useState<Clipboard | null>(() => readClipboard());
  const [numbering, setNumbering] = useState(false);
  // The blueprint's legend entries, so the palette can say what a colour means.
  const [legendEntries, setLegendEntries] = useState<LegendEntry[]>([]);

  useEffect(() => {
    if (!mapId) return;
    let cancelled = false;
    legendsApi
      .forMap(mapId)
      .then((legend) => {
        if (!cancelled) setLegendEntries(legend?.entries ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId]);
  // Where the dragged node started. React Flow moves a node as you drag it, so
  // refusing a drop means putting it back — there is nothing to "not apply".
  const dragOrigin = useRef<{ id: string; x: number; y: number } | null>(null);

  const {
    map,
    nodes,
    edges,
    milestones,
    grid,
    setNodes,
    setEdges,
    loading,
    loadError,
    saveState,
    saveError,
    markDirty,
    saveNow,
    reload,
    applyRemote,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useCanvas(mapId);

  // Who else is here, and what they have selected — live, per blueprint.
  const [presence, setPresence] = useState<PresencePerson[]>([]);
  const applyRemoteRef = useRef(applyRemote);
  applyRemoteRef.current = applyRemote;

  useEffect(() => {
    if (!mapId) return;
    realtime.watchMap(mapId);
    const stop = realtime.onMessage((message) => {
      if (message.type === 'presence' && message.map_id === mapId) {
        setPresence(message.people as PresencePerson[]);
      }
      if (
        message.type === 'changed' &&
        message.map_id === mapId &&
        message.change_type !== 'comment.added'
      ) {
        // Somebody else's save landed; converge on it, keeping only what
        // this editor has touched since their own last save.
        void applyRemoteRef.current();
      }
    });
    return () => {
      stop();
      realtime.unwatchMap();
    };
  }, [mapId]);

  // Other editors' selections, painted as coloured rings. Injected here as
  // node styles rather than in the node components, exactly as run mode does.
  const remoteRings = useMemo(() => {
    const rings = new Map<string, { color: string; label: string }>();
    for (const person of presence) {
      for (const nodeId of person.selection) {
        rings.set(nodeId, { color: person.color, label: person.label });
      }
    }
    return rings;
  }, [presence]);

  const laneCount = useMemo(() => nodes.filter(isLaneNode).length, [nodes]);
  const elements = useMemo(() => nodes.filter((n) => !isGridNode(n)), [nodes]);
  // The diagram's right-hand edge: the milestones, or the work if it reaches
  // further. Everything that bounds the canvas is measured from this.
  const lastColumn = useMemo(
    () => gridLastColumn(milestones.length, elements.map((n) => n.position), grid),
    [milestones.length, elements, grid]
  );
  /**
   * How much surface the bands have to cover.
   *
   * A diagram smaller than the window would otherwise sit in a sea of empty
   * canvas, and the lanes and columns are supposed to *be* the canvas. So the
   * bands are drawn to whichever is larger: the grid, or the pane at the
   * furthest you may zoom out. Elements are still bounded by the grid itself —
   * only the backdrop stretches.
   */
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  const cover = useMemo(
    () => ({
      width: Math.max((lastColumn + 1) * grid.column_width, paneWidth / MIN_ZOOM),
      height: Math.max(
        Math.max(laneCount, 1) * grid.lane_height,
        paneHeight / MIN_ZOOM
      ),
    }),
    [lastColumn, laneCount, grid, paneWidth, paneHeight]
  );


  // Numbers are derived from the flow, so they are computed for display rather
  // than stored — a stored derived number goes stale the moment anything is
  // inserted. Only the custom ones are saved.
  const shown = useMemo(() => {
    // Steps inside a collapsed subprocess are out of the picture, not merely
    // undrawn: that is what collapsing says. The subprocess itself is told it
    // has a level underneath so it can draw the plus or minus.
    const hidden = hiddenByCollapse(nodes);
    const numbered = withNumbers(nodes, edges, numbering);
    return numbered
      .filter((node) => !hidden.has(node.id))
      .map((node) =>
        hasChildren(nodes, node.id)
          ? { ...node, data: { ...node.data, hasChildren: true } }
          : node
      );
  }, [nodes, edges, numbering]);

  /**
   * The milestone columns, derived rather than stored.
   *
   * They are React Flow nodes because that is how you get something behind the
   * canvas that pans and zooms with it, but they are decoration: `isGridNode`
   * keeps them out of the save payload.
   */
  const columnNodes = useMemo<Node[]>(() => {
    const { columns } = gridBands([], milestones);
    const height = cover.height;
    return columns.map((column) => ({
      id: `column:${column.id}`,
      type: 'milestone-column',
      position: { x: column.index * grid.column_width, y: 0 },
      draggable: false,
      selectable: false,
      deletable: false,
      extent: BAND_EXTENT,
      zIndex: -2,
      style: { width: grid.column_width, height },
      data: { label: column.label, alternate: column.index % 2 === 0 },
    }));
  }, [milestones, cover.height, grid]);

  /**
   * The diagram's edges, which are also the canvas's.
   *
   * The lanes and milestone columns are not objects sitting on an infinite
   * plane — they are its extent, and there is nothing beyond them. Without
   * this React Flow gives you an unbounded surface, so a pan wanders off into
   * empty space and the diagram is simply gone.
   *
   * `nodeExtent` stops at the last position an element can legally occupy
   * rather than at the pixel edge, so a node cannot be left half outside.
   */
  const extents = useMemo(() => {
    const width = (lastColumn + 1) * grid.column_width;
    const height = Math.max(laneCount, 1) * grid.lane_height;
    return {
      /** The grid proper — what an element may occupy. */
      grid: { width, height },
      node: [
        [0, 0],
        [
          Math.max(0, width - grid.node_width),
          Math.max(0, height - grid.node_height),
        ],
      ] as [[number, number], [number, number]],
    };
  }, [grid, lastColumn, laneCount]);

  const translateExtent = useMemo(
    () =>
      [
        [0, 0],
        [cover.width, cover.height],
      ] as [[number, number], [number, number]],
    [cover.width, cover.height]
  );

  /**
   * Frame the grid, and pin the frame inside the canvas's edges.
   *
   * The grid rather than the elements or the bands: the bands are
   * deliberately wider than the diagram, so framing those would zoom out
   * until the process was a smudge, and the elements alone start a little
   * below the grid's top edge, so framing those crops the milestone names
   * off the top.
   *
   * The pinning is the other half. A fit centres whatever axis has room to
   * spare, and React Flow applies `translateExtent` only to gestures — so a
   * diagram shorter than the pane opened with bare canvas above the top
   * lane that snapped away on the first scroll. Clamped to the extent, the
   * spare room all falls below and to the right of the grid, which is
   * exactly where the bands stretch to cover.
   */
  const fitToGrid = useCallback(() => {
    const fitted = getViewportForBounds(
      { x: 0, y: 0, width: extents.grid.width, height: extents.grid.height },
      paneWidth,
      paneHeight,
      MIN_ZOOM,
      MAX_ZOOM,
      0.05
    );
    void setViewport({
      x: Math.min(fitted.x, 0),
      y: Math.min(fitted.y, 0),
      zoom: fitted.zoom,
    });
  }, [extents.grid, paneWidth, paneHeight, setViewport]);

  /**
   * Pan so a moved element stays in sight.
   *
   * Naming a participant can send an activity to a brand-new lane at the
   * bottom of the grid — often below the fold, where the move reads as the
   * activity vanishing rather than landing somewhere. Following it, at the
   * same zoom and pinned inside the canvas like the opening fit, turns the
   * move into something the eye can track. A landing spot already on screen
   * is left alone.
   */
  const followElement = useCallback(
    (position: { x: number; y: number }) => {
      const { x: tx, y: ty, zoom } = getViewport();
      const left = tx + position.x * zoom;
      const top = ty + position.y * zoom;
      if (
        left >= 0 &&
        top >= 0 &&
        left + grid.node_width * zoom <= paneWidth &&
        top + grid.node_height * zoom <= paneHeight
      ) {
        return;
      }

      // An instant jump, not an animation: the same mechanism the opening
      // fit uses, which is known to land regardless of what else the canvas
      // is doing. The panel stays open and the selection ring shows where
      // the activity went.
      const centered = {
        x: paneWidth / 2 - (position.x + grid.node_width / 2) * zoom,
        y: paneHeight / 2 - (position.y + grid.node_height / 2) * zoom,
      };
      void setViewport({
        x: Math.min(Math.max(centered.x, paneWidth - cover.width * zoom), 0),
        y: Math.min(Math.max(centered.y, paneHeight - cover.height * zoom), 0),
        zoom,
      });
    },
    [getViewport, setViewport, grid, paneWidth, paneHeight, cover]
  );

  // A note is an artifact, not work: nobody performs it and pinning it to a
  // lane would say it belonged to that participant. So the properties panel is
  // for flow elements only.
  const selected =
    elements.find((node) => node.id === selectedId && !isAnnotation(node)) ?? null;

  // ------------------------------------------------------------ undo/redo

  // The blueprint decides whether numbers are drawn, so it is read from the
  // map rather than kept per-editor.
  useEffect(() => {
    if (map) setNumbering(map.show_numbering);
  }, [map]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      // Let a text field keep its own copy and undo; only the canvas is ours
      // to manage.
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;

      if (event.key.toLowerCase() === 'c') {
        event.preventDefault();
        setClipboard(copySelection(elements, edges));
        return;
      }
      if (event.key.toLowerCase() !== 'z') return;

      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, elements, edges]);

  /**
   * Apply an edit from `utils/elementEdits`, or say why it was refused.
   *
   * The rules are checked here as well as on the server so a refusal is
   * immediate and explained rather than arriving as a 422 after a save.
   */
  const applyEdit = useCallback(
    (edit: EditResult) => {
      if (edit.rejected) {
        setRefusal(edit.rejected);
        return;
      }
      setRefusal(null);
      setNodes(edit.nodes);
      // Undefined means the edit did not touch the flow lines, which is not
      // the same as it having emptied them.
      if (edit.edges !== undefined) setEdges(edit.edges);
      markDirty();
    },
    [setNodes, setEdges, markDirty]
  );

  // -------------------------------------------------------- canvas edits

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => {
      // Position changes are settled by the drag handlers below, which decide
      // whether the move was legal at all. Letting them through here as well
      // would apply the illegal ones for a frame before snapping back.
      const allowed = changes.filter(
        (change) => !(change.type === 'position' && change.dragging === false)
      );
      setNodes((nds) => applyNodeChanges(allowed, nds));
      if (allowed.some(isUserEdit)) markDirty();
    },
    [setNodes, markDirty]
  );

  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => {
      setEdges((eds) => applyEdgeChanges(changes, eds));
      if (changes.some(isUserEdit)) markDirty();
    },
    [setEdges, markDirty]
  );

  const onConnect: OnConnect = useCallback(
    (connection) => {
      // Matches the generated ones, so a hand-drawn connection does not
      // suddenly curve across the grid.
      setEdges((eds) => addEdge({ ...connection, type: 'smoothstep' }, eds));
      markDirty();
    },
    [setEdges, markDirty]
  );

  /**
   * A connection dropped on an element's body rather than on a handle.
   *
   * The handles are eight-pixel dots, and a line that must end on one is a
   * game of darts nobody asked to play. Releasing anywhere on an element
   * connects to it — into its beginning when the line was dragged out of a
   * source, out of its end when the line was dragged backwards out of a
   * target, which is what the direction of the drag already said.
   */
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, state) => {
      // Landed on a handle: `onConnect` has already made this connection.
      if (state.isValid || !state.fromNode || !state.fromHandle) return;

      const point = 'changedTouches' in event ? event.changedTouches[0] : event;
      const under = document
        .elementFromPoint(point.clientX, point.clientY)
        ?.closest('.react-flow__node');
      const targetId = under?.getAttribute('data-id');
      
      if (!targetId || targetId === state.fromNode.id) return;

      const landed = elements.find((node) => node.id === targetId);
      // Lanes and bands are not flow, and nobody performs a note.
      if (!landed || isAnnotation(landed)) return;

      onConnect(
        state.fromHandle.type === 'source'
          ? {
              source: state.fromNode.id,
              sourceHandle: state.fromHandle.id ?? null,
              target: targetId,
              targetHandle: null,
            }
          : {
              source: targetId,
              sourceHandle: null,
              target: state.fromNode.id,
              targetHandle: state.fromHandle.id ?? null,
            }
      );
    },
    [elements, onConnect]
  );

  // -------------------------------------------------- element vocabulary

  const selectedForMenu = elementMenu
    ? (elements.find((n) => n.id === elementMenu.nodeId) ?? null)
    : null;

  /**
   * What can be done to this element.
   *
   * Built from the element's own type, so a gateway is never offered a loop
   * marker and a timer is never offered an External Participant — an action
   * that would be refused is worse than one that is absent.
   */
  const elementActions = () => {
    if (!selectedForMenu) return [];
    const node = selectedForMenu;
    const actions = alternativesFor(node.type).map((entry) => ({
      label: `Change to ${entry.label}`,
      onSelect: () => applyEdit(changeType(nodes, node.id, entry.type)),
    }));

    if (isActivityType(node.type)) {
      const loop = (node.data as { loop?: unknown }).loop;
      actions.push(
        {
          label: loop === 'simple' ? 'Remove loop marker' : 'Marker: Simple loop',
          onSelect: () =>
            applyEdit(setLoopMarker(nodes, node.id, loop === 'simple' ? null : 'simple')),
        },
        {
          label:
            loop === 'multi_instance'
              ? 'Remove multi-instance marker'
              : 'Marker: Multi-instance',
          onSelect: () =>
            applyEdit(
              setLoopMarker(
                nodes,
                node.id,
                loop === 'multi_instance' ? null : 'multi_instance'
              )
            ),
        }
      );

      for (const entry of NODE_PALETTE.filter((e) => e.attachesToActivity)) {
        actions.push({
          label: `Attach ${entry.label.replace('Boundary ', '')} event`,
          onSelect: () =>
            applyEdit(
              addBoundaryEvent(nodes, node.id, entry.type, newLocalId())
            ),
        });
      }
    }

    if (isBoundaryType(node.type)) {
      const interrupting = (node.data as { interrupting?: unknown }).interrupting !== false;
      actions.push({
        label: interrupting ? 'Make non-interrupting' : 'Make interrupting',
        onSelect: () => applyEdit(toggleInterrupting(nodes, node.id)),
      });
    }

    if (isActivityType(node.type)) {
      const current = String((node.data as { customNumber?: unknown }).customNumber ?? '');
      actions.push(
        {
          label: current ? `Number: ${current}` : 'Set a custom number…',
          onSelect: () => {
            const value = window.prompt(
              'Number for this activity (free text — "3a" and "2.1" are fine)',
              current
            );
            if (value !== null) applyEdit({ nodes: setCustomNumber(nodes, node.id, value) });
          },
        },
        {
          label: 'Add a note about this',
          onSelect: () =>
            applyEdit({
              nodes: [
                ...nodes,
                newAnnotation(
                  newLocalId(),
                  { x: node.position.x + 200, y: node.position.y - 60 },
                  node.id
                ),
              ],
            }),
        }
      );
    }

    // Classification colours, for activities, gateways and events alike. The
    // legend's meaning rides in the label, so the palette explains itself.
    if (!isAnnotation(node)) {
      const paintTargets = [
        ...new Set([
          node.id,
          ...elements
            .filter((n) => n.selected && !isAnnotation(n))
            .map((n) => n.id),
        ]),
      ];
      const plural =
        paintTargets.length > 1 ? ` (${paintTargets.length} selected)` : '';
      for (const swatch of ANALYSIS_COLORS) {
        const meaning = legendEntries.find(
          (entry) => entry.color === swatch.value
        )?.label;
        actions.push({
          label: `Colour: ${swatch.name}${meaning ? ` — ${meaning}` : ''}${plural}`,
          onSelect: () =>
            applyEdit({ nodes: setColor(nodes, paintTargets, swatch.value) }),
        });
      }
      if ((node.data as { color?: unknown }).color) {
        actions.push({
          label: `Clear colour${plural}`,
          onSelect: () => applyEdit({ nodes: setColor(nodes, paintTargets, null) }),
        });
      }
    }

    actions.push({
      label: 'Edit details…',
      onSelect: () => setDetailsOf({ kind: 'node', id: node.id }),
    });

    // Nesting and linking. Both are "there is a level under this", and the
    // menu keeps them apart because they are not the same promise: a
    // subprocess holds its detail here, a linked process is a blueprint of its
    // own that other maps may call too.
    if (isActivityType(node.type)) {
      if (hasChildren(elements, node.id)) {
        actions.push({
          label: isCollapsed(node) ? 'Show the steps inside' : 'Hide the steps inside',
          onSelect: () => applyEdit({ nodes: toggleCollapsed(nodes, node.id) }),
        });
      }

      const linked = linkedMapOf(node);
      const lost = lostLinkOf(node);
      if (linked) {
        actions.push(
          {
            label: 'Open the process this calls',
            onSelect: () => drillInto(linked),
          },
          {
            label: 'Stop calling that process',
            onSelect: () => applyEdit({ nodes: unlinkProcess(nodes, node.id) }),
          }
        );
      } else {
        actions.push({
          label: lost ? `Link again (${lost} is gone)` : 'Call another process…',
          onSelect: () => setLinkingId(node.id),
        });
      }
    }

    if (carriesMessage(node.type)) {
      const current = String(
        (node.data as { external_participant?: unknown }).external_participant ?? ''
      );
      actions.push({
        label: current ? `External participant: ${current}` : 'Set external participant…',
        onSelect: () => {
          const name = window.prompt('Who is this exchanged with?', current);
          if (name !== null) applyEdit(setExternalParticipant(nodes, node.id, name));
        },
      });
    }

    return actions;
  };

  // --------------------------------------------------- constrained moves

  const onNodeDragStart = useCallback((_: React.MouseEvent, node: Node) => {
    dragOrigin.current = { id: node.id, x: node.position.x, y: node.position.y };
  }, []);

  const onNodeDrag = useCallback(
    (_: React.MouseEvent, node: Node) => {
      if (isGridNode(node)) return;
      setDropTarget(
        resolveDrop(
          node,
          node.position,
          elements,
          edges,
          laneCount,
          grid,
          milestones.length
        )
      );
    },
    [elements, edges, laneCount, grid, milestones.length]
  );

  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, node: Node) => {
      setDropTarget(null);
      if (isGridNode(node)) return;

      const origin = dragOrigin.current;
      dragOrigin.current = null;

      const target = resolveDrop(
        node,
        node.position,
        elements,
        edges,
        laneCount,
        grid,
        milestones.length
      );
      if (target.rejected) {
        // Snapping back is the point: a generated diagram stays readable
        // because the editor refuses arbitrary placement. React Flow has
        // already moved the node, so this puts it back where it started.
        setRefusal(target.rejected);
        if (origin && origin.id === node.id) {
          setNodes((nds) =>
            nds.map((n) =>
              n.id === node.id ? { ...n, position: { x: origin.x, y: origin.y } } : n
            )
          );
        }
        return;
      }

      setRefusal(null);
      setNodes((nds) => {
        const moved = nds.map((n) =>
          n.id === node.id ? { ...n, position: target.position } : n
        );
        // A lane is a participant, so landing in one says who does the work.
        return assignLaneByDrop(moved, node.id, target.laneIndex);
      });
      markDirty();
    },
    [elements, edges, laneCount, grid, milestones.length, setNodes, markDirty]
  );

  // ------------------------------------------------------------ palette

  const onPaletteDrop = useCallback(
    (type: string, at: { x: number; y: number }) => {
      // Only a release over the canvas adds anything. The palette's drag ends
      // wherever the pointer happens to be, and letting go over the toolbar
      // or a side panel is an abandoned drag — not an insert hidden behind
      // whatever the pointer was over.
      if (!document.elementFromPoint(at.x, at.y)?.closest('.react-flow')) return;

      const position = screenToFlowPosition({ x: at.x, y: at.y });
      // The palette's own wording, so dropping "Decision" makes a node that
      // says Decision rather than one that says "exclusive".
      const paletteLabel = NODE_PALETTE.find((entry) => entry.type === type)?.label;
      const newNode: Node = {
        id: newLocalId(),
        type,
        position,
        data: { label: paletteLabel ?? type },
      };

      if (wouldBreakStartRule(elements, type)) {
        setRefusal(
          'A process has one normal start event. Use a message or timer start ' +
            'if it can begin more than one way.'
        );
        return;
      }

      setRefusal(null);
      if (isGatewayType(type)) {
        // A gateway with no outgoing paths is a question nobody answers.
        const branched = withGatewayBranches(
          [...nodes, newNode],
          edges,
          newNode.id,
          (index) => `${newLocalId()}-${index}`
        );
        applyEdit(branched);
        return;
      }

      setNodes((nds) => nds.concat(newNode));
      markDirty();
    },
    [screenToFlowPosition, setNodes, markDirty, elements, nodes, edges, applyEdit]
  );

  const onAddSwimlane = useCallback(() => {
    setNodes((nds) => {
      const laneNodes = nds.filter(isLaneNode).length;
      const lane: Node = {
        id: laneNodeId(newLocalId()),
        type: 'swimlane',
        position: { x: 0, y: laneNodes * grid.lane_height },
        draggable: false,
        selectable: true,
        deletable: true,
        zIndex: -1,
        style: { width: laneWidth(grid, milestones.length), height: grid.lane_height },
        data: {
          label: `Lane ${laneNodes + 1}`,
          color: null,
          role: null,
          orderIndex: laneNodes,
        },
      };
      return [lane, ...nds];
    });
    markDirty();
  }, [setNodes, markDirty, grid, milestones.length]);

  // ---------------------------------------------------- reset and pinning

  const toggleNumbering = useCallback(async () => {
    if (!mapId) return;
    const next = !numbering;
    // Optimistic, because it is a view switch and waiting on a round trip to
    // see numbers appear would feel broken.
    setNumbering(next);
    try {
      await mapsApi.update(mapId, { show_numbering: next });
    } catch {
      setNumbering(!next);
    }
  }, [mapId, numbering]);

  // ------------------------------------------------------- hierarchy

  const drillInto = useCallback(
    (linked: string) => {
      if (!mapId) return;
      // Saved first: drilling down leaves this canvas, and unsaved work should
      // not be the price of looking at the level below.
      void saveNow().finally(() =>
        navigate(drillPath(parseTrail(location.search), mapId, linked, 'diagram'))
      );
    },
    [mapId, navigate, location.search, saveNow]
  );

  const onConvertToSubprocess = useCallback(async () => {
    if (!mapId) return;
    const selection = selectedIds(elements);
    const refused = subprocessRefusal(edges, selection);
    if (refused) {
      setRefusal(refused);
      return;
    }

    try {
      // Saved first, then converted on the server: it rewrites nesting and the
      // flow lines around the selection in one transaction, and doing it here
      // would leave a half-converted map if the save were refused.
      await saveNow();
      await mapsApi.convertToSubprocess(mapId, selection);
      await reload();
      setRefusal(null);
    } catch (error) {
      setRefusal(
        error instanceof Error ? error.message : 'That selection could not be folded up.'
      );
    }
  }, [mapId, elements, edges, saveNow, reload]);

  // The blueprints this one could call. Loaded when the picker opens rather
  // than on mount: most editing sessions never link anything.
  useEffect(() => {
    if (!linkingId) return;
    let cancelled = false;
    mapsApi
      .list()
      .then((maps) => {
        if (!cancelled) setLinkable(maps.filter((m) => m.id !== mapId));
      })
      .catch(() => {
        if (!cancelled) setRefusal('Could not load the list of blueprints.');
      });
    return () => {
      cancelled = true;
    };
  }, [linkingId, mapId]);

  const onResetLayout = useCallback(async () => {
    if (!mapId) return;
    setResetting(true);
    try {
      // Saved first, so the server lays out the diagram as it is on screen
      // rather than as it was when the page loaded.
      await saveNow();
      await mapsApi.resetLayout(mapId);
      await reload();
    } finally {
      setResetting(false);
    }
  }, [mapId, saveNow, reload]);

  if (loading) {
    return (
      <div className="d-flex flex-column align-items-center justify-content-center h-100 w-100">
        <Spinner animation="border" role="status" />
        <p className="text-muted mt-2">Loading canvas…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <Alert variant="danger" className="m-4">
        {loadError}{' '}
        <Button variant="link" size="sm" className="p-0 align-baseline" onClick={() => void reload()}>
          Try again
        </Button>
      </Alert>
    );
  }

  const mermaidCode = generateMermaid(elements, edges);
  const bar = dropTarget ? positioningBar(dropTarget, grid) : null;

  return (
    <div className="main-content">
      <div className="canvas-container d-flex flex-column">
        <Toolbar
          mapName={map?.name ?? 'Untitled map'}
          saveState={saveState}
          errorMessage={saveError}
          onAddSwimlane={onAddSwimlane}
          onSaveNow={() => void saveNow()}
          onPaletteDrop={onPaletteDrop}
          onUndo={undo}
          onRedo={redo}
          canUndo={canUndo}
          canRedo={canRedo}
        />

        {saveState === 'conflict' && (
          <Alert variant="warning" className="m-0 rounded-0 d-flex align-items-center gap-3">
            <div className="flex-grow-1">
              <strong>Someone else saved this map first.</strong>{' '}
              {saveError || 'Your changes were not applied.'} Reloading discards your
              unsaved edits.
            </div>
            <Button variant="warning" size="sm" onClick={() => void reload()}>
              Reload from server
            </Button>
          </Alert>
        )}

        {refusal && (
          <Alert
            variant="secondary"
            className="m-0 rounded-0 py-2 small"
            dismissible
            onClose={() => setRefusal(null)}
          >
            {refusal}
          </Alert>
        )}

        <div className="flex-grow-1 position-relative">
          {presence.length > 1 && (
            <div className="presence-avatars" aria-label="Also editing">
              {presence.map((person) => (
                <span
                  key={`${person.user_id}-${person.label}`}
                  className="presence-avatar"
                  style={{ backgroundColor: person.color }}
                  title={person.label}
                >
                  {person.label.slice(0, 2).toUpperCase()}
                </span>
              ))}
            </div>
          )}
          <ReactFlow
            nodes={[
              ...columnNodes,
              ...shown.map((node) => {
                // The lane band is the canvas floor, so it runs the whole way
                // across rather than stopping at the last column.
                if (isLaneNode(node)) {
                  return {
                    ...node,
                    extent: BAND_EXTENT,
                    style: { ...node.style, width: cover.width },
                  };
                }
                const ring = remoteRings.get(node.id);
                if (!ring) return node;
                return {
                  ...node,
                  style: {
                    ...node.style,
                    outline: `2px solid ${ring.color}`,
                    outlineOffset: 3,
                  },
                };
              }),
            ]}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onSelectionChange={({ nodes: selectedNodes }) =>
              realtime.sendSelection(
                selectedNodes
                  .filter((node) => !isGridNode(node) && !isLaneNode(node))
                  .map((node) => node.id)
              )
            }
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onNodeDoubleClick={(_, node) => {
              // A note says to double-click it, and does its own thing. A
              // milestone column and any element open their details, which is
              // where double-click goes in every tool of this kind.
              if (isAnnotation(node)) {
                const next = window.prompt(
                  'Write the note',
                  String((node.data as { label?: unknown } | undefined)?.label ?? '')
                );
                if (next === null) return;
                setNodes((nds) => writeNote(nds, node.id, next));
                markDirty();
                return;
              }

              if (node.type === 'milestone-column') {
                const milestoneId = node.id.replace(/^column:/, '');
                setDetailsOf({ kind: 'milestone', id: milestoneId });
                return;
              }
              if (isGridNode(node)) return;
              setDetailsOf({ kind: 'node', id: node.id });
            }}
            onNodeContextMenu={(event, node) => {
              event.preventDefault();
              if (isGridNode(node)) return;
              const mouse = event as unknown as MouseEvent;
              setElementMenu({ nodeId: node.id, at: { x: mouse.clientX, y: mouse.clientY } });
            }}
            onEdgeDoubleClick={(_, edge) => {
              // A branch condition is edited by naming it. Double-click is
              // where people reach for that, and it is the same action the
              // right-click menu offers.
              const next = window.prompt(
                'Label this path',
                typeof edge.label === 'string' ? edge.label : ''
              );
              if (next === null) return;
              setEdges(relabelEdge(edges, edge.id, next));
              markDirty();
            }}
            onEdgeContextMenu={(event, edge) => {
              event.preventDefault();
              const mouse = event as unknown as MouseEvent;
              setEdgeMenu({ edgeId: edge.id, at: { x: mouse.clientX, y: mouse.clientY } });
            }}
            onPaneClick={() => {
              setSelectedId(null);
              setCanvasMenu(null);
              setElementMenu(null);
              setEdgeMenu(null);
            }}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              const mouse = event as unknown as MouseEvent;
              setCanvasMenu({ x: mouse.clientX, y: mouse.clientY });
            }}
            nodeTypes={nodeTypes}
            // Marquee on a plain drag of the pane, with the modifier for
            // adding to a selection. Panning moves to the middle button and
            // the scroll wheel, which is what every diagram tool does once
            // selection is the primary gesture.
            //
            // Deliberately *not* the right button: React Flow would then
            // swallow the contextmenu event, and the canvas menu — reset
            // layout, notes, the tidy-ups — would stop opening entirely.
            selectionOnDrag
            panOnDrag={[1]}
            panOnScroll
            multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
            selectNodesOnDrag
            // A selected node normally rises above everything, which for a
            // *lane* means covering every activity in it — each further
            // click then hits the lane again and the diagram reads as dead.
            // Nothing here needs the lift: stacked activities sit 80px
            // apart and never overlap.
            elevateNodesOnSelect={false}
            onInit={fitToGrid}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            translateExtent={translateExtent}
            nodeExtent={extents.node}
          >
            {/* React Flow's own fit button frames the elements and centres
                the leftover axis, reopening the gap above the grid that
                `fitToGrid` exists to close — so it is replaced with one that
                fits the same way opening does. */}
            <Controls showFitView={false}>
              <ControlButton onClick={fitToGrid} title="fit view" aria-label="fit view">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 32 30"
                  width="12"
                  height="12"
                >
                  <path d="M3.692 4.63c0-.53.4-.938.939-.938h5.215V0H4.708C2.13 0 0 2.054 0 4.63v5.216h3.692V4.631zM27.354 0h-5.2v3.692h5.17c.53 0 .984.4.984.939v5.215H32V4.631A4.624 4.624 0 0027.354 0zm.954 24.83c0 .532-.4.94-.939.94h-5.215v3.768h5.215c2.577 0 4.631-2.13 4.631-4.707v-5.139h-3.692v5.139zm-23.677.94a.919.919 0 01-.939-.94v-5.138H0v5.139c0 2.577 2.13 4.707 4.708 4.707h5.138V25.77H4.631z" />
                </svg>
              </ControlButton>
            </Controls>
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          </ReactFlow>

          {bar && (
            <div
              className="positioning-bar"
              data-testid="positioning-bar"
              style={{ left: bar.x, top: bar.y, width: bar.width }}
            />
          )}
        </div>
      </div>

      {selected && (
        <ParticipantPanel
          label={String((selected.data as { label?: unknown }).label ?? '')}
          participant={String((selected.data as { participant?: unknown }).participant ?? '')}
          known={knownParticipants(nodes)}
          pinned={(selected.data as { pinned?: boolean }).pinned === true}
          readOnly={false}
          onParticipantChange={(participant) => {
            const moved = assignParticipant(nodes, selected.id, participant, grid);
            setNodes(moved.nodes);
            markDirty();
            // The move may be to a lane below the fold; follow it there.
            const landed = moved.nodes.find((node) => node.id === selected.id);
            if (landed) followElement(landed.position);
          }}
          onTogglePin={() => {
            setNodes((nds) => togglePin(nds, selected.id));
            markDirty();
          }}
          onClose={() => setSelectedId(null)}
        />
      )}

      <MermaidPane
        code={mermaidCode}
        collapsed={mermaidCollapsed}
        onToggle={() => setMermaidCollapsed(!mermaidCollapsed)}
      />

      {canvasMenu && (
        <ContextMenu
          at={canvasMenu}
          actions={[
            {
              label: 'Details of this process…',
              onSelect: () => mapId && setDetailsOf({ kind: 'map', id: mapId }),
            },
            {
              label: resetting ? 'Resetting…' : 'Reset layout',
              disabled: resetting,
              onSelect: () => void onResetLayout(),
            },
            {
              label: 'Add a note here',
              onSelect: () => {
                const at = screenToFlowPosition({
                  x: canvasMenu.x,
                  y: canvasMenu.y,
                });
                applyEdit({
                  nodes: [...nodes, newAnnotation(newLocalId(), at)],
                });
              },
            },
            {
              label: (() => {
                const chosen = selectedIds(elements).length;
                return chosen
                  ? `Make these ${chosen} a subprocess`
                  : 'Make a subprocess of the selection';
              })(),
              disabled: selectedIds(elements).length < 2,
              onSelect: () => void onConvertToSubprocess(),
            },
            {
              label: 'Align parallel flows',
              onSelect: () => applyEdit({ nodes, edges: alignParallelFlows(edges) }),
            },
            {
              label: (() => {
                const clipped = clippedCount(elements);
                return clipped
                  ? `Resize all item names to fit (${clipped})`
                  : 'Resize all item names to fit';
              })(),
              disabled: clippedCount(elements) === 0,
              onSelect: () => applyEdit({ nodes: resizeNamesToFit(nodes) }),
            },
            {
              label: numbering ? 'Hide activity numbers' : 'Show activity numbers',
              onSelect: () => void toggleNumbering(),
            },
          ]}
          onClose={() => setCanvasMenu(null)}
        />
      )}

      {/* Which blueprint this step calls. A list rather than a search box:
          an organisation has tens of processes, not thousands, and reading
          the names is how you recognise the one you meant. */}
      {linkingId && (
        <div className="link-picker" role="dialog" aria-label="Choose a process to call">
          <div className="link-picker-head">
            <strong>Call another process</strong>
            <Button
              variant="link"
              size="sm"
              className="p-0 ms-2"
              aria-label="Close"
              onClick={() => setLinkingId(null)}
            >
              ×
            </Button>
          </div>
          {linkable.length === 0 && (
            <p className="small text-muted mb-0">
              There is no other blueprint to call yet.
            </p>
          )}
          <ul className="link-picker-list">
            {linkable.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="link-picker-item"
                  onClick={() => {
                    applyEdit({ nodes: linkProcess(nodes, linkingId, candidate.id) });
                    setLinkingId(null);
                  }}
                >
                  {candidate.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {detailsOf && mapId && (
        <DetailsDialog
          mapId={mapId}
          targetKind={detailsOf.kind}
          targetId={detailsOf.id}
          decisionTask={
            detailsOf.kind === 'node' &&
            elements.find((n) => n.id === detailsOf.id)?.type === 'activity/decision'
          }
          onClose={() => setDetailsOf(null)}
          // Saving details can change what the canvas draws — a participant
          // moves an activity between lanes, a problem marks it — so the
          // canvas is reloaded rather than left showing the old answer.
          onSaved={() => void reload()}
        />
      )}

      {elementMenu && selectedForMenu && (
        <ContextMenu
          at={elementMenu.at}
          actions={elementActions()}
          onClose={() => setElementMenu(null)}
        />
      )}

      {/* Insert on a flow line: the line becomes two, with the new element
          between them. Offered per type rather than as one "insert" that then
          asks what, because the answer is the whole decision. */}
      {edgeMenu && (
        <ContextMenu
          at={edgeMenu.at}
          actions={[
            {
              label: clipboard?.nodes.length
                ? `Insert copied selection (${clipboard.nodes.length})`
                : 'Insert copied selection',
              disabled: !clipboard?.nodes.length,
              onSelect: () => {
                if (!clipboard) return;
                applyEdit(
                  pasteOnEdge(
                    nodes,
                    edges,
                    edgeMenu.edgeId,
                    clipboard,
                    () => newLocalId()
                  )
                );
              },
            },
            ...DOCKING_POINTS.flatMap((point) =>
              (['source', 'target'] as const).map((end) => ({
                label: `Dock ${end === 'source' ? 'start' : 'end'} to ${point}`,
                onSelect: () =>
                  applyEdit({
                    nodes,
                    edges: dockEdge(edges, edgeMenu.edgeId, end, point),
                  }),
              }))
            ),
            {
              label: 'Label this path…',
              onSelect: () => {
                const edge = edges.find((e) => e.id === edgeMenu.edgeId);
                const next = window.prompt(
                  'Label this path',
                  typeof edge?.label === 'string' ? edge.label : ''
                );
                if (next === null) return;
                setEdges(relabelEdge(edges, edgeMenu.edgeId, next));
                markDirty();
              },
            },
            ...NODE_PALETTE.filter((entry) => !entry.attachesToActivity).map(
            (entry) => ({
              label: `Insert ${entry.label}`,
              disabled: wouldBreakStartRule(elements, entry.type),
              onSelect: () => {
                const id = newLocalId();
                const inserted = insertOnEdge(
                  nodes,
                  edges,
                  edgeMenu.edgeId,
                  entry.type,
                  id,
                  entry.label
                );
                applyEdit(
                  isGatewayType(entry.type) && !inserted.rejected
                    ? withGatewayBranches(
                        inserted.nodes,
                        inserted.edges ?? edges,
                        id,
                        (index) => `${newLocalId()}-${index}`
                      )
                    : inserted
                );
              },
            })
          ),
          ]}
          onClose={() => setEdgeMenu(null)}
        />
      )}
    </div>
  );
}

// useReactFlow needs a provider above it, and MapEditor owns the only ReactFlow
// instance on the page.
function MapEditor() {
  return (
    <ReactFlowProvider>
      <MapEditorCanvas />
    </ReactFlowProvider>
  );
}

export default MapEditor;
