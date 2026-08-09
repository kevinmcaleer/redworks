import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Form, Spinner } from 'react-bootstrap';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  documentationApi,
  mapsApi,
  type DocumentedActivity,
  type DocumentedMilestone,
  type ProcessDocumentation,
  type Problem,
  type PropertyDefinition,
  type TargetKind,
} from '../services/api';
import DetailsDialog from '../components/details/DetailsDialog';
import { renderMarkdown } from '../utils/richText';
import '../styles/documentation.css';

function minutesAsWords(minutes: number | null): string {
  if (minutes === null || Number.isNaN(minutes)) return '—';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / (60 * 24)).toFixed(1)} days`;
}

function words(value: string): string {
  return value.replace(/_/g, ' ');
}

/** The value of one property, said the way the dialog says it. */
function shownValue(definition: PropertyDefinition, value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  if (definition.value_type === 'duration') return minutesAsWords(Number(value));
  if (definition.value_type === 'choice') return words(String(value));
  return String(value);
}

interface PropertyListProps {
  properties: Record<string, unknown>;
  cycleTime?: number | null;
  definitions: PropertyDefinition[];
}

/** The answers an element has given, in the order the Details tab asks. */
function PropertyList({ properties, cycleTime = null, definitions }: PropertyListProps) {
  const answered = definitions.filter(
    (definition) => properties[definition.key] !== undefined
  );
  if (answered.length === 0 && cycleTime === null) return null;

  return (
    <dl className="doc-properties">
      {answered.map((definition) => (
        <div className="doc-property" key={definition.key}>
          <dt>
            {definition.color && (
              <span
                className="property-swatch"
                style={{ backgroundColor: definition.color }}
                aria-hidden="true"
              />
            )}
            {definition.label}
          </dt>
          <dd>{shownValue(definition, properties[definition.key])}</dd>
        </div>
      ))}
      {cycleTime !== null && (
        <div className="doc-property">
          <dt>Cycle Time</dt>
          <dd>{minutesAsWords(cycleTime)} (work + wait)</dd>
        </div>
      )}
    </dl>
  );
}

function ProblemList({ problems }: { problems: Problem[] }) {
  if (problems.length === 0) return null;
  return (
    <div className="doc-problems">
      <h6>Problems</h6>
      <ul>
        {problems.map((problem) => (
          <li key={problem.id}>
            <strong>{problem.title}</strong>
            <span className="text-muted small">
              {' '}
              {problem.severity ? `${words(problem.severity)} severity` : ''}
              {problem.severity && problem.frequency ? ' · ' : ''}
              {problem.frequency ? words(problem.frequency) : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Markdown documentation, rendered with the same renderer the editor previews. */
function Prose({ source }: { source: string | null }) {
  if (!source?.trim()) return null;
  return (
    <div
      className="doc-prose"
      // Safe: renderMarkdown escapes everything before adding its own tags.
      dangerouslySetInnerHTML={{ __html: renderMarkdown(source) }}
    />
  );
}

interface HoverActionsProps {
  name: string;
  expanded: boolean;
  onToggle: () => void;
  /** Absent in read-only renderings: the published document is not editable. */
  onEdit?: () => void;
  onCopyLink: () => void;
  copied: boolean;
  annotationCount?: number;
  annotationsShown?: boolean;
  onToggleAnnotations?: () => void;
}

/** The menu that appears while hovering an entry. Never printed. */
function HoverActions({
  name,
  expanded,
  onToggle,
  onEdit,
  onCopyLink,
  copied,
  annotationCount = 0,
  annotationsShown,
  onToggleAnnotations,
}: HoverActionsProps) {
  return (
    <span className="doc-actions d-print-none" role="group" aria-label={`Actions for ${name}`}>
      {onEdit && (
        <Button variant="link" size="sm" onClick={onEdit}>
          Edit details
        </Button>
      )}
      <Button variant="link" size="sm" onClick={onToggle}>
        {expanded ? 'Collapse' : 'Expand'}
      </Button>
      <Button variant="link" size="sm" onClick={onCopyLink}>
        {copied ? 'Copied!' : 'Copy link'}
      </Button>
      {annotationCount > 0 && onToggleAnnotations && (
        <Button variant="link" size="sm" onClick={onToggleAnnotations}>
          {annotationsShown ? 'Hide notes' : `Notes (${annotationCount})`}
        </Button>
      )}
    </span>
  );
}

interface DocumentationViewProps {
  /** Read the published snapshot rather than the working version. */
  published?: boolean;
  /** No editing affordances — what View mode and viewers get. */
  readOnly?: boolean;
}

function DocumentationView({ published = false, readOnly = false }: DocumentationViewProps) {
  const { mapId } = useParams();
  const location = useLocation();

  const [doc, setDoc] = useState<ProcessDocumentation | null>(null);
  const [definitions, setDefinitions] = useState<PropertyDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showAnnotations, setShowAnnotations] = useState(true);
  /** Per-element choices that override the Show All Details switch. */
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [annotationOverrides, setAnnotationOverrides] = useState<Record<string, boolean>>(
    {}
  );
  const [editing, setEditing] = useState<{ kind: TargetKind; id: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const highlightedRef = useRef<string | null>(null);

  const load = async () => {
    if (!mapId) return;
    try {
      const [loaded, defs] = await Promise.all([
        documentationApi.get(mapId, published),
        mapsApi.propertyDefinitions(),
      ]);
      setDoc(loaded);
      setDefinitions(defs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The documentation could not load');
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId, published]);

  // A deep link lands directly on its element: expanded, scrolled to, marked.
  useEffect(() => {
    if (!doc) return;
    const match = /^#el-(.+)$/.exec(location.hash);
    if (!match || highlightedRef.current === match[1]) return;
    highlightedRef.current = match[1];
    setExpandedOverrides((current) => ({ ...current, [match[1]]: true }));
    // After the expand has rendered, or the scroll target may still move.
    requestAnimationFrame(() => {
      const target = document.getElementById(`el-${match[1]}`);
      if (target) {
        target.scrollIntoView({ block: 'start' });
        target.classList.add('doc-highlight');
      }
    });
  }, [doc, location.hash]);

  const isExpanded = (id: string) => expandedOverrides[id] ?? showAll;
  const toggleExpanded = (id: string) =>
    setExpandedOverrides((current) => ({ ...current, [id]: !isExpanded(id) }));
  const annotationsShown = (id: string) => annotationOverrides[id] ?? showAnnotations;

  const copyLink = (id: string) => {
    const link = `${window.location.origin}/maps/${mapId}/documentation#el-${id}`;
    void navigator.clipboard?.writeText(link);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1500);
  };

  const activityCount = useMemo(() => {
    if (!doc) return 0;
    const count = (activities: DocumentedActivity[]): number =>
      activities.reduce((total, activity) => total + 1 + count(activity.children), 0);
    return (
      doc.milestones.reduce((total, m) => total + count(m.activities), 0) +
      count(doc.unassigned)
    );
  }, [doc]);

  function ActivityEntry({ activity }: { activity: DocumentedActivity }) {
    const expanded = isExpanded(activity.id);
    const notes = annotationsShown(activity.id);
    return (
      <div className="doc-activity" id={`el-${activity.id}`}>
        <div className="doc-entry-head">
          <span className="doc-number">{activity.number}</span>
          <span className="doc-activity-label">{activity.label}</span>
          {activity.participant && (
            <Badge bg="light" text="dark" className="doc-participant">
              {activity.participant}
            </Badge>
          )}
          {activity.subtype !== 'normal' && (
            <span className="doc-subtype">{words(activity.subtype)}</span>
          )}
          {activity.problems.length > 0 && (
            <Badge bg="warning" text="dark">
              {activity.problems.length}
            </Badge>
          )}
          {activity.linked_map_id && (
            <Link
              to={`/maps/${activity.linked_map_id}/documentation`}
              className="doc-linked small"
            >
              linked process
            </Link>
          )}
          <HoverActions
            name={activity.label}
            expanded={expanded}
            onToggle={() => toggleExpanded(activity.id)}
            onEdit={
              readOnly ? undefined : () => setEditing({ kind: 'node', id: activity.id })
            }
            onCopyLink={() => copyLink(activity.id)}
            copied={copiedId === activity.id}
            annotationCount={activity.annotations.length}
            annotationsShown={notes}
            onToggleAnnotations={() =>
              setAnnotationOverrides((current) => ({
                ...current,
                [activity.id]: !notes,
              }))
            }
          />
        </div>

        {/* Kept in the DOM when collapsed so printing always produces the
            whole document, not whatever happened to be open. */}
        <div className={expanded ? 'doc-entry-body' : 'doc-entry-body d-none d-print-block'}>
          <PropertyList
            properties={activity.properties}
            cycleTime={activity.cycle_time}
            definitions={definitions}
          />
          <Prose source={activity.documentation} />
          <ProblemList problems={activity.problems} />
        </div>

        {activity.annotations.length > 0 && notes && (
          <ul className="doc-annotations">
            {activity.annotations.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        )}

        {activity.children.length > 0 && (
          <div className="doc-children">
            {activity.children.map((child) => (
              <ActivityEntry key={child.id} activity={child} />
            ))}
          </div>
        )}
      </div>
    );
  }

  function MilestoneSection({ milestone }: { milestone: DocumentedMilestone }) {
    const expanded = isExpanded(milestone.id);
    return (
      <section className="doc-milestone" id={`el-${milestone.id}`}>
        <div className="doc-entry-head">
          {milestone.color && (
            <span
              className="doc-milestone-color"
              style={{ backgroundColor: milestone.color }}
              aria-hidden="true"
            />
          )}
          <h2>{milestone.name}</h2>
          <HoverActions
            name={milestone.name}
            expanded={expanded}
            onToggle={() => toggleExpanded(milestone.id)}
            onEdit={
              readOnly
                ? undefined
                : () => setEditing({ kind: 'milestone', id: milestone.id })
            }
            onCopyLink={() => copyLink(milestone.id)}
            copied={copiedId === milestone.id}
          />
        </div>
        {milestone.description && <p className="text-muted">{milestone.description}</p>}
        <div className={expanded ? 'doc-entry-body' : 'doc-entry-body d-none d-print-block'}>
          <PropertyList properties={milestone.properties} definitions={definitions} />
          <Prose source={milestone.documentation} />
          <ProblemList problems={milestone.problems} />
        </div>
        {milestone.activities.map((activity) => (
          <ActivityEntry key={activity.id} activity={activity} />
        ))}
      </section>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" className="m-4">
        {error}
      </Alert>
    );
  }

  if (!doc) {
    return (
      <div className="text-center py-5 w-100" role="status">
        <Spinner animation="border" />
        <p className="text-muted mt-2">Assembling the document…</p>
      </div>
    );
  }

  return (
    <div className="documentation-view">
      <div className="documentation-toolbar d-print-none">
        <Form.Check
          type="switch"
          id="show-all-details"
          label="Show all details"
          checked={showAll}
          onChange={(event) => {
            setShowAll(event.target.checked);
            // The switch speaks for every element again.
            setExpandedOverrides({});
          }}
        />
        <Form.Check
          type="switch"
          id="show-annotations"
          label="Annotations"
          checked={showAnnotations}
          onChange={(event) => {
            setShowAnnotations(event.target.checked);
            setAnnotationOverrides({});
          }}
        />
        <span className="text-muted small ms-auto">
          {activityCount} {activityCount === 1 ? 'activity' : 'activities'}
        </span>
        <Button variant="outline-secondary" size="sm" onClick={() => window.print()}>
          Print
        </Button>
      </div>

      <article className="documentation-page">
        <header className="doc-process" id={`el-${doc.map_id}`}>
          <div className="doc-entry-head">
            <h1>{doc.name}</h1>
            <HoverActions
              name={doc.name}
              expanded={isExpanded(doc.map_id)}
              onToggle={() => toggleExpanded(doc.map_id)}
              onEdit={
                readOnly ? undefined : () => setEditing({ kind: 'map', id: doc.map_id })
              }
              onCopyLink={() => copyLink(doc.map_id)}
              copied={copiedId === doc.map_id}
            />
          </div>
          {doc.description && <p className="lead">{doc.description}</p>}
          <div
            className={
              isExpanded(doc.map_id) ? 'doc-entry-body' : 'doc-entry-body d-none d-print-block'
            }
          >
            <PropertyList properties={doc.properties} definitions={definitions} />
            <Prose source={doc.documentation} />
            <ProblemList problems={doc.problems} />
          </div>
        </header>

        {activityCount === 0 && doc.milestones.length === 0 ? (
          <Alert variant="light" className="border">
            Nothing to read yet. Capture the process in the Discovery Map first;
            this view describes what you captured.
          </Alert>
        ) : (
          <>
            {doc.milestones.map((milestone) => (
              <MilestoneSection key={milestone.id} milestone={milestone} />
            ))}
            {doc.unassigned.length > 0 && (
              <section className="doc-milestone">
                <div className="doc-entry-head">
                  <h2 className="text-muted">Not in a milestone</h2>
                </div>
                {doc.unassigned.map((activity) => (
                  <ActivityEntry key={activity.id} activity={activity} />
                ))}
              </section>
            )}
          </>
        )}
      </article>

      {editing && mapId && (
        <DetailsDialog
          mapId={mapId}
          targetKind={editing.kind}
          targetId={editing.id}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}

export default DocumentationView;
