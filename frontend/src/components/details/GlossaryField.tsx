import { useCallback, useEffect, useRef, useState } from 'react';
import { Form } from 'react-bootstrap';
import { glossaryApi, type GlossarySuggestion } from '../../services/api';

/**
 * A property field backed by the glossary.
 *
 * As someone types, the terms already in this field's category are offered
 * back — preferred terms first — which is the loop that keeps "Finance Dept"
 * and "finance" from becoming two participants. For a list property the
 * type-ahead works on the entry being typed, after the last comma, because
 * that is the term in progress; the ones before it are already said.
 */
interface GlossaryFieldProps {
  category: string;
  value: string;
  /** Comma-separated entries; suggestions apply to the last one. */
  list?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  id?: string;
  onChange: (raw: string) => void;
}

/** The part being typed, and everything already committed before it. */
function splitSegment(raw: string, list: boolean): { before: string; typing: string } {
  if (!list) return { before: '', typing: raw };
  const cut = raw.lastIndexOf(',');
  if (cut === -1) return { before: '', typing: raw };
  return { before: raw.slice(0, cut + 1), typing: raw.slice(cut + 1) };
}

function GlossaryField({
  category,
  value,
  list = false,
  readOnly = false,
  placeholder,
  id,
  onChange,
}: GlossaryFieldProps) {
  const [offered, setOffered] = useState<GlossarySuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  // Answers can come back out of order; only the latest question counts.
  const requestSequence = useRef(0);

  const fetchSuggestions = useCallback(
    async (typing: string) => {
      const sequence = ++requestSequence.current;
      try {
        const terms = await glossaryApi.suggest(category, typing.trim());
        if (sequence !== requestSequence.current) return;
        // Offering back exactly what is already typed would only say "yes".
        const remaining = terms.filter(
          (term) => term.value.toLowerCase() !== typing.trim().toLowerCase()
        );
        setOffered(remaining);
        setHighlighted(0);
        setOpen(remaining.length > 0);
      } catch {
        // A glossary that cannot answer must never block typing.
        if (sequence === requestSequence.current) setOpen(false);
      }
    },
    [category]
  );

  const handleChange = (raw: string) => {
    onChange(raw);
    const { typing } = splitSegment(raw, list);
    if (typing.trim()) {
      void fetchSuggestions(typing);
    } else {
      setOpen(false);
    }
  };

  const adopt = (term: GlossarySuggestion) => {
    const { before } = splitSegment(value, list);
    const separator = before && !before.endsWith(' ') ? ' ' : '';
    onChange(`${before}${separator}${term.value}`);
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!open || offered.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((current) => (current + 1) % offered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((current) => (current + offered.length - 1) % offered.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      adopt(offered[highlighted]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="glossary-field">
      <Form.Control
        size="sm"
        type="text"
        id={id}
        readOnly={readOnly}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
        // Delayed so a click on a suggestion lands before the list goes.
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && !readOnly && (
        <ul className="glossary-suggestions" role="listbox">
          {offered.map((term, index) => (
            <li
              key={term.value}
              role="option"
              aria-selected={index === highlighted}
              className={index === highlighted ? 'active' : undefined}
              // Mouse down, not click: click fires after blur has closed the list.
              onMouseDown={(event) => {
                event.preventDefault();
                adopt(term);
              }}
              onMouseEnter={() => setHighlighted(index)}
            >
              <span className="glossary-suggestion-value">
                {term.value}
                {term.preferred && (
                  <span className="glossary-preferred" title="Preferred term">
                    ★
                  </span>
                )}
              </span>
              {term.description && (
                <span className="glossary-suggestion-description">
                  {term.description}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * An enumerated property: the glossary category is the whole set of answers.
 *
 * A select rather than a type-ahead, because the point of an enumerated
 * property is that its vocabulary is decided — offering free typing and
 * refusing most of it would be the same rule presented as an argument.
 */
interface EnumeratedFieldProps {
  category: string;
  value: string;
  readOnly?: boolean;
  id?: string;
  onChange: (raw: string) => void;
}

export function EnumeratedField({
  category,
  value,
  readOnly = false,
  id,
  onChange,
}: EnumeratedFieldProps) {
  const [allowed, setAllowed] = useState<GlossarySuggestion[]>([]);

  useEffect(() => {
    let cancelled = false;
    glossaryApi
      .suggest(category, '', 100)
      .then((terms) => {
        if (!cancelled) setAllowed(terms);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [category]);

  // A stored value outside the current set still has to be visible — hiding
  // it would make the dialog lie about what the element says.
  const options = allowed.some((term) => term.value === value)
    ? allowed
    : value
      ? [{ value, description: null, preferred: false }, ...allowed]
      : allowed;

  return (
    <Form.Select
      size="sm"
      id={id}
      disabled={readOnly}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">—</option>
      {options.map((term) => (
        <option key={term.value} value={term.value}>
          {term.value}
          {term.preferred ? ' ★' : ''}
        </option>
      ))}
    </Form.Select>
  );
}

export default GlossaryField;
