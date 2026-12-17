// Offline support: app shell is precached; question data is cached on first use.
const VERSION = 'matix-c4';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/checker.js', 'js/lfs.js', 'js/model.js', 'js/store.js',
  'js/firebase-config.js', 'js/cloud.js', 'js/sync.js', 'js/ui.js', 'js/staff.js', 'js/viz.js', 'vendor/firebase/firebase.mjs', 'vendor/katex/katex.min.js', 'vendor/katex/katex.min.css', 'icons/icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Question data files are versioned (?v=hash): cache first. Everything else (app code, manifest):
  // network first so a new deploy is used straight away; the cache is only the offline fallback.
  const versioned = url.pathname.includes('/data/modules/') || url.pathname.includes('/vendor/');
  if (versioned) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
      if (r.ok) { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); }
      return r;
    })));
    return;
  }
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
