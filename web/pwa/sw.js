// Itadaki service worker.
// R-PUSH-01: shows the morning rating reminder, opens the page it points to.
// R-OFF-01: without network, the app opens with what it read last. The server always comes first: what is kept here is
// only given when the server cannot be reached, so an update of Itadaki shows at once.

const SHELL = 'itadaki-shell'; // the page and its files
const DATA = 'itadaki-data'; // what the phone shows: menus, lists, recipes; removed when logging out
const MAX_DATA = 200;
const PATIENCE = 8000; // ms, when something is kept
const KEPT = [
  /^\/api\/(auth\/state|meta|config|ideas|recipes|ratings\/pending|weeks\/current)$/,
  /^\/api\/weeks\/by-date\/[\d-]+$/,
  /^\/api\/weeks\/\d+\/shopping$/,
  /^\/api\/weeks\/\d+\/slots\/\d+\/kitchen$/,
  /^\/api\/recipes\/\d+\/kitchen$/,
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    fetch('/', { cache: 'no-cache' })
      .then(keepPage)
      .catch((e) => console.warn('page not kept', e)),
  );
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** The page, once the files it names are kept too: never one without the others. */
async function keepPage(response) {
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return;
  const cache = await caches.open(SHELL);
  const html = await response.clone().text();
  if ((await (await cache.match('/'))?.text()) === html) return;
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll(files);
  await cache.put('/', response);
  for (const old of await cache.keys()) {
    const { pathname } = new URL(old.url);
    if (pathname !== '/' && !files.includes(pathname)) await cache.delete(old);
  }
}

async function page(event) {
  try {
    const response = await fetch(event.request);
    event.waitUntil(keepPage(response.clone()).catch((e) => console.warn('page not kept', e)));
    return response;
  } catch (e) {
    const kept = await caches.match('/', { cacheName: SHELL });
    if (kept) return kept;
    throw e;
  }
}

/** Their name changes with their content. */
async function file(request) {
  const cache = await caches.open(SHELL);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function data(event) {
  const cache = await caches.open(DATA);
  const kept = await cache.match(event.request);
  const answer = fetch(event.request).then(async (response) => {
    if (response.ok) {
      await cache.delete(event.request); // the last one read is the last one removed
      await cache.put(event.request, response.clone());
      for (const old of (await cache.keys()).slice(0, -MAX_DATA)) await cache.delete(old);
    }
    return response;
  });
  if (!kept) return answer;
  event.waitUntil(answer.catch(() => undefined));
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE));
  const response = await Promise.race([answer, late]).catch(() => undefined);
  if (response) return response;
  const headers = new Headers(kept.headers);
  headers.set('x-kept', '1');
  return new Response(kept.body, { status: 200, headers });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (!/^\/(api|mcp|extension)\b/.test(url.pathname)) event.respondWith(page(event));
  } else if (url.pathname.startsWith('/assets/')) event.respondWith(file(request));
  else if (KEPT.some((k) => k.test(url.pathname)) && !url.searchParams.get('q'))
    event.respondWith(data(event));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
    console.warn('push data is not JSON', e);
  }
  // iOS stops the subscription of a page that receives a push without showing a notification: always show one.
  event.waitUntil(
    self.registration.showNotification(data.title || 'Itadaki', {
      body: data.body || '',
      icon: '/icon-512.png',
      badge: '/icon-512.png',
      data: { url: data.url || '/' },
      tag: 'itadaki-rating',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if ('focus' in w) return w.navigate(url).then((c) => (c ?? w).focus());
      }
      return self.clients.openWindow(url);
    }),
  );
});
