import { Button } from 'react-bootstrap';

interface MermaidPaneProps {
  code: string;
  collapsed: boolean;
  onToggle: () => void;
}

function MermaidPane({ code, collapsed, onToggle }: MermaidPaneProps) {
  const copyToClipboard = () => {
    navigator.clipboard.writeText(code);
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
        <span>Mermaid Code</span>
        <div>
          <Button variant="outline-secondary" size="sm" onClick={copyToClipboard} className="me-2">
            Copy
          </Button>
          <Button variant="outline-secondary" size="sm" onClick={onToggle}>
            Hide
          </Button>
        </div>
      </div>
      <div className="mermaid-pane-content">
        <pre>{code}</pre>
      </div>
    </div>
  );
}

export default MermaidPane;
