import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUNDLED_TOOLS, TOOLS_URL, loadTools, parseTools } from './powerTools';

const entry = (over = {}) => ({
  id: 'x',
  name: 'X',
  url: 'https://x.kevspowertools.com/',
  description: 'd',
  status: 'live',
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('parseTools', () => {
  it('drops addresses that are not https on one of the known sites', () => {
    for (const url of [
      'http://x.kevspowertools.com/',
      'https://evilkevspowertools.com/',
      'https://example.com/',
      'javascript:alert(1)',
    ]) {
      expect(parseTools({ apps: [entry({ url })] })).toEqual([]);
    }
  });

  it('marks a tool on another site as external', () => {
    const tools = parseTools({
      apps: [entry(), entry({ id: 'n', url: 'https://www.noodleplanner.com/' })],
    });

    expect(tools.map((t) => t.external)).toEqual([false, true]);
  });

  it('keeps the first of two entries with one id, and skips malformed ones', () => {
    const tools = parseTools({ apps: [null, { id: 'y' }, entry(), entry({ name: 'Again' })] });

    expect(tools.map((t) => t.name)).toEqual(['X']);
  });

  it('is empty for anything that is not a list', () => {
    expect(parseTools(null)).toEqual([]);
    expect(parseTools({ apps: 'no' })).toEqual([]);
  });
});

describe('loadTools', () => {
  it('reads the shared list', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ apps: [entry()] }));
    vi.stubGlobal('fetch', fetch);

    expect((await loadTools()).map((t) => t.id)).toEqual(['x']);
    expect(fetch.mock.calls[0][0]).toBe(TOOLS_URL);
  });

  it.each([
    ['an error page', () => Promise.resolve(new Response('', { status: 525 }))],
    ['nonsense', () => Promise.resolve(Response.json({ apps: [] }))],
    ['no connection', () => Promise.reject(new TypeError('offline'))],
  ])('falls back to the bundled list on %s', async (_name, respond) => {
    vi.stubGlobal('fetch', vi.fn(respond));

    expect(await loadTools()).toBe(BUNDLED_TOOLS);
  });

  it('bundles Redworks and Tables', () => {
    expect(BUNDLED_TOOLS.map((t) => t.id)).toEqual(expect.arrayContaining(['redworks', 'tables']));
  });
});
