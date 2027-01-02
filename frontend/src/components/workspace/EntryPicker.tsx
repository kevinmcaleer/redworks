import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CatalogueEntry, CatalogueKind } from '../../services/api';
import { findEntry, searchEntries } from '../../utils/catalogue';

const WIDTH = 300;
const HEIGHT = 350;
const MARGIN = 8;

const LABELS: Record<CatalogueKind, string> = {
  systems: 'Find or add a system',
  roles: 'Find or add a role',
  documents: 'Find or add a document',
};

interface EntryPickerProps {
  kind: CatalogueKind;
  entries: CatalogueEntry[];
  /** What the step says now. Systems and documents may be several, a role is one. */
  chosen: string[];
  /** The cell being filled in, which the list opens beneath. */
  anchor: HTMLElement;
  /** What was typed to open it. */
  typed?: string;
  organizationName: string;
  onToggle: (name: string) => void;
  /** Enter with nothing highlighted: this answer is finished. */
  onDone: () => void;
  onClose: () => void;
}

interface Option {
  name: string;
  hint: string;
  isNew: boolean;
}

function optionsFor(entries: CatalogueEntry[], typed: string): Option[] {
  const wanted = typed.trim().toLowerCase();
  const options = searchEntries(entries, typed).map((entry) => {
    const alias = wanted
      ? entry.aliases.find((name) => name.toLowerCase().includes(wanted))
      : undefined;
    return { name: entry.name, hint: alias ? `also ${alias}` : '', isNew: false };
  });
  if (wanted && !findEntry(entries, typed)) {
    options.push({ name: typed.trim(), hint: '', isNew: true });
  }
  return options;
}

function placeUnder(anchor: HTMLElement): { left: number; top: number } {
  const box = anchor.getBoundingClientRect();
  const keepIn = (value: number, limit: number) =>
    Math.max(MARGIN, Math.min(value, limit - MARGIN));
  return {
    left: keepIn(box.left, window.innerWidth - WIDTH),
    top: keepIn(box.bottom + 4, window.innerHeight - HEIGHT),
  };
}

/**
 * Pick a role, systems or documents from the organisation's list, or add to it.
 *
 * An ARIA combobox: focus stays in the box and the arrows move through the
 * list. Adding is always the last option and never the first match, so the
 * quick path is the name that already exists.
 */
function EntryPicker({
  kind,
  entries,
  chosen,
  anchor,
  typed = '',
  organizationName,
  onToggle,
  onDone,
  onClose,
}: EntryPickerProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(typed);
  const [active, setActive] = useState(typed ? 0 : -1);
  const [position] = useState(() => placeUnder(anchor));

  const options = optionsFor(entries, query);
  const several = kind !== 'roles';

  useLayoutEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const choose = (option: Option) => {
    onToggle(option.name);
    setQuery('');
    setActive(-1);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const act = {
      ArrowDown: () => setActive(Math.min(options.length - 1, active + 1)),
      ArrowUp: () => setActive(Math.max(0, active - 1)),
      Escape: onClose,
      Tab: onClose,
      Enter: () => (options[active] ? choose(options[active]) : onDone()),
    }[event.key];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  };

  return (
    <>
      <div className="ws-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="ws-popover ws-picker" style={position}>
        <input
          ref={inputRef}
          className="form-control"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          aria-label={LABELS[kind]}
          placeholder={LABELS[kind]}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(event.target.value.trim() ? 0 : -1);
          }}
          onKeyDown={handleKeyDown}
        />
        <div
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label={LABELS[kind]}
          aria-multiselectable={several}
          className="ws-options"
        >
          {options.map((option, index) => (
            <div
              key={`${option.name}-${option.isNew}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={chosen.includes(option.name)}
              className={`ws-option${index === active ? ' is-active' : ''}`}
              onClick={() => choose(option)}
            >
              <span className="flex-grow-1">
                {option.isNew
                  ? `Add “${option.name}” to ${organizationName}`
                  : option.name}{' '}
                <span className="text-muted">{option.hint}</span>
              </span>
              {chosen.includes(option.name) && (
                <span className="ws-tag is-info">Chosen</span>
              )}
            </div>
          ))}
        </div>
        <p className="ws-hint">
          {several
            ? 'Enter to choose, then Enter again when done.'
            : 'Enter to choose.'}
        </p>
      </div>
    </>
  );
}

export default EntryPicker;
