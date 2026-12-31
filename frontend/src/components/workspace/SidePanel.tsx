import { Button } from 'react-bootstrap';

/** The column beside the maps: one step, or a list about the whole process. */
function SidePanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <aside className="ws-side" aria-label={title}>
      <div className="ws-side-head">
        <h2 className="ws-title me-auto">{title}</h2>
        <Button variant="link" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      {children}
    </aside>
  );
}

export default SidePanel;
