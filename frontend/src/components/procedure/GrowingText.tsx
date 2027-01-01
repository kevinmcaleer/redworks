import { OUTLINE_FIELD } from '../../hooks/useUndoKeys';

interface GrowingTextProps {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  focusKey?: string;
  maxLength?: number;
}

/**
 * A box as tall as what is in it.
 *
 * The wrapper draws the same text underneath, which sets the height on screen
 * and is what gets printed: a textarea on paper cuts off at its edge.
 */
function GrowingText({
  label,
  value,
  placeholder,
  onChange,
  onKeyDown,
  onPaste,
  focusKey,
  maxLength = 2000,
}: GrowingTextProps) {
  return (
    <div className="proc-grow" data-value={value || placeholder}>
      <textarea
        {...OUTLINE_FIELD}
        rows={1}
        data-focus={focusKey}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
    </div>
  );
}

export default GrowingText;
