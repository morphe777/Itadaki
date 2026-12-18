// Itadaki service worker (R-PUSH-01): shows the morning rating reminder, opens the page it points to.
// No cache: the app is always read from the server (see Cache-Control in the API).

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
