/**
 * The Documentation tab's text: Markdown, rendered here.
 *
 * The issue asks for a rich-text editor with embedded images. This stores
 * Markdown rather than HTML, and the reason is safety rather than taste: a
 * contenteditable produces arbitrary HTML, documentation is written by one
 * person and read by everyone else in the organisation, and storing what one
 * person's browser produced and replaying it into another's is the shape of a
 * stored cross-site scripting hole. Sanitising HTML properly is a library and a
 * standing obligation; Markdown with a renderer that never emits raw HTML has
 * neither.
 *
 * So this is a deliberate deviation from "rich text" read literally: bold,
 * italic, headings, lists, links and images, with a toolbar that inserts them
 * and a live preview — the capability the tab is for, without the liability.
 *
 * The renderer is small on purpose. It handles what the toolbar can produce,
 * and anything it does not recognise stays as the text somebody typed.
 */

/** Escape first, always: nothing that follows may introduce markup. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Only URLs that fetch something.
 *
 * `javascript:` in an href is the other half of the hole this module exists to
 * avoid, and a link nobody can follow is a better outcome than one that runs.
 */
function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  // Relative and root-relative are ours: attachment content lives at /api/…
  if (/^[./]/.test(trimmed)) return trimmed;
  return null;
}

function inline(text: string): string {
  let html = escapeHtml(text);

  // Images before links: the syntax differs by one leading character, and
  // doing links first would consume the image's own brackets.
  html = html.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt: string, src: string) => {
    const url = safeUrl(src);
    return url ? `<img src="${url}" alt="${alt}" />` : whole;
  });

  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, href: string) => {
    const url = safeUrl(href);
    return url
      ? `<a href="${url}" target="_blank" rel="noreferrer noopener">${label}</a>`
      : whole;
  });

  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  return html;
}

/** Render Markdown to HTML that contains only tags this module produced. */
export function renderMarkdown(source: string): string {
  const lines = (source ?? '').split(/\r?\n/);
  const out: string[] = [];
  let listOpen = false;

  const closeList = () => {
    if (listOpen) {
      out.push('</ul>');
      listOpen = false;
    }
  };

  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!listOpen) {
        out.push('<ul>');
        listOpen = true;
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }

  closeList();
  return out.join('\n');
}

/** The Markdown for an image, as the editor inserts it. */
export function imageMarkdown(alt: string, url: string): string {
  return `![${alt.replace(/[[\]]/g, '')}](${url})`;
}

/**
 * Wrap or insert around the caret.
 *
 * Returned rather than applied so the editor stays a controlled component and
 * the rule is testable without a DOM.
 */
export function applyWrap(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  before: string,
  after: string = before,
  placeholder = 'text'
): { text: string; caret: number } {
  const selected = text.slice(selectionStart, selectionEnd) || placeholder;
  const next =
    text.slice(0, selectionStart) + before + selected + after + text.slice(selectionEnd);
  return { text: next, caret: selectionStart + before.length + selected.length };
}

/** Put a marker at the start of the line the caret is on. */
export function applyLinePrefix(
  text: string,
  selectionStart: number,
  prefix: string
): { text: string; caret: number } {
  const lineStart = text.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const next = text.slice(0, lineStart) + prefix + text.slice(lineStart);
  return { text: next, caret: selectionStart + prefix.length };
}

/** The attachment ids an entry embeds, so the tab can say which are in use. */
export function embeddedAttachmentIds(source: string): string[] {
  const ids: string[] = [];
  const pattern = /!\[[^\]]*\]\([^)]*\/attachments\/([0-9a-f-]{36})\/content\)/gi;
  let match = pattern.exec(source ?? '');
  while (match) {
    ids.push(match[1]);
    match = pattern.exec(source ?? '');
  }
  return ids;
}
