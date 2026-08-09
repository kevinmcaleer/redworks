import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Form, Modal, Nav, Spinner } from 'react-bootstrap';
import {
  mapsApi,
  type ElementDetails,
  type Problem,
  type PropertyDefinition,
  type TargetKind,
} from '../../services/api';
import DocumentationEditor from './DocumentationEditor';
import GlossaryField, { EnumeratedField } from './GlossaryField';
import CommentsTab, { UnreadBadge } from './CommentsTab';
import DecisionsTab from './DecisionsTab';
import { commentsApi } from '../../services/api';
import { embeddedAttachmentIds } from '../../utils/richText';

const TABS = ['Details', 'Problems', 'Documentation', 'Attachments', 'Comments'] as const;
type Tab = (typeof TABS)[number] | 'Decisions';

/** The fixed sets, mirroring `app/models/properties.py`. */
const CHOICES: Record<string, string[]> = {
  risk: ['low', 'medium', 'high'],
  value_add: ['value_add', 'business_value_add', 'non_value_add'],
};
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const FREQUENCIES = ['rare', 'occasional', 'frequent', 'constant'];

interface DetailsDialogProps {
  mapId: string;
  targetKind: TargetKind;
  targetId: string;
  readOnly?: boolean;
  /** True for Decision tasks: adds the tab linking decision artifacts. */
  decisionTask?: boolean;
  onClose: () => void;
  /** So the canvas can redraw a problem marker or a changed participant. */
  onSaved?: () => void;
}

function minutesAsWords(minutes: number | null): string {
  if (minutes === null || Number.isNaN(minutes)) return '—';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / (60 * 24)).toFixed(1)} days`;
}

function labelFor(value: string): string {
  return value.replace(/_/g, ' ');
}

/**
 * Everything an element says about itself, in four tabs.
 *
 * The same dialog for an activity, a milestone and the process itself: they are
 * asked the same questions, and a milestone that could not carry a problem or
 * an attachment would leave "the Ordering stage is where everything stalls"
 * with nowhere to live.
 *
 * Properties are rendered from the definitions the server returns rather than a
 * list held here, so the custom properties Roadmap 11 adds appear without this
 * component changing.
 */
function DetailsDialog({
  mapId,
  targetKind,
  targetId,
  readOnly = false,
  decisionTask = false,
  onClose,
  onSaved,
}: DetailsDialogProps) {
  const [tab, setTab] = useState<Tab>('Details');
  const [definitions, setDefinitions] = useState<PropertyDefinition[]>([]);
  const [details, setDetails] = useState<ElementDetails | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [documentation, setDocumentation] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [unreadComments, setUnreadComments] = useState(0);

  useEffect(() => {
    let cancelled = false;
    commentsApi
      .list(mapId, targetKind, targetId)
      .then((page) => {
        if (!cancelled) setUnreadComments(page.unread);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapId, targetKind, targetId]);

  const load = useCallback(async () => {
    const [loaded, defs] = await Promise.all([
      mapsApi.getDetails(mapId, targetKind, targetId),
      mapsApi.propertyDefinitions(),
    ]);
    setDetails(loaded);
    setDefinitions(defs);
    setDraft(loaded.properties);
    setDocumentation(loaded.documentation ?? '');
  }, [mapId, targetKind, targetId]);

  useEffect(() => {
    let cancelled = false;
    load().catch((error: unknown) => {
      if (!cancelled) {
        setLoadError(
          error instanceof Error ? error.message : 'Those details could not be loaded'
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const grouped = useMemo(() => {
    const groups = new Map<string, PropertyDefinition[]>();
    for (const definition of definitions) {
      groups.set(definition.group_name, [
        ...(groups.get(definition.group_name) ?? []),
        definition,
      ]);
    }
    return [...groups.entries()];
  }, [definitions]);

  // Work plus wait, recomputed as it is typed rather than waiting for the
  // server's answer: the total is the reason the two are asked separately.
  const cycleTime = useMemo(() => {
    const work = Number(draft.work_time ?? 0);
    const wait = Number(draft.wait_time ?? 0);
    if (draft.work_time == null && draft.wait_time == null) return null;
    return (Number.isNaN(work) ? 0 : work) + (Number.isNaN(wait) ? 0 : wait);
  }, [draft.work_time, draft.wait_time]);

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      const saved = await mapsApi.saveDetails(mapId, targetKind, targetId, {
        properties: draft,
        documentation: documentation || null,
      });
      setDetails(saved);
      setDraft(saved.properties);
      onSaved?.();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'That could not be saved');
    } finally {
      setSaving(false);
    }
  };

  const setValue = (definition: PropertyDefinition, raw: string) => {
    setDraft((current) => {
      const next = { ...current };
      if (!raw.trim()) {
        delete next[definition.key];
        return next;
      }
      if (definition.value_type === 'text_list') {
        // Comma-separated because that is how people type a list of names.
        next[definition.key] = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
      } else if (definition.value_type === 'number' || definition.value_type === 'duration') {
        const parsed = Number(raw);
        next[definition.key] = Number.isNaN(parsed) ? raw : parsed;
      } else {
        next[definition.key] = raw;
      }
      return next;
    });
  };

  const shown = (definition: PropertyDefinition): string => {
    const value = draft[definition.key];
    if (value === undefined || value === null) return '';
    return Array.isArray(value) ? value.join(', ') : String(value);
  };

  const embedded = useMemo(() => new Set(embeddedAttachmentIds(documentation)), [
    documentation,
  ]);

  return (
    <Modal show onHide={onClose} size="lg" scrollable>
      <Modal.Header closeButton>
        <Modal.Title className="h5">
          {details?.name ?? 'Details'}{' '}
          <span className="text-muted small">{labelFor(targetKind)}</span>
        </Modal.Title>
      </Modal.Header>

      <Modal.Body>
        {loadError && <Alert variant="danger">{loadError}</Alert>}
        {!details && !loadError && (
          <div className="text-center py-4">
            <Spinner animation="border" role="status" />
          </div>
        )}

        {details && (
          <>
            <Nav variant="tabs" activeKey={tab} className="mb-3" role="tablist">
              {[...TABS, ...(decisionTask ? (['Decisions'] as const) : [])].map((entry) => (
                <Nav.Item key={entry}>
                  <Nav.Link eventKey={entry} onClick={() => setTab(entry)}>
                    {entry}
                    {entry === 'Problems' && details.problems.length > 0 && (
                      <Badge bg="warning" text="dark" className="ms-2">
                        {details.problems.length}
                      </Badge>
                    )}
                    {entry === 'Attachments' && details.attachments.length > 0 && (
                      <Badge bg="secondary" className="ms-2">
                        {details.attachments.length}
                      </Badge>
                    )}
                    {entry === 'Comments' && <UnreadBadge count={unreadComments} />}
                  </Nav.Link>
                </Nav.Item>
              ))}
            </Nav>

            {tab === 'Details' && (
              <div className="details-properties">
                {grouped.map(([group, entries]) => (
                  <section key={group} className="mb-3">
                    <h6 className="text-muted text-uppercase small">{group}</h6>
                    {entries.map((definition) => (
                      <Form.Group
                        key={definition.key}
                        className="mb-2"
                        // Associates the label with its field, so the form is
                        // navigable by screen reader rather than only by eye.
                        controlId={`property-${definition.key}`}
                      >
                        <Form.Label className="small mb-1">
                          {definition.color && (
                            <span
                              className="property-swatch"
                              style={{ backgroundColor: definition.color }}
                              aria-hidden="true"
                            />
                          )}
                          {definition.label}
                        </Form.Label>
                        {definition.value_type === 'choice' ? (
                          <Form.Select
                            size="sm"
                            disabled={readOnly}
                            value={shown(definition)}
                            onChange={(event) => setValue(definition, event.target.value)}
                          >
                            <option value="">—</option>
                            {(CHOICES[definition.key] ?? []).map((choice) => (
                              <option key={choice} value={choice}>
                                {labelFor(choice)}
                              </option>
                            ))}
                          </Form.Select>
                        ) : definition.enumerated ? (
                          <EnumeratedField
                            category={definition.key}
                            value={shown(definition)}
                            readOnly={readOnly}
                            onChange={(raw) => setValue(definition, raw)}
                          />
                        ) : definition.value_type === 'text' ||
                          definition.value_type === 'text_list' ? (
                          <GlossaryField
                            category={definition.key}
                            list={definition.value_type === 'text_list'}
                            value={shown(definition)}
                            readOnly={readOnly}
                            placeholder={
                              definition.value_type === 'text_list'
                                ? 'Separate with commas'
                                : ''
                            }
                            onChange={(raw) => setValue(definition, raw)}
                          />
                        ) : (
                          <Form.Control
                            size="sm"
                            type={
                              definition.value_type === 'date' ? 'date' : 'number'
                            }
                            readOnly={readOnly}
                            value={shown(definition)}
                            placeholder={
                              definition.value_type === 'duration' ? 'Minutes' : ''
                            }
                            onChange={(event) => setValue(definition, event.target.value)}
                          />
                        )}
                        {definition.help_text && (
                          <Form.Text muted>{definition.help_text}</Form.Text>
                        )}
                      </Form.Group>
                    ))}
                  </section>
                ))}

                {/* Derived, never typed: a third number able to disagree with
                    the two it came from is exactly what this avoids. */}
                <p className="small text-muted mb-0" data-testid="cycle-time">
                  Cycle time: <strong>{minutesAsWords(cycleTime)}</strong>
                  {cycleTime !== null && ' (work + wait)'}
                </p>
              </div>
            )}

            {tab === 'Problems' && (
              <ProblemsTab
                mapId={mapId}
                targetKind={targetKind}
                targetId={targetId}
                problems={details.problems}
                readOnly={readOnly}
                onChanged={async () => {
                  await load();
                  onSaved?.();
                }}
              />
            )}

            {tab === 'Documentation' && (
              <DocumentationEditor
                value={documentation}
                readOnly={readOnly}
                onChange={setDocumentation}
                onUploadImage={async (file) => {
                  const stored = await mapsApi.uploadAttachment(
                    mapId,
                    targetKind,
                    targetId,
                    file,
                    true
                  );
                  await load();
                  return { url: mapsApi.attachmentUrl(mapId, stored.id), name: stored.name };
                }}
              />
            )}

            {tab === 'Attachments' && (
              <AttachmentsTab
                mapId={mapId}
                targetKind={targetKind}
                targetId={targetId}
                details={details}
                embedded={embedded}
                readOnly={readOnly}
                onChanged={load}
              />
            )}

            {tab === 'Comments' && (
              <CommentsTab
                mapId={mapId}
                targetKind={targetKind}
                targetId={targetId}
                readOnly={readOnly}
                onUnreadChanged={setUnreadComments}
              />
            )}

            {tab === 'Decisions' && decisionTask && (
              <DecisionsTab mapId={mapId} nodeId={targetId} readOnly={readOnly} />
            )}
          </>
        )}
      </Modal.Body>

      <Modal.Footer>
        {failure && <span className="text-danger small me-auto">{failure}</span>}
        <Button variant="outline-secondary" onClick={onClose}>
          Close
        </Button>
        {!readOnly && (
          <Button variant="primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        )}
      </Modal.Footer>
    </Modal>
  );
}

interface ProblemsTabProps {
  mapId: string;
  targetKind: TargetKind;
  targetId: string;
  problems: Problem[];
  readOnly: boolean;
  onChanged: () => void | Promise<void>;
}

/**
 * What goes wrong here, how badly and how often.
 *
 * Two questions rather than one priority: a daily annoyance and a rare
 * catastrophe are both worth fixing, for different reasons, and one number
 * cannot say which this is.
 */
function ProblemsTab({
  mapId,
  targetKind,
  targetId,
  problems,
  readOnly,
  onChanged,
}: ProblemsTabProps) {
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState('');
  const [frequency, setFrequency] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const add = async () => {
    if (!title.trim()) return;
    setFailure(null);
    try {
      await mapsApi.addProblem(mapId, targetKind, targetId, {
        title: title.trim(),
        severity: severity || null,
        frequency: frequency || null,
      });
      setTitle('');
      setSeverity('');
      setFrequency('');
      await onChanged();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'That problem could not be added');
    }
  };

  return (
    <div>
      {problems.length === 0 && (
        <p className="text-muted small">Nothing recorded against this yet.</p>
      )}

      <ul className="problem-list">
        {problems.map((problem) => (
          <li key={problem.id} className="problem-row">
            <div>
              <strong>{problem.title}</strong>
              <div className="small text-muted">
                {problem.severity ? `${labelFor(problem.severity)} severity` : 'no severity'}
                {' · '}
                {problem.frequency ? labelFor(problem.frequency) : 'frequency not said'}
              </div>
            </div>
            {!readOnly && (
              <Button
                variant="link"
                size="sm"
                className="text-danger"
                aria-label={`Remove ${problem.title}`}
                onClick={async () => {
                  await mapsApi.deleteProblem(mapId, problem.id);
                  await onChanged();
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>

      {!readOnly && (
        <div className="problem-add mt-3">
          <Form.Control
            size="sm"
            className="mb-2"
            placeholder="What goes wrong here?"
            aria-label="Problem"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <div className="d-flex gap-2">
            <Form.Select
              size="sm"
              aria-label="Severity"
              value={severity}
              onChange={(event) => setSeverity(event.target.value)}
            >
              <option value="">Severity…</option>
              {SEVERITIES.map((entry) => (
                <option key={entry} value={entry}>
                  {labelFor(entry)}
                </option>
              ))}
            </Form.Select>
            <Form.Select
              size="sm"
              aria-label="Frequency"
              value={frequency}
              onChange={(event) => setFrequency(event.target.value)}
            >
              <option value="">Frequency…</option>
              {FREQUENCIES.map((entry) => (
                <option key={entry} value={entry}>
                  {labelFor(entry)}
                </option>
              ))}
            </Form.Select>
            <Button size="sm" onClick={() => void add()} disabled={!title.trim()}>
              Add
            </Button>
          </div>
          {failure && <p className="text-danger small mt-2 mb-0">{failure}</p>}
        </div>
      )}
    </div>
  );
}

interface AttachmentsTabProps {
  mapId: string;
  targetKind: TargetKind;
  targetId: string;
  details: ElementDetails;
  embedded: Set<string>;
  readOnly: boolean;
  onChanged: () => void | Promise<void>;
}

function AttachmentsTab({
  mapId,
  targetKind,
  targetId,
  details,
  embedded,
  readOnly,
  onChanged,
}: AttachmentsTabProps) {
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const upload = async (file: File) => {
    setFailure(null);
    try {
      await mapsApi.uploadAttachment(mapId, targetKind, targetId, file);
      await onChanged();
    } catch (error) {
      // A quota refusal says how much room there is; showing it verbatim is
      // the difference between "no" and something a person can act on.
      setFailure(error instanceof Error ? error.message : 'That file could not be stored');
    }
  };

  return (
    <div>
      <ul className="attachment-list">
        {details.attachments.map((attachment) => (
          <li key={attachment.id} className="attachment-row">
            <div>
              {attachment.kind === 'link' ? (
                <a href={attachment.url ?? '#'} target="_blank" rel="noreferrer noopener">
                  {attachment.name}
                </a>
              ) : (
                <a
                  href={mapsApi.attachmentUrl(mapId, attachment.id)}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {attachment.name}
                </a>
              )}
              <div className="small text-muted">
                {attachment.kind === 'file'
                  ? `${Math.max(1, Math.round((attachment.size_bytes ?? 0) / 1024))} KB`
                  : 'Link'}
                {(attachment.embedded || embedded.has(attachment.id)) &&
                  ' · in the documentation'}
              </div>
            </div>
            {!readOnly && (
              <Button
                variant="link"
                size="sm"
                className="text-danger"
                aria-label={`Remove ${attachment.name}`}
                onClick={async () => {
                  await mapsApi.deleteAttachment(mapId, attachment.id);
                  await onChanged();
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
        {details.attachments.length === 0 && (
          <li className="text-muted small">Nothing attached yet.</li>
        )}
      </ul>

      {!readOnly && (
        <div className="mt-3">
          <Form.Group className="mb-3">
            <Form.Label className="small mb-1">Add a file</Form.Label>
            <Form.Control
              type="file"
              size="sm"
              aria-label="Add a file"
              onChange={(event) => {
                const input = event.target as HTMLInputElement;
                const file = input.files?.[0];
                if (file) void upload(file);
                input.value = '';
              }}
            />
          </Form.Group>

          {/* Most process documentation already lives somewhere else; copying
              it in would create a second copy to go stale. */}
          <Form.Label className="small mb-1">Or link to something</Form.Label>
          <div className="d-flex gap-2">
            <Form.Control
              size="sm"
              placeholder="What it is"
              aria-label="Link name"
              value={linkName}
              onChange={(event) => setLinkName(event.target.value)}
            />
            <Form.Control
              size="sm"
              placeholder="https://"
              aria-label="Link address"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
            />
            <Button
              size="sm"
              disabled={!linkUrl.trim()}
              onClick={async () => {
                await mapsApi.addLink(mapId, targetKind, targetId, {
                  name: linkName.trim() || linkUrl.trim(),
                  url: linkUrl.trim(),
                });
                setLinkName('');
                setLinkUrl('');
                await onChanged();
              }}
            >
              Add
            </Button>
          </div>

          {failure && <p className="text-danger small mt-2 mb-0">{failure}</p>}
        </div>
      )}
    </div>
  );
}

export default DetailsDialog;
