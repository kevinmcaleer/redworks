import { describe, it, expect } from 'vitest';
import {
  applyLinePrefix,
  applyWrap,
  embeddedAttachmentIds,
  imageMarkdown,
  renderMarkdown,
} from './richText';

describe('rendering documentation', () => {
  it('renders a paragraph', () => {
    expect(renderMarkdown('Just a line.')).toBe('<p>Just a line.</p>');
  });

  it('renders headings, bold, italic and code', () => {
    expect(renderMarkdown('## Ordering')).toBe('<h2>Ordering</h2>');
    expect(renderMarkdown('**hard** and *soft*')).toBe(
      '<p><strong>hard</strong> and <em>soft</em></p>'
    );
    expect(renderMarkdown('`SELECT 1`')).toBe('<p><code>SELECT 1</code></p>');
  });

  it('renders a list as one list', () => {
    const html = renderMarkdown('- first\n- second');

    expect(html).toContain('<ul>');
    expect(html.match(/<ul>/g)).toHaveLength(1);
    expect(html).toContain('<li>first</li>');
  });

  it('renders a link that opens away from the app', () => {
    const html = renderMarkdown('[the policy](https://example.com/policy)');

    expect(html).toContain('href="https://example.com/policy"');
    expect(html).toContain('rel="noreferrer noopener"');
  });

  it('renders an embedded image', () => {
    const html = renderMarkdown('![the screen](/api/maps/m1/attachments/a1/content)');

    expect(html).toContain('<img src="/api/maps/m1/attachments/a1/content"');
    expect(html).toContain('alt="the screen"');
  });

  // Documentation is written by one person and read by everyone else in the
  // organisation, which is exactly the shape a stored XSS needs.
  describe('cannot be used to run something in a reader’s browser', () => {
    it('escapes tags rather than emitting them', () => {
      const html = renderMarkdown('<script>alert(1)</script>');

      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    });

    it('escapes an image with a handler attribute', () => {
      const html = renderMarkdown('<img src=x onerror="alert(1)">');

      // Escaped whole: it reads as the text somebody typed, and there is no
      // tag for the handler to hang off.
      expect(html).not.toMatch(/<img/);
      expect(html).toContain('&lt;img');
    });

    it('refuses a javascript: link, leaving the text', () => {
      const html = renderMarkdown('[click](javascript:alert(1))');

      expect(html).not.toContain('href="javascript');
      expect(html).toContain('click');
    });

    it('refuses a javascript: image source', () => {
      const html = renderMarkdown('![x](javascript:alert(1))');

      expect(html).not.toContain('<img');
    });

    it('escapes quotes so an attribute cannot be closed early', () => {
      const html = renderMarkdown('[x](https://example.com/") onload="alert(1))');

      // The handler survives as visible text, which is harmless; what matters
      // is that no tag carries it.
      expect(html).not.toMatch(/<[^>]+\son\w+=/);
      expect(html).toContain('&quot;');
    });
  });
});

describe('the editor’s toolbar', () => {
  it('wraps the selection', () => {
    const result = applyWrap('make this bold', 10, 14, '**');

    expect(result.text).toBe('make this **bold**');
  });

  it('inserts a placeholder when nothing is selected', () => {
    const result = applyWrap('', 0, 0, '**', '**', 'text');

    expect(result.text).toBe('**text**');
  });

  it('marks the line the caret is on', () => {
    const result = applyLinePrefix('first\nsecond', 8, '- ');

    expect(result.text).toBe('first\n- second');
  });

  it('writes the Markdown for an embedded image', () => {
    expect(imageMarkdown('the screen', '/api/x/content')).toBe(
      '![the screen](/api/x/content)'
    );
  });

  it('keeps a bracket in a filename from breaking the syntax', () => {
    expect(imageMarkdown('screen [1]', '/api/x')).toBe('![screen 1](/api/x)');
  });
});

describe('images embedded in an entry', () => {
  it('are found, so the Attachments tab can say which are in use', () => {
    const source =
      'Before\n\n![one](/api/maps/m/attachments/11111111-1111-1111-1111-111111111111/content)\n' +
      '![two](/api/maps/m/attachments/22222222-2222-2222-2222-222222222222/content)';

    expect(embeddedAttachmentIds(source)).toEqual([
      '11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
    ]);
  });

  it('finds none in an entry with no images', () => {
    expect(embeddedAttachmentIds('Just words')).toEqual([]);
  });
});
