// Makes the hub installable, opens it offline, and shows reminders.
// Files are fetched from the network first, so a new version appears on the next
// open. Supabase requests are never cached here.
var CACHE = 'life-hub-shell-v2';
var SHELL = ['./', 'config.js', 'backend.js', 'parenting.js', 'vendor/supabase-2.119.2.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })); });
// Other apps share this web origin, so only the hub's own old caches are removed.
self.addEventListener('activate', function (e) { e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.filter(function (n) { return n.indexOf('life-hub-') === 0 && n !== CACHE; }).map(function (n) { return caches.delete(n); })); }).then(function () { return self.clients.claim(); })); });
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.href.indexOf(self.registration.scope) !== 0 && !/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  // GitHub lets browsers reuse files for ten minutes; asking again keeps all parts on one version.
  e.respondWith((u.origin === location.origin ? fetch(e.request, { cache: 'no-cache' }) : fetch(e.request)).then(function (r) { if (r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); } return r; })
    .catch(function () { return caches.match(e.request, { ignoreSearch: true }).then(function (h) { return h || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()); }); }));
});
self.addEventListener('push', function (e) {
  var m = {}; try { m = e.data.json(); } catch (x) { /* shown with the defaults */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Life operations hub', { body: m.body || 'Open the hub to see today.', icon: 'icons/icon-192.png', tag: 'hub-daily' }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(function (w) { w = w.filter(function (c) { return c.url.indexOf(self.registration.scope) === 0; }); return w[0] ? w[0].focus() : self.clients.openWindow('./#today'); }));
});
