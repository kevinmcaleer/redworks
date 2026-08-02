import { useCallback, useState } from 'react';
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
import { nodeTypes } from '../components/nodes';
import { generateMermaid } from '../utils/mermaidGenerator';
import { isLaneNode, isUserEdit, LANE_HEIGHT, laneNodeId } from '../utils/canvasMapper';
import { useCanvas } from '../hooks/useCanvas';

function MapEditorCanvas() {
  const { mapId } = useParams();
  const { screenToFlowPosition } = useReactFlow();
  const [mermaidCollapsed, setMermaidCollapsed] = useState(false);

  const {
    map,
    nodes,
    edges,
    setNodes,
    setEdges,
    loading,
    loadError,
    saveState,
    saveError,
    markDirty,
    saveNow,
    reload,
  } = useCanvas(mapId);

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => {
      setNodes((nds) => applyNodeChanges(changes, nds));
      if (changes.some(isUserEdit)) markDirty();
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
      setEdges((eds) => addEdge(connection, eds));
      markDirty();
    },
    [setEdges, markDirty]
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const type = event.dataTransfer.getData('application/reactflow');
      if (!type) return;

      // Converts viewport coordinates to canvas coordinates, so the node lands
      // under the cursor at any pan offset or zoom level.
      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const newNode: Node = {
        id: `new-${crypto.randomUUID()}`,
        type,
        position,
        data: { label: type.charAt(0).toUpperCase() + type.slice(1) },
      };

      setNodes((nds) => nds.concat(newNode));
      markDirty();
    },
    [screenToFlowPosition, setNodes, markDirty]
  );

  const onAddSwimlane = useCallback(() => {
    setNodes((nds) => {
      const laneCount = nds.filter(isLaneNode).length;
      const lane: Node = {
        id: laneNodeId(`new-${crypto.randomUUID()}`),
        type: 'swimlane',
        position: { x: 0, y: laneCount * LANE_HEIGHT },
        draggable: false,
        selectable: true,
        deletable: true,
        zIndex: -1,
        style: { width: 2400, height: LANE_HEIGHT },
        data: {
          label: `Lane ${laneCount + 1}`,
          color: null,
          role: null,
          orderIndex: laneCount,
        },
      };
      return [lane, ...nds];
    });
    markDirty();
  }, [setNodes, markDirty]);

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

  const flowNodes = nodes.filter((n) => !isLaneNode(n));
  const mermaidCode = generateMermaid(flowNodes, edges);

  return (
    <div className="main-content">
      <div className="canvas-container d-flex flex-column">
        <Toolbar
          mapName={map?.name ?? 'Untitled map'}
          saveState={saveState}
          errorMessage={saveError}
          onAddSwimlane={onAddSwimlane}
          onSaveNow={() => void saveNow()}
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

        <div className="flex-grow-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onDragOver={onDragOver}
            onDrop={onDrop}
            nodeTypes={nodeTypes}
            fitView
          >
            <Controls />
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          </ReactFlow>
        </div>
      </div>
      <MermaidPane
        code={mermaidCode}
        collapsed={mermaidCollapsed}
        onToggle={() => setMermaidCollapsed(!mermaidCollapsed)}
      />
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
