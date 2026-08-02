import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ReactFlow,
  ReactFlowProvider,
  Controls,
  Background,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  useReactFlow,
  BackgroundVariant,
} from '@xyflow/react';
import type { Node, OnConnect, OnEdgesChange, OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Alert, Button, Spinner } from 'react-bootstrap';
import Toolbar from '../components/Toolbar';
import MermaidPane from '../components/MermaidPane';
import ContextMenu, { type MenuPosition } from '../components/discovery/ContextMenu';
import ParticipantPanel from '../components/diagram/ParticipantPanel';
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
  setExternalParticipant,
  setLoopMarker,
  toggleInterrupting,
  withGatewayBranches,
  wouldBreakStartRule,
  type EditResult,
} from '../utils/elementEdits';
import { generateMermaid } from '../utils/mermaidGenerator';
import {
  isGridNode,
  isLaneNode,
  isUserEdit,
  laneNodeId,
  laneWidth,
} from '../utils/canvasMapper';
import {
  gridBands,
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
import { mapsApi } from '../services/api';

function MapEditorCanvas() {
  const { mapId } = useParams();
  const { screenToFlowPosition } = useReactFlow();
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
    undo,
    redo,
    canUndo,
    canRedo,
  } = useCanvas(mapId);

  const laneCount = useMemo(() => nodes.filter(isLaneNode).length, [nodes]);
  const elements = useMemo(() => nodes.filter((n) => !isGridNode(n)), [nodes]);
  // Numbers are derived from the flow, so they are computed for display rather
  // than stored — a stored derived number goes stale the moment anything is
  // inserted. Only the custom ones are saved.
  const shown = useMemo(
    () => withNumbers(nodes, edges, numbering),
    [nodes, edges, numbering]
  );

  /**
   * The milestone columns, derived rather than stored.
   *
   * They are React Flow nodes because that is how you get something behind the
   * canvas that pans and zooms with it, but they are decoration: `isGridNode`
   * keeps them out of the save payload.
   */
  const columnNodes = useMemo<Node[]>(() => {
    const { columns } = gridBands([], milestones);
    const height = Math.max(laneCount, 1) * grid.lane_height;
    return columns.map((column) => ({
      id: `column:${column.id}`,
      type: 'milestone-column',
      position: { x: column.index * grid.column_width, y: 0 },
      draggable: false,
      selectable: false,
      deletable: false,
      zIndex: -2,
      style: { width: grid.column_width, height },
      data: { label: column.label, alternate: column.index % 2 === 0 },
    }));
  }, [milestones, laneCount, grid]);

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
              addBoundaryEvent(nodes, node.id, entry.type, `new-${crypto.randomUUID()}`)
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
                  `new-${crypto.randomUUID()}`,
                  { x: node.position.x + 200, y: node.position.y - 60 },
                  node.id
                ),
              ],
            }),
        }
      );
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
        resolveDrop(node, node.position, elements, edges, laneCount, grid)
      );
    },
    [elements, edges, laneCount, grid]
  );

  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, node: Node) => {
      setDropTarget(null);
      if (isGridNode(node)) return;

      const origin = dragOrigin.current;
      dragOrigin.current = null;

      const target = resolveDrop(node, node.position, elements, edges, laneCount, grid);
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
    [elements, edges, laneCount, grid, setNodes, markDirty]
  );

  // ------------------------------------------------------------ palette

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const type = event.dataTransfer.getData('application/reactflow');
      if (!type) return;

      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      // The palette's own wording, so dropping "Decision" makes a node that
      // says Decision rather than one that says "exclusive".
      const paletteLabel = NODE_PALETTE.find((entry) => entry.type === type)?.label;
      const newNode: Node = {
        id: `new-${crypto.randomUUID()}`,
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
          (index) => `new-${crypto.randomUUID()}-${index}`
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
        id: laneNodeId(`new-${crypto.randomUUID()}`),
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
          <ReactFlow
            nodes={[...columnNodes, ...shown]}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onNodeDoubleClick={(_, node) => {
              // What the empty note itself tells you to do. Only notes: every
              // other element carries its name from the discovery map, where
              // renaming it also renames the activity it came from.
              if (!isAnnotation(node)) return;
              const next = window.prompt(
                'Write the note',
                String((node.data as { label?: unknown } | undefined)?.label ?? '')
              );
              if (next === null) return;
              setNodes((nds) => writeNote(nds, node.id, next));
              markDirty();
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
            onDragOver={onDragOver}
            onDrop={onDrop}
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
            fitView
          >
            <Controls />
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
            setNodes((nds) => assignParticipant(nds, selected.id, participant, grid).nodes);
            markDirty();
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
                  nodes: [...nodes, newAnnotation(`new-${crypto.randomUUID()}`, at)],
                });
              },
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
                    () => `new-${crypto.randomUUID()}`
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
                const id = `new-${crypto.randomUUID()}`;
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
                        (index) => `new-${crypto.randomUUID()}-${index}`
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
