import { useState, useCallback } from 'react';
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
import type { Node, Edge, OnNodesChange, OnEdgesChange, OnConnect } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import Toolbar from '../components/Toolbar';
import MermaidPane from '../components/MermaidPane';
import { nodeTypes } from '../components/nodes';
import { generateMermaid } from '../utils/mermaidGenerator';

const initialNodes: Node[] = [
  {
    id: '1',
    type: 'start',
    position: { x: 100, y: 200 },
    data: { label: 'Start' },
  },
  {
    id: '2',
    type: 'task',
    position: { x: 250, y: 200 },
    data: { label: 'Review Request' },
  },
  {
    id: '3',
    type: 'decision',
    position: { x: 450, y: 200 },
    data: { label: 'Approved?' },
  },
  {
    id: '4',
    type: 'task',
    position: { x: 650, y: 100 },
    data: { label: 'Process Order' },
  },
  {
    id: '5',
    type: 'task',
    position: { x: 650, y: 300 },
    data: { label: 'Send Rejection' },
  },
  {
    id: '6',
    type: 'end',
    position: { x: 850, y: 200 },
    data: { label: 'End' },
  },
];

const initialEdges: Edge[] = [
  { id: 'e1-2', source: '1', target: '2' },
  { id: 'e2-3', source: '2', target: '3' },
  { id: 'e3-4', source: '3', target: '4', label: 'Yes' },
  { id: 'e3-5', source: '3', target: '5', label: 'No' },
  { id: 'e4-6', source: '4', target: '6' },
  { id: 'e5-6', source: '5', target: '6' },
];

function MapEditorCanvas() {
  const { mapId: _mapId } = useParams();
  const { screenToFlowPosition } = useReactFlow();
  const [nodes, setNodes] = useState<Node[]>(initialNodes);
  const [edges, setEdges] = useState<Edge[]>(initialEdges);
  const [mermaidCollapsed, setMermaidCollapsed] = useState(false);

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );

  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );

  const onConnect: OnConnect = useCallback(
    (connection) => setEdges((eds) => addEdge(connection, eds)),
    []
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
        id: `${Date.now()}`,
        type,
        position,
        data: { label: type.charAt(0).toUpperCase() + type.slice(1) },
      };

      setNodes((nds) => nds.concat(newNode));
    },
    [screenToFlowPosition]
  );

  const mermaidCode = generateMermaid(nodes, edges);

  return (
    <div className="main-content">
      <div className="canvas-container">
        <Toolbar />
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
