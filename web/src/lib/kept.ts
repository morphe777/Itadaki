/** What the service worker keeps for the days without network (R-OFF-01, pwa/sw.js). */
const DATA = 'itadaki-data';

/** The answer to a change is truer than the last reading: without it, a network lost just after a tick would bring the
 * list back to what it was before. */
export async function keep(path: string, answer: unknown) {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(DATA);
    await cache.put(`/api${path}`, Response.json(answer));
  } catch (e) {
    console.warn('not kept on this device', e);
  }
}

export async function forget() {
  if ('caches' in window) await caches.delete(DATA);
}
