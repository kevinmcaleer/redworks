import { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, ButtonGroup } from 'react-bootstrap';
import mermaid from 'mermaid';

mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' });

interface MermaidPaneProps {
  code: string;
  collapsed: boolean;
  onToggle: () => void;
}

type View = 'diagram' | 'source';

/** Renders Mermaid source to SVG, returning an error message instead of throwing. */
async function renderDiagram(
  id: string,
  code: string
): Promise<{ svg?: string; error?: string }> {
  try {
    const { svg } = await mermaid.render(id, code);
    return { svg };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not render this diagram' };
  }
}

function MermaidPane({ code, collapsed, onToggle }: MermaidPaneProps) {
  const [view, setView] = useState<View>('diagram');
  const [svg, setSvg] = useState<string>('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const baseId = useId().replace(/:/g, '');
  const renderSeq = useRef(0);

  useEffect(() => {
    if (collapsed || view !== 'diagram') return;

    const seq = ++renderSeq.current;
    void renderDiagram(`mermaid-${baseId}-${seq}`, code).then((result) => {
      // A newer render started while this one was in flight; discard this one.
      if (seq !== renderSeq.current) return;
      setSvg(result.svg ?? '');
      setRenderError(result.error ?? null);
    });
  }, [code, collapsed, view, baseId]);

  const copyToClipboard = async () => {
    try {
      // Unavailable on insecure origins, so this genuinely can fail.
      await navigator.clipboard.writeText(code);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    setTimeout(() => setCopyState('idle'), 2000);
  };

  if (collapsed) {
    return (
      <div className="mermaid-pane collapsed">
        <Button
          variant="link"
          size="sm"
          onClick={onToggle}
          style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
        >
          Mermaid
        </Button>
      </div>
    );
  }

  return (
    <div className="mermaid-pane">
      <div className="mermaid-pane-header">
        <ButtonGroup size="sm">
          <Button
            variant={view === 'diagram' ? 'secondary' : 'outline-secondary'}
            onClick={() => setView('diagram')}
            aria-pressed={view === 'diagram'}
          >
            Diagram
          </Button>
          <Button
            variant={view === 'source' ? 'secondary' : 'outline-secondary'}
            onClick={() => setView('source')}
            aria-pressed={view === 'source'}
          >
            Source
          </Button>
        </ButtonGroup>
        <div>
          <Button
            variant="outline-secondary"
            size="sm"
            onClick={() => void copyToClipboard()}
            className="me-2"
          >
            {copyState === 'copied'
              ? 'Copied'
              : copyState === 'failed'
                ? 'Copy failed'
                : 'Copy'}
          </Button>
          <Button variant="outline-secondary" size="sm" onClick={onToggle}>
            Hide
          </Button>
        </div>
      </div>

      <div className="mermaid-pane-content">
        {view === 'source' ? (
          <pre>{code}</pre>
        ) : renderError ? (
          <Alert variant="warning" className="small mb-0">
            <div className="fw-bold">Diagram could not be rendered</div>
            <div className="mb-2">{renderError}</div>
            <Button variant="outline-secondary" size="sm" onClick={() => setView('source')}>
              View source
            </Button>
          </Alert>
        ) : (
          <div
            className="mermaid-diagram"
            data-testid="mermaid-diagram"
            // Mermaid sanitises its own output and runs with securityLevel
            // 'strict', which strips scripts and inline handlers.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )}
      </div>
    </div>
  );
}

export default MermaidPane;
