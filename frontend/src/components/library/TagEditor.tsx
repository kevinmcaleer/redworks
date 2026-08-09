import { useState } from 'react';
import { Badge, Button, Form } from 'react-bootstrap';
import { tagsApi } from '../../services/api';

interface TagEditorProps {
  tags: string[];
  readOnly?: boolean;
  /** Just the add-affordance, for dense rows; the chips render elsewhere. */
  compact?: boolean;
  onChange: (names: string[]) => void;
}

/**
 * The tag chip editor, with type-ahead reuse: typing a tag the organisation
 * already files under offers it back, so "finance" and "Finance" stay one.
 */
function TagEditor({ tags, readOnly = false, compact = false, onChange }: TagEditorProps) {
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const [offered, setOffered] = useState<string[]>([]);

  if (readOnly && compact) return null;

  const commit = (name: string) => {
    const cleaned = name.trim();
    setAdding(false);
    setValue('');
    setOffered([]);
    if (cleaned && !tags.some((tag) => tag.toLowerCase() === cleaned.toLowerCase())) {
      onChange([...tags, cleaned]);
    }
  };

  return (
    <span className="tag-editor d-inline-flex align-items-center gap-1 flex-wrap">
      {!compact &&
        tags.map((tag) => (
          <Badge key={tag} bg="info" text="dark">
            {tag}
            {!readOnly && (
              <button
                type="button"
                className="tag-remove"
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(tags.filter((entry) => entry !== tag))}
              >
                ×
              </button>
            )}
          </Badge>
        ))}
      {!readOnly && !adding && (
        <Button
          variant="link"
          size="sm"
          className="p-0"
          onClick={() => setAdding(true)}
        >
          + tag
        </Button>
      )}
      {!readOnly && adding && (
        <span className="position-relative">
          <Form.Control
            autoFocus
            size="sm"
            style={{ width: '9rem' }}
            aria-label="New tag"
            value={value}
            onChange={(event) => {
              const next = event.target.value;
              setValue(next);
              if (next.trim()) {
                tagsApi
                  .suggest(next.trim())
                  .then(setOffered)
                  .catch(() => setOffered([]));
              } else {
                setOffered([]);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commit(offered[0] && offered[0].toLowerCase() === value.trim().toLowerCase() ? offered[0] : value);
              }
              if (event.key === 'Escape') {
                setAdding(false);
                setValue('');
              }
            }}
            onBlur={() => window.setTimeout(() => setAdding(false), 150)}
          />
          {offered.length > 0 && (
            <ul className="glossary-suggestions" role="listbox">
              {offered.map((tag) => (
                <li
                  key={tag}
                  role="option"
                  aria-selected={false}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    commit(tag);
                  }}
                >
                  {tag}
                </li>
              ))}
            </ul>
          )}
        </span>
      )}
    </span>
  );
}

export default TagEditor;
