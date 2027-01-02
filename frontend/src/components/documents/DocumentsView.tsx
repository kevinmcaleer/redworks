import { useMemo } from 'react';
import { Alert, Spinner } from 'react-bootstrap';
import { useDocuments } from '../../hooks/useDocuments';
import type { Landscape } from '../../services/api';
import {
  areaShape,
  placeOf,
  processShape,
  sheetsOf,
  type StandIn,
} from '../../utils/documents';
import type { Tree } from '../../utils/landscape';
import DocumentMatrix from './DocumentMatrix';

interface DocumentsViewProps {
  /** An area, or a process when `mapId` is given. */
  areaId?: string;
  mapId?: string;
  name: string;
  landscape: Landscape;
  tree: Tree;
  published?: boolean;
  /** Set when the process is a future state. */
  standIn?: StandIn;
}

/** The documents of one area or one process, as a matrix. */
function DocumentsView({
  areaId = '',
  mapId,
  name,
  landscape,
  tree,
  published = false,
  standIn,
}: DocumentsViewProps) {
  const { register, error, update } = useDocuments({ mapId, published });
  const standInId = standIn?.mapId;
  const insteadOf = standIn?.insteadOf;
  const sheets = useMemo(
    () =>
      register &&
      sheetsOf(
        register,
        tree,
        landscape,
        standInId && insteadOf ? { mapId: standInId, insteadOf } : undefined,
      ),
    [register, tree, landscape, standInId, insteadOf],
  );

  if (!register || !sheets) {
    return error ? (
      <Alert variant="danger" className="m-4">
        {error}
      </Alert>
    ) : (
      <div className="p-5 text-center w-100">
        <Spinner animation="border" role="status" aria-label="Loading the documents" />
      </div>
    );
  }
  return (
    <section className="doc-view" aria-label={`Documents of ${name}`}>
      {error && (
        <Alert variant="danger" className="m-3 mb-0">
          {error}
        </Alert>
      )}
      <DocumentMatrix
        name={name}
        sheets={sheets}
        shape={
          mapId ? processShape(register, mapId) : areaShape(tree, landscape, areaId)
        }
        readOnly={!register.can_edit || published}
        placeOf={(step) => placeOf(tree, step)}
        onChange={(id, changes) => void update(id, changes)}
      />
    </section>
  );
}

export default DocumentsView;
