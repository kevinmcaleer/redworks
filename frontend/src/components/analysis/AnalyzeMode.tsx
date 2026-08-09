import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Form, ListGroup, Spinner } from 'react-bootstrap';
import { Background, ReactFlow, type Node } from '@xyflow/react';
import {
  analyzeApi,
  mapsApi,
  type AnalyzeAttribute,
  type Canvas,
  type Discovery,
  type DiscoveryActivity,
} from '../../services/api';
import { toFlow } from '../../utils/canvasMapper';
import { nodeTypes } from '../nodes';

function minutesAsWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / (60 * 24)).toFixed(1)} days`;
}

function displayTotal(attribute: AnalyzeAttribute): string {
  if (attribute.total === null) {
    const kinds = attribute.counts?.length ?? 0;
    return `${kinds} ${kinds === 1 ? 'value' : 'values'}`;
  }
  if (attribute.value_type === 'duration') return minutesAsWords(attribute.total);
  return String(Math.round(attribute.total * 100) / 100);
}

function displayValue(attribute: AnalyzeAttribute, value: number): string {
  return attribute.value_type === 'duration' ? minutesAsWords(value) : String(value);
}

interface SidebarProps {
  attributes: AnalyzeAttribute[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Present only where value filtering applies (the discovery side). */
  filter?: string | null;
  onFilter?: (value: string | null) => void;
}

/** The attribute list: every documented attribute, with its total. */
export function AnalyzeSidebar({
  attributes,
  selectedKey,
  onSelect,
  filter,
  onFilter,
}: SidebarProps) {
  const selected = attributes.find((attribute) => attribute.key === selectedKey);
  return (
    <aside className="analyze-sidebar" aria-label="Analyze attributes">
      <h6 className="text-muted text-uppercase small px-3 pt-3">Analyze</h6>
      {attributes.length === 0 && (
        <p className="text-muted small px-3">
          Nothing documented to analyze yet. Values typed into element details
          appear here with totals.
        </p>
      )}
      <ListGroup variant="flush">
        {attributes.map((attribute) => (
          <ListGroup.Item
            key={attribute.key}
            action
            active={attribute.key === selectedKey}
            onClick={() =>
              onSelect(attribute.key === selectedKey ? null : attribute.key)
            }
          >
            <div className="d-flex justify-content-between align-items-baseline">
              <span>{attribute.label}</span>
              <strong>{displayTotal(attribute)}</strong>
            </div>
          </ListGroup.Item>
        ))}
      </ListGroup>

      {selected?.counts && onFilter && (
        <div className="px-3 py-2">
          <Form.Label className="small mb-1">Only show</Form.Label>
          <Form.Select
            size="sm"
            aria-label="Filter by value"
            value={filter ?? ''}
            onChange={(event) => onFilter(event.target.value || null)}
          >
            <option value="">Every value</option>
            {selected.counts.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.value} ({entry.count})
              </option>
            ))}
          </Form.Select>
        </div>
      )}
    </aside>
  );
}

/**
 * Analyze over the diagram: the read-only canvas with value bars on exactly
 * the elements holding values for the chosen attribute.
 */
export function AnalyzeDiagram({
  mapId,
  published = false,
}: {
  mapId: string;
  published?: boolean;
}) {
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [attributes, setAttributes] = useState<AnalyzeAttribute[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([mapsApi.getCanvas(mapId, published), analyzeApi.get(mapId, published)])
      .then(([loadedCanvas, analyze]) => {
        if (cancelled) return;
        setCanvas(loadedCanvas);
        setAttributes(analyze.attributes);
        const first = analyze.attributes.find((attribute) => attribute.total !== null);
        setSelectedKey(first?.key ?? analyze.attributes[0]?.key ?? null);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Analyze could not load');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, published]);

  const flow = useMemo(() => {
    if (!canvas) return null;
    const mapped = toFlow(canvas);
    const attribute = attributes.find((entry) => entry.key === selectedKey);
    if (!attribute) return mapped;

    const overlay = new Map(
      attribute.values.map((entry) => [entry.node_id, entry])
    );
    const nodes: Node[] = mapped.nodes.map((node) => {
      const value = overlay.get(node.id);
      if (!value) return node;
      return {
        ...node,
        data: {
          ...node.data,
          analyzeRatio:
            value.value !== null && attribute.max
              ? value.value / attribute.max
              : null,
          analyzeDisplay:
            value.value !== null
              ? displayValue(attribute, value.value)
              : value.display,
        },
      };
    });
    return { ...mapped, nodes };
  }, [canvas, attributes, selectedKey]);

  if (error) {
    return (
      <Alert variant="light" className="border m-4">
        {error}
      </Alert>
    );
  }

  if (!flow) {
    return (
      <div className="text-center py-5 w-100" role="status">
        <Spinner animation="border" />
      </div>
    );
  }

  return (
    <div className="analyze-mode d-flex w-100 h-100">
      <AnalyzeSidebar
        attributes={attributes}
        selectedKey={selectedKey}
        onSelect={setSelectedKey}
      />
      <div className="flex-grow-1">
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          fitView
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
        </ReactFlow>
      </div>
    </div>
  );
}

/**
 * Analyze over the discovery outline: values beside each activity, and
 * property-value filtering that narrows the outline to matching work.
 */
export function AnalyzeOutline({
  mapId,
  published = false,
}: {
  mapId: string;
  published?: boolean;
}) {
  const [outline, setOutline] = useState<Discovery | null>(null);
  const [attributes, setAttributes] = useState<AnalyzeAttribute[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      mapsApi.getDiscovery(mapId, published),
      analyzeApi.get(mapId, published),
    ])
      .then(([loaded, analyze]) => {
        if (cancelled) return;
        setOutline(loaded);
        setAttributes(analyze.attributes);
        setSelectedKey(analyze.attributes[0]?.key ?? null);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Analyze could not load');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, published]);

  const attribute = attributes.find((entry) => entry.key === selectedKey) ?? null;
  const overlay = useMemo(
    () => new Map((attribute?.values ?? []).map((entry) => [entry.node_id, entry])),
    [attribute]
  );

  const matchesFilter = (activity: DiscoveryActivity): boolean => {
    if (!filter || !attribute) return true;
    const value = activity.id ? overlay.get(activity.id) : undefined;
    return (value?.display ?? '')
      .split(', ')
      .some((entry) => entry === filter);
  };

  if (error) {
    return (
      <Alert variant="light" className="border m-4">
        {error}
      </Alert>
    );
  }

  if (!outline) {
    return (
      <div className="text-center py-5 w-100" role="status">
        <Spinner animation="border" />
      </div>
    );
  }

  const renderActivities = (activities: DiscoveryActivity[]) => (
    <ul className="analyze-outline-activities">
      {activities
        .filter(
          (activity) =>
            matchesFilter(activity) ||
            activity.children.some((child) => matchesFilter(child))
        )
        .map((activity) => {
          const value = activity.id ? overlay.get(activity.id) : undefined;
          return (
            <li key={activity.id ?? activity.local_id}>
              <span>{activity.label || 'Untitled activity'}</span>
              {value && attribute && (
                <Badge bg="info" text="dark" className="ms-2">
                  {value.value !== null
                    ? displayValue(attribute, value.value)
                    : value.display}
                </Badge>
              )}
              {activity.children.length > 0 && renderActivities(activity.children)}
            </li>
          );
        })}
    </ul>
  );

  return (
    <div className="analyze-mode d-flex w-100 h-100">
      <AnalyzeSidebar
        attributes={attributes}
        selectedKey={selectedKey}
        onSelect={(key) => {
          setSelectedKey(key);
          setFilter(null);
        }}
        filter={filter}
        onFilter={setFilter}
      />
      <div className="flex-grow-1 overflow-auto p-4">
        {outline.milestones.map((milestone) => (
          <section key={milestone.id ?? milestone.local_id} className="mb-3">
            <h5 className="mb-1">{milestone.name}</h5>
            {renderActivities(milestone.activities)}
          </section>
        ))}
        {outline.unassigned.length > 0 && (
          <section>
            <h5 className="text-muted mb-1">Not in a milestone</h5>
            {renderActivities(outline.unassigned)}
          </section>
        )}
      </div>
    </div>
  );
}
