import { useRef, useState } from 'react';
import { Button, ButtonGroup, Spinner } from 'react-bootstrap';
import {
  applyLinePrefix,
  applyWrap,
  imageMarkdown,
  renderMarkdown,
} from '../../utils/richText';

interface DocumentationEditorProps {
  value: string;
  readOnly: boolean;
  /** Store an image and return where it can be fetched from. */
  onUploadImage: (file: File) => Promise<{ url: string; name: string }>;
  onChange: (value: string) => void;
}

/**
 * The Documentation tab: write on the left, read on the right.
 *
 * Markdown rather than a contenteditable, for the reason in `utils/richText` —
 * storing one person's arbitrary HTML and replaying it into everyone else's
 * browser is the shape of a stored XSS, and this is a documentation tool where
 * exactly that sharing is the point.
 *
 * An image can be dropped or pasted in. It is uploaded as an attachment and
 * referenced by its URL, so it appears on the Attachments tab as well — which
 * is what the issue asks for, and also means an image is never a copy of bytes
 * living inside a text column.
 */
function DocumentationEditor({
  value,
  readOnly,
  onUploadImage,
  onChange,
}: DocumentationEditorProps) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const edit = (result: { text: string; caret: number }) => {
    onChange(result.text);
    // Put the caret back where the edit left it, after React has re-rendered.
    requestAnimationFrame(() => {
      const area = areaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(result.caret, result.caret);
    });
  };

  const wrap = (before: string, after?: string, placeholder?: string) => {
    const area = areaRef.current;
    if (!area) return;
    edit(
      applyWrap(value, area.selectionStart, area.selectionEnd, before, after, placeholder)
    );
  };

  const prefix = (marker: string) => {
    const area = areaRef.current;
    if (!area) return;
    edit(applyLinePrefix(value, area.selectionStart, marker));
  };

  const insertImage = async (file: File) => {
    setUploading(true);
    setFailure(null);
    try {
      const stored = await onUploadImage(file);
      const area = areaRef.current;
      const at = area ? area.selectionStart : value.length;
      const markdown = imageMarkdown(stored.name, stored.url);
      edit({
        text: `${value.slice(0, at)}${markdown}${value.slice(at)}`,
        caret: at + markdown.length,
      });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'That image could not be stored.');
    } finally {
      setUploading(false);
    }
  };

  const imageFrom = (items: DataTransferItemList | null, files: FileList | null) => {
    if (files?.length && files[0].type.startsWith('image/')) return files[0];
    for (const item of Array.from(items ?? [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
    return null;
  };

  return (
    <div className="documentation-editor">
      {!readOnly && (
        <ButtonGroup size="sm" className="mb-2 flex-wrap">
          <Button variant="outline-secondary" onClick={() => wrap('**', '**', 'bold')}>
            <strong>B</strong>
          </Button>
          <Button variant="outline-secondary" onClick={() => wrap('*', '*', 'italic')}>
            <em>I</em>
          </Button>
          <Button variant="outline-secondary" onClick={() => prefix('## ')}>
            H
          </Button>
          <Button variant="outline-secondary" onClick={() => prefix('- ')}>
            •
          </Button>
          <Button
            variant="outline-secondary"
            onClick={() => wrap('[', '](https://)', 'link text')}
          >
            Link
          </Button>
          <Button
            variant="outline-secondary"
            onClick={() => areaRef.current?.parentElement?.querySelector('input')?.click()}
            disabled={uploading}
          >
            {uploading ? <Spinner size="sm" animation="border" /> : 'Image'}
          </Button>
        </ButtonGroup>
      )}

      <div className="documentation-panes">
        <div className="documentation-write">
          <input
            type="file"
            accept="image/*"
            className="d-none"
            aria-label="Add an image"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void insertImage(file);
              event.target.value = '';
            }}
          />
          <textarea
            ref={areaRef}
            className="form-control documentation-text"
            aria-label="Documentation"
            placeholder="How this actually works, and what to watch for. Drop an image in."
            readOnly={readOnly}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onPaste={(event) => {
              const file = imageFrom(event.clipboardData?.items ?? null, null);
              if (!file || readOnly) return;
              event.preventDefault();
              void insertImage(file);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              const file = imageFrom(
                event.dataTransfer?.items ?? null,
                event.dataTransfer?.files ?? null
              );
              if (!file || readOnly) return;
              event.preventDefault();
              void insertImage(file);
            }}
          />
        </div>

        {/* The rendered side. Only ever tags this app produced — see
            utils/richText for why that matters here in particular. */}
        <div
          className="documentation-preview"
          aria-label="Documentation preview"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(value) }}
        />
      </div>

      {failure && <p className="text-danger small mt-2 mb-0">{failure}</p>}
    </div>
  );
}

export default DocumentationEditor;
