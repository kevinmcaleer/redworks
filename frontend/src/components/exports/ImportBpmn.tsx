import { useRef, useState } from 'react';
import { Alert, Button, Modal } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { exportsApi } from '../../services/api';

/**
 * BPMN 2.0 import: one file becomes one new blueprint, and the normalization
 * report says exactly what was transformed on the way in — a file that
 * imported silently changed would be a file that lied.
 */
function ImportBpmn({ spaceId }: { spaceId: string | null }) {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{
    map_id: string;
    name: string;
    report: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      setResult(await exportsApi.importBpmn(file, spaceId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file could not be imported');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="outline-secondary"
        size="sm"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
      >
        {busy ? 'Importing…' : 'Import BPMN'}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".bpmn,.xml"
        hidden
        aria-label="BPMN file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = '';
        }}
      />
      {error && (
        <Alert
          variant="danger"
          dismissible
          onClose={() => setError(null)}
          className="mt-2 mb-0 py-1 px-2 small"
        >
          {error}
        </Alert>
      )}

      <Modal show={result !== null} onHide={() => setResult(null)}>
        <Modal.Header closeButton>
          <Modal.Title>Imported: {result?.name}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {result?.report.length ? (
            <>
              <p className="small text-muted mb-2">
                What was normalized on the way in:
              </p>
              <ul className="small">
                {result.report.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-muted mb-0">
              Imported cleanly — nothing needed normalizing.
            </p>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setResult(null)}>
            Close
          </Button>
          <Button
            onClick={() => {
              const target = result;
              setResult(null);
              if (target) navigate(`/maps/${target.map_id}`);
            }}
          >
            Open the blueprint
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}

export default ImportBpmn;
