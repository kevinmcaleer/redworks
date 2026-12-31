import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Offcanvas } from 'react-bootstrap';
import { legendsApi, type Legend, type LegendEntry } from '../../services/api';
import { DEFAULT_HIGHLIGHT } from '../../styles/highlights';

/**
 * The floating legend box — the diagram's colours, explained in place.
 * Toggled from the header; prints with the diagram it explains.
 */
export function LegendOverlay({ mapId }: { mapId: string }) {
  const [legend, setLegend] = useState<Legend | null>(null);

  useEffect(() => {
    let cancelled = false;
    legendsApi
      .forMap(mapId)
      .then((loaded) => {
        if (!cancelled) setLegend(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  if (!legend || legend.entries.length === 0) return null;

  return (
    <Card className="legend-overlay" aria-label="Colour legend">
      <Card.Header className="py-1 px-2 small">{legend.name}</Card.Header>
      <Card.Body className="py-2 px-2">
        <ul className="legend-entries mb-0">
          {legend.entries.map((entry) => (
            <li key={entry.color}>
              <span
                className="legend-swatch"
                style={{ backgroundColor: entry.color }}
                aria-hidden="true"
              />
              {entry.label}
            </li>
          ))}
        </ul>
      </Card.Body>
    </Card>
  );
}

interface LegendPanelProps {
  mapId: string;
  readOnly?: boolean;
  /** Whether the overlay box is shown on the diagram. */
  shown?: boolean;
  onToggleShown?: (shown: boolean) => void;
  onClose: () => void;
  /** So the editor's palette labels pick up the new meanings. */
  onChanged?: () => void;
}

/**
 * The legend editor: name the meaning of each colour, or adopt one of the
 * organisation's predefined legends as a starting point (a copy, not a
 * reference — a blueprint's claims must not change under it).
 */
export function LegendPanel({
  mapId,
  readOnly = false,
  shown = false,
  onToggleShown,
  onClose,
  onChanged,
}: LegendPanelProps) {
  const [name, setName] = useState('Legend');
  const [entries, setEntries] = useState<LegendEntry[]>([]);
  const [templates, setTemplates] = useState<Legend[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([legendsApi.forMap(mapId), legendsApi.templates()])
        .then(([legend, templateList]) => {
          if (legend) {
            setName(legend.name);
            setEntries(legend.entries);
          }
          setTemplates(templateList);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'The legend could not load');
        }),
    [mapId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setError(null);
    try {
      await legendsApi.setForMap(mapId, name, entries);
      setSaved(true);
      onChanged?.();
      window.setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The legend could not be saved');
    }
  };

  const setEntry = (index: number, patch: Partial<LegendEntry>) => {
    setEntries((current) =>
      current.map((entry, at) => (at === index ? { ...entry, ...patch } : entry))
    );
  };

  return (
    <Offcanvas show onHide={onClose} placement="end">
      <Offcanvas.Header closeButton>
        <Offcanvas.Title>Colour legend</Offcanvas.Title>
      </Offcanvas.Header>
      <Offcanvas.Body>
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {onToggleShown && (
          <Form.Check
            type="switch"
            id="show-colour-legend"
            className="mb-3"
            label="Show colour legend on the diagram"
            checked={shown}
            onChange={(event) => onToggleShown(event.target.checked)}
          />
        )}

        {templates.length > 0 && !readOnly && (
          <Form.Group className="mb-3" controlId="legend-template">
            <Form.Label className="small">Start from a predefined legend</Form.Label>
            <Form.Select
              size="sm"
              value=""
              onChange={(event) => {
                const template = templates.find((t) => t.id === event.target.value);
                if (template) {
                  setName(template.name);
                  setEntries(template.entries);
                }
              }}
            >
              <option value="">Choose…</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </Form.Select>
          </Form.Group>
        )}

        <Form.Group className="mb-3" controlId="legend-name">
          <Form.Label className="small">Name</Form.Label>
          <Form.Control
            size="sm"
            value={name}
            readOnly={readOnly}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Group>

        {entries.map((entry, index) => (
          <div className="d-flex gap-2 mb-2 align-items-center" key={index}>
            <Form.Control
              type="color"
              value={entry.color}
              disabled={readOnly}
              aria-label={`Colour ${index + 1}`}
              onChange={(event) => setEntry(index, { color: event.target.value })}
              style={{ width: '3rem' }}
            />
            <Form.Control
              size="sm"
              value={entry.label}
              readOnly={readOnly}
              aria-label={`Meaning of colour ${index + 1}`}
              placeholder="What this colour means"
              onChange={(event) => setEntry(index, { label: event.target.value })}
            />
            {!readOnly && (
              <Button
                variant="link"
                size="sm"
                className="text-danger"
                aria-label={`Remove colour ${index + 1}`}
                onClick={() =>
                  setEntries((current) => current.filter((_, at) => at !== index))
                }
              >
                ×
              </Button>
            )}
          </div>
        ))}

        {!readOnly && (
          <>
            <Button
              variant="outline-secondary"
              size="sm"
              className="me-2"
              onClick={() =>
                setEntries((current) => [...current, { color: DEFAULT_HIGHLIGHT, label: '' }])
              }
            >
              Add colour
            </Button>
            <Button size="sm" onClick={() => void save()}>
              {saved ? 'Saved' : 'Save legend'}
            </Button>
          </>
        )}
      </Offcanvas.Body>
    </Offcanvas>
  );
}
