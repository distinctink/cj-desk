/* C.J. desk service worker: shows ONE quiet notification (tag cj-waiting, replaces the last)
   and sets the home-screen badge. No caching of data: the queue always comes live. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) {}
  var n = d.count || 0;
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'C.J.', {
      body: d.body || (n + ' waiting'), tag: 'cj-waiting', renotify: false, silent: true,
      icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './' }
    }),
    (self.navigator && self.navigator.setAppBadge) ? (n ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()) : Promise.resolve()
  ]));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) { if ('focus' in cs[i]) return cs[i].focus(); }
    return self.clients.openWindow(self.registration.scope);
  }));
});
