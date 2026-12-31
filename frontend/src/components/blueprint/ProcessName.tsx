import { useEffect, useRef, useState } from 'react';

interface ProcessNameProps {
  name: string;
  readOnly: boolean;
  /** Just created: offer the name to be typed over. */
  isNew: boolean;
  onRename: (name: string) => Promise<void>;
  /** Enter was pressed, so the caret should go on to the first box below. */
  onDone: () => void;
}

/** The process's name, changed where it is read. */
function ProcessName({ name, readOnly, isNew, onRename, onDone }: ProcessNameProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // What is being typed, until it is saved or thrown away.
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    if (isNew) inputRef.current?.select();
  }, [isNew]);

  const save = () => {
    const wanted = draft?.trim();
    if (!wanted || wanted === name) {
      setDraft(null);
      return;
    }
    void onRename(wanted)
      .catch(() => undefined)
      .finally(() => setDraft(null));
  };

  if (readOnly) return <h1 className="process-name">{name}</h1>;

  return (
    <input
      ref={inputRef}
      className="process-name"
      aria-label="Process name"
      maxLength={255}
      // As wide as the name, with somewhere to click when it is short.
      size={Math.max(24, (draft ?? name).length)}
      value={draft ?? name}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onDone();
        if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}

export default ProcessName;
