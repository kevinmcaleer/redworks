import { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { mapsApi } from '../../services/api';
import MermaidPane from '../MermaidPane';

/** The map as Mermaid text, for pasting into a wiki or a README. */
function MermaidSource({
  mapId,
  view,
  published,
  onClose,
}: {
  mapId: string;
  view: 'discovery' | 'diagram';
  published: boolean;
  onClose: () => void;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    mapsApi
      .getMermaid(mapId, view, published)
      .then(({ mermaid }) => {
        if (!cancelled) setCode(mermaid);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'The source could not load');
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, view, published]);

  return (
    <Modal show size="lg" onHide={onClose}>
      <Modal.Header closeButton>
        <Modal.Title>Mermaid source</Modal.Title>
      </Modal.Header>
      <Modal.Body className="mermaid-source">
        {error ?? (code !== null && (
          <MermaidPane code={code} collapsed={false} onToggle={onClose} />
        ))}
      </Modal.Body>
    </Modal>
  );
}

export default MermaidSource;
