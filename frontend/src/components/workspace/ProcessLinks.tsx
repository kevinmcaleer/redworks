import { useMemo, useState } from 'react';
import { Button, Form, Modal } from 'react-bootstrap';
import type { Landscape } from '../../services/api';
import { whereIs, type Handover, type Tree } from '../../utils/landscape';
import type { Inherited } from '../../utils/stepContext';
import SidePanel from './SidePanel';

/**
 * Hand-overs between this process and others.
 *
 * A link is said once, in either process, and drawn in both: as a pointed
 * shape before the first step or after the last, and as a row in Capture.
 * The arrows on the maps above come from the same link.
 */

export type Side = 'in' | 'out';

const WORDS: Record<Side, { short: string; long: string }> = {
  in: { short: 'From', long: 'Picks up from' },
  out: { short: 'To', long: 'Hands over to' },
};

interface ListProps {
  side: Side;
  handovers: Handover[];
  selectedId: string | null;
  onSelect: (linkId: string) => void;
  /**
   * For a map below a step: what leads into that step in the process above,
   * or follows it. Drawn grey, because it is said there and not here.
   */
  inherited?: Inherited[];
  /** The process above, by name. */
  parentName?: string;
  onOpenInherited?: (item: Inherited) => void;
  /** Written beside the map as BPMN writes a note, with an open bracket. */
  asNotes?: boolean;
}

/** "in Accounts payable" for a step, "via Accounts payable" for its links. */
const saidIn = (item: Inherited, parentName: string) =>
  `${item.kind === 'step' ? 'in' : 'via'} ${parentName}`;

/** The pointed shapes beside a map: where the work comes from, or goes next. */
export function LinkShapes({
  side,
  handovers,
  selectedId,
  onSelect,
  inherited = [],
  parentName = '',
  onOpenInherited,
  asNotes = false,
}: ListProps) {
  if (!handovers.length && !inherited.length) return null;
  return (
    <div className={`ws-links is-${side}${asNotes ? ' is-notes' : ''}`}>
      {inherited.map((item) => (
        <div key={item.key} className="ws-link">
          <button
            type="button"
            className="ws-link-shape is-inherited"
            aria-label={`${WORDS[side].short} ${item.name}, ${saidIn(item, parentName)}`}
            title={`Open ${item.kind === 'step' ? parentName : item.name}`}
            onClick={() => onOpenInherited?.(item)}
          >
            <span>
              <small>{WORDS[side].short}</small>
              <em>{item.name}</em>
            </span>
          </button>
          <span className="ws-link-what">
            {item.what ? `${item.what}, ` : ''}
            {saidIn(item, parentName)}
          </span>
        </div>
      ))}
      {handovers.map(({ link, otherName }) => (
        <div key={link.id} className="ws-link">
          <button
            type="button"
            className="ws-link-shape"
            aria-label={`${WORDS[side].long} ${otherName}`}
            aria-pressed={link.id === selectedId}
            data-link={link.id}
            onClick={() => onSelect(link.id)}
          >
            <span>
              <small>{WORDS[side].short}</small>
              <em>{otherName}</em>
            </span>
          </button>
          {link.what && <span className="ws-link-what">{link.what}</span>}
        </div>
      ))}
    </div>
  );
}

/** The same links as rows, above the first phase or below the last. */
export function LinkRows({
  side,
  handovers,
  selectedId,
  onSelect,
  inherited = [],
  parentName = '',
  onOpenInherited,
}: ListProps) {
  return (
    <>
      {inherited.map((item) => (
        <button
          key={item.key}
          type="button"
          className="ws-link-row is-inherited"
          onClick={() => onOpenInherited?.(item)}
        >
          <span className="ws-link-mark" aria-hidden="true" />
          <span>
            {side === 'in' ? 'Comes from' : 'Goes on to'} <strong>{item.name}</strong>
          </span>
          <span className="ws-link-row-what">{saidIn(item, parentName)}</span>
        </button>
      ))}
      {handovers.map(({ link, otherName }) => (
        <button
          key={link.id}
          type="button"
          className={`ws-link-row${link.id === selectedId ? ' is-selected' : ''}`}
          onClick={() => onSelect(link.id)}
        >
          <span className="ws-link-mark" aria-hidden="true" />
          <span>
            {WORDS[side].long} <strong>{otherName}</strong>
          </span>
          {link.what && <span className="ws-link-row-what">{link.what}</span>}
        </button>
      ))}
    </>
  );
}

interface PanelProps {
  side: Side;
  handover: Handover;
  /** Where the other process sits: "Acme Co / Finance". */
  where: string;
  readOnly: boolean;
  onOpen: () => void;
  onWhat: (what: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function LinkPanel({
  side,
  handover,
  where,
  readOnly,
  onOpen,
  onWhat,
  onRemove,
  onClose,
}: PanelProps) {
  const { link, otherName } = handover;
  const [what, setWhat] = useState(link.what ?? '');
  const save = () => {
    if (what.trim() !== (link.what ?? '')) onWhat(what.trim());
  };

  return (
    <SidePanel title="Link to another process" onClose={onClose}>
      <p className="ws-link-says">
        This process {side === 'in' ? 'picks up from' : 'hands over to'}
        <strong>{otherName}</strong>
        {where && <span>{where}</span>}
      </p>
      <Button variant="outline-primary" size="sm" className="mb-4" onClick={onOpen}>
        Open {otherName}
      </Button>
      <Form.Group className="ws-field" controlId="link-what">
        <Form.Label>What is handed over?</Form.Label>
        <Form.Control
          value={what}
          maxLength={255}
          readOnly={readOnly}
          placeholder={readOnly ? 'Not said' : 'Approved invoices'}
          onChange={(event) => setWhat(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </Form.Group>
      <p className="ws-link-note">
        {otherName} shows the other end of this link, and the maps above both draw it as
        an arrow. There is nothing else to keep in step.
      </p>
      {!readOnly && (
        <Button variant="outline-danger" size="sm" onClick={onRemove}>
          Remove link
        </Button>
      )}
    </SidePanel>
  );
}

interface PickerProps {
  mapId: string;
  initialSide?: Side;
  landscape: Landscape;
  tree: Tree;
  onAdd: (side: Side, otherId: string) => void;
  onClose: () => void;
}

/** Choose the process at the other end of a new link. */
export function LinkPicker({
  mapId,
  initialSide = 'out',
  landscape,
  tree,
  onAdd,
  onClose,
}: PickerProps) {
  const [side, setSide] = useState<Side>(initialSide);
  const [query, setQuery] = useState('');

  const choices = useMemo(() => {
    const taken = new Set(
      landscape.links.flatMap((link) => {
        if (side === 'out' && link.from_map_id === mapId) return [link.to_map_id];
        if (side === 'in' && link.to_map_id === mapId) return [link.from_map_id];
        return [];
      }),
    );
    const wanted = query.trim().toLowerCase();
    return landscape.processes
      .filter((process) => process.id !== mapId && !taken.has(process.id))
      .map((process) => ({
        id: process.id,
        name: process.name,
        where: whereIs(tree, process.id),
      }))
      .filter((each) => `${each.name} ${each.where}`.toLowerCase().includes(wanted));
  }, [landscape, tree, mapId, side, query]);

  return (
    <Modal show onHide={onClose} centered scrollable>
      <Modal.Header closeButton>
        <Modal.Title as="h2" className="h5">
          Link to another process
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <div className="d-flex gap-4 mb-3" role="radiogroup" aria-label="Direction">
          {(['out', 'in'] as const).map((each) => (
            <Form.Check
              key={each}
              type="radio"
              name="link-side"
              id={`link-side-${each}`}
              label={
                each === 'out'
                  ? 'This process hands over to'
                  : 'This process picks up from'
              }
              checked={side === each}
              onChange={() => setSide(each)}
            />
          ))}
        </div>
        <Form.Control
          autoFocus
          type="search"
          placeholder="Find a process"
          aria-label="Find a process"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="ws-link-choices" role="list">
          {choices.map((choice) => (
            <button
              key={choice.id}
              type="button"
              role="listitem"
              className="ws-link-choice"
              onClick={() => onAdd(side, choice.id)}
            >
              <strong>{choice.name}</strong>
              <span>{choice.where}</span>
            </button>
          ))}
          {!choices.length && (
            <p className="text-muted small m-2">
              No other process matches. Add the process first, then link to it.
            </p>
          )}
        </div>
      </Modal.Body>
    </Modal>
  );
}
