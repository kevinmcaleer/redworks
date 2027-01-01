import { useRef } from 'react';
import { Button } from 'react-bootstrap';
import type { Instruction } from '../../utils/procedure';
import Callout from './Callout';
import { clearedBy } from './clearedBy';
import GrowingText from './GrowingText';
import Screenshot from './Screenshot';

export interface InstructionActions {
  write: (stepId: string, id: string, text: string) => void;
  /** Go on to the next instruction, making one if there is none waiting. */
  next: (stepId: string, id: string) => void;
  add: (stepId: string) => void;
  /** A list pasted from somewhere else, one instruction to a line. */
  addLines: (stepId: string, id: string, lines: string[]) => void;
  remove: (stepId: string, id: string) => void;
  move: (stepId: string, id: string, by: -1 | 1) => void;
  /** Undefined takes the warning away. */
  warn: (stepId: string, id: string, warning: string | undefined) => void;
  addPicture: (stepId: string, id: string, file: File) => void;
  removePicture: (stepId: string, id: string) => void;
  doneWhen: (stepId: string, said: string | undefined) => void;
}

interface InstructionEditorProps {
  stepId: string;
  /** Counted within its step, as in "2.1". */
  number: string;
  instruction: Instruction;
  /** Where its screenshot is served from. */
  pictureUrl: (id: string) => string;
  /** A screenshot is on its way up. */
  uploading: boolean;
  actions: InstructionActions;
}

/** One thing to click, type or check, being written. */
function InstructionEditor({
  stepId,
  number,
  instruction: { id, text, picture, warning },
  pictureUrl,
  uploading,
  actions,
}: InstructionEditorProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const act = keyAction(event, () => text === '' && !picture, {
      next: () => actions.next(stepId, id),
      remove: () => actions.remove(stepId, id),
      move: (by) => actions.move(stepId, id, by),
    });
    if (!act) return;
    event.preventDefault();
    act();
  };

  const handlePaste = (event: React.ClipboardEvent) => {
    const image = [...event.clipboardData.files].find(isImage);
    const lines = linesOf(event.clipboardData.getData('text'));
    if (image) actions.addPicture(stepId, id, image);
    else if (lines.length > 1) actions.addLines(stepId, id, lines);
    else return;
    event.preventDefault();
  };

  return (
    <li className={text || picture ? undefined : 'd-print-none'}>
      <div className="proc-instruction">
        <span className="proc-instruction-number">{number}</span>
        <GrowingText
          label={`Instruction ${number}`}
          focusKey={`instruction-${id}`}
          value={text}
          placeholder="What do you click or type?"
          onChange={(value) => actions.write(stepId, id, value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        <span className="proc-tools">
          <Button
            variant="link"
            size="sm"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? 'Adding…' : picture ? 'Replace screenshot' : 'Screenshot'}
          </Button>
          {warning === undefined && (
            <Button variant="link" size="sm" onClick={() => actions.warn(stepId, id, '')}>
              Watch out
            </Button>
          )}
          <Button
            variant="link"
            size="sm"
            aria-label={`Remove instruction ${number}`}
            onClick={() => actions.remove(stepId, id)}
          >
            Remove
          </Button>
        </span>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label={`Screenshot for instruction ${number}`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) actions.addPicture(stepId, id, file);
            // So the same file can be chosen again after it is removed.
            event.target.value = '';
          }}
        />
      </div>
      {picture && (
        <Screenshot
          number={number}
          url={pictureUrl(picture.id)}
          onRemove={() => actions.removePicture(stepId, id)}
        />
      )}
      {warning !== undefined && (
        <Callout kind="warning" blank={!warning}>
          <GrowingText
            label={`Watch out for ${number}`}
            focusKey={`warning-${id}`}
            value={warning}
            placeholder="What goes wrong here?"
            onChange={(value) => actions.warn(stepId, id, value)}
            onKeyDown={clearedBy(() => actions.warn(stepId, id, undefined), warning)}
          />
        </Callout>
      )}
    </li>
  );
}

function keyAction(
  event: React.KeyboardEvent,
  isEmpty: () => boolean,
  actions: { next: () => void; remove: () => void; move: (by: -1 | 1) => void }
): (() => void) | undefined {
  // Enter also picks a word while typing Japanese or Chinese.
  if (event.nativeEvent.isComposing) return undefined;
  if (event.key === 'Enter' && !event.shiftKey) return actions.next;
  if (event.key === 'Backspace' && isEmpty()) return actions.remove;
  if (event.altKey && event.key === 'ArrowUp') return () => actions.move(-1);
  if (event.altKey && event.key === 'ArrowDown') return () => actions.move(1);
  return undefined;
}

function isImage(file: File): boolean {
  return file.type.startsWith('image/');
}

/** Pasted lines without the numbers or bullets they had where they came from. */
function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+(?:\.\d+)*[.)])\s+/, '').trim())
    .filter(Boolean);
}

export default InstructionEditor;
