import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fillTemplate } from './buildServiceWorker';

const source = fillTemplate(
  readFileSync(new URL('./sw.js', import.meta.url), 'utf8'),
  'v2',
  ['/index.html', '/assets/a.js']
);

type Handler = (event: Record<string, unknown>) => void;

let handlers: Record<string, Handler>;
let stores: Map<string, Map<string, string>>;
const network = vi.fn();
const skipWaiting = vi.fn();
const claim = vi.fn();

class FakeRequest {
  path: string;
  options: unknown;
  constructor(path: string, options: unknown) {
    this.path = path;
    this.options = options;
  }
}

const caches = {
  open: async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      addAll: async (requests: FakeRequest[]) =>
        requests.forEach(({ path }) => store.set(path, `cached ${path}`)),
      match: async (key: string) => store.get(key),
    };
  },
  keys: async () => [...stores.keys()],
  delete: async (name: string) => stores.delete(name),
};

/** Fires an event at the worker and waits for whatever it promised. */
async function fire(type: string, event: Record<string, unknown> = {}) {
  let answer: unknown;
  const keep = (promise: unknown) => (answer = promise);
  handlers[type]({ ...event, waitUntil: keep, respondWith: keep });
  return await answer;
}

const get = (path: string, over: Record<string, unknown> = {}) =>
  fire('fetch', {
    request: { method: 'GET', mode: 'cors', url: new URL(path, 'https://rw.test').href, ...over },
  });

beforeEach(async () => {
  handlers = {};
  stores = new Map([['redworks-shell-v1', new Map()], ['someone-elses', new Map()]]);
  network.mockReset().mockResolvedValue('from network');
  skipWaiting.mockReset();
  claim.mockReset();
  const self = {
    location: { origin: 'https://rw.test' },
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    skipWaiting,
    clients: { claim },
  };
  new Function('self', 'caches', 'fetch', 'Request', source)(self, caches, network, FakeRequest);
  await fire('install');
});

describe('the service worker', () => {
  it('waits to be asked before taking over', async () => {
    expect(skipWaiting).not.toHaveBeenCalled();
    await fire('message', { data: { type: 'skip-waiting' } });
    expect(skipWaiting).toHaveBeenCalled();
  });

  it('drops its own old versions and nothing else', async () => {
    await fire('activate');

    expect([...stores.keys()]).toEqual(['someone-elses', 'redworks-shell-v2']);
    expect(claim).toHaveBeenCalled();
  });

  it('answers with the app for any page address', async () => {
    expect(await get('/maps/1/diagram?x=1', { mode: 'navigate' })).toBe('cached /index.html');
    expect(await get('/assets/a.js')).toBe('cached /assets/a.js');
    expect(network).not.toHaveBeenCalled();
  });

  it('falls back to the network when the browser has emptied the cache', async () => {
    stores.clear();

    expect(await get('/', { mode: 'navigate' })).toBe('from network');
  });

  it.each([
    ['the API', '/api/maps', {}],
    ['a download or sign-in link', '/api/auth/oauth/google', { mode: 'navigate' }],
    ['a write', '/index.html', { method: 'POST' }],
    ['another site', 'https://elsewhere.test/', { mode: 'navigate' }],
    ['a file it does not know', '/robots.txt', {}],
  ])('leaves %s alone', async (_name, path, over) => {
    expect(await get(path, over)).toBeUndefined();
  });
});
