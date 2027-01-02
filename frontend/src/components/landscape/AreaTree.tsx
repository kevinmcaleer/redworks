import { Link } from 'react-router-dom';
import { outlineOf, placePath, TOP, type Place, type Tree } from '../../utils/landscape';

/** Everything in the organisation, as an outline to jump around by. */
export function AreaTree({
  tree,
  current,
  pathOf = placePath,
}: {
  tree: Tree;
  current: string;
  /** Where each place opens, when not as its map. */
  pathOf?: (place: Place) => string;
}) {
  return (
    <nav aria-label="All areas and processes" className="ls-tree">
      <ul>
        {outlineOf(tree, TOP).map(({ place, depth }) => (
          <li key={place.id || 'top'} style={{ paddingLeft: `${depth * 14}px` }}>
            <Link
              to={pathOf(place)}
              className={`ls-tree-item ls-tree-${place.kind}`}
              aria-current={place.id === current ? 'page' : undefined}
            >
              <span className="ls-tree-mark" aria-hidden="true" />
              {place.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
