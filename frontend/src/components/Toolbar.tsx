function Toolbar() {
  const nodeTypes = [
    { type: 'start', label: 'Start' },
    { type: 'end', label: 'End' },
    { type: 'task', label: 'Task' },
    { type: 'decision', label: 'Decision' },
    { type: 'system', label: 'System' },
    { type: 'subprocess', label: 'Subprocess' },
  ];

  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    event.dataTransfer.setData('application/reactflow', nodeType);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="toolbar">
      <div className="node-palette">
        {nodeTypes.map((node) => (
          <div
            key={node.type}
            className="node-palette-item"
            draggable
            onDragStart={(e) => onDragStart(e, node.type)}
          >
            {node.label}
          </div>
        ))}
      </div>
    </div>
  );
}

export default Toolbar;
