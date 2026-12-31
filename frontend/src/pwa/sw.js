/* Redworks' service worker. The build fills in __VERSION__ and __PRECACHE__
 * and writes it to dist/sw.js; see buildServiceWorker.ts.
 *
 * It keeps the app itself (the page, scripts, styles, fonts and icons), so the
 * installed app opens at once and without a network. It never touches /api, so
 * no blueprint, account or other signed-in data is stored here.
 *
 * A new version waits until the page asks for it, so nobody loses the screen
 * they are working on to a deploy.
 */
/* global __PRECACHE__ */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const PREFIX = 'redworks-shell-';
const SHELL = PREFIX + VERSION;

self.addEventListener('install', (event) => {
  // `reload` goes past the browser's HTTP cache, which may hold the last build.
  const files = PRECACHE.map((path) => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(files)));
});

async function dropOldShells() {
  const names = await caches.keys();
  const old = names.filter((name) => name.startsWith(PREFIX) && name !== SHELL);
  await Promise.all(old.map((name) => caches.delete(name)));
  await self.clients.claim();
}

self.addEventListener('activate', (event) => {
  event.waitUntil(dropOldShells());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'skip-waiting') self.skipWaiting();
});

async function fromShell(key, request) {
  const cache = await caches.open(SHELL);
  return (await cache.match(key)) ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Includes navigations: downloads and OAuth sign-in are links into the API.
  if (url.pathname.startsWith('/api/')) return;

  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(fromShell(url.pathname, request));
  } else if (request.mode === 'navigate') {
    // Every address the router owns is the same page.
    event.respondWith(fromShell('/index.html', request));
  }
});
