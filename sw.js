// Offline cache. Bump VERSION when app files change.
const VERSION = 'solid-v39';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png', 'img/sol.jpg', 'samples/index.json', 'patterns/index.json'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    const idx = await (await fetch('samples/index.json')).json();
    const files = Object.values(idx.metronome).flatMap(m => [m.bim, m.bom]);
    for (const [id, ins] of Object.entries(idx.instruments))
      for (const [hit, n] of Object.entries(ins.variants))
        for (let i = 1; i <= n; i++) files.push(`samples/${id}/${hit}_${i}.wav`);
    const pats = await (await fetch('patterns/index.json')).json();
    pats.forEach(p => files.push('patterns/' + p.file));
    await cache.addAll(files);
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
