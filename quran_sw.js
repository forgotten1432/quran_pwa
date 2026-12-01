// Service Worker for the Quran PWA.
//
// - App files (index.html, main.dart.js, canvaskit, fonts, manifests, ...):
//   stale-while-revalidate. The cached copy is served immediately (fast start,
//   works offline) and refreshed in the background, so a new release shows up
//   on the next launch.
// - Mushaf page images (pages/*.webp) and icons: cache-first, they never change.
//
// Everything the app needs to start is pre-cached when the service worker is
// installed, and the page also reports every file it loaded before the service
// worker took control (see index.html), so the app opens offline after the
// first visit.

// Bump when files are renamed/replaced so stale caches are dropped.
const VERSION = 'v5';
const APP_CACHE = `quran-app-${VERSION}`;
const PAGES_CACHE = `quran-pages-${VERSION}`;

// CanvasKit comes in two builds; Flutter uses the "chromium" one only in
// Chromium-based browsers (never on iOS, where every browser is WebKit).
const ua = (self.navigator && self.navigator.userAgent) || '';
const isChromium = /Chrome\/|Chromium\/|Edg\//.test(ua) && !/iPhone|iPad|iPod/.test(ua);
const CANVASKIT = isChromium
  ? ['./canvaskit/chromium/canvaskit.js', './canvaskit/chromium/canvaskit.wasm']
  : ['./canvaskit/canvaskit.js', './canvaskit/canvaskit.wasm'];

const APP_SHELL = [
  './',
  './index.html',
  './flutter_bootstrap.js',
  './main.dart.js',
  './manifest.json',
  './favicon.png',
  './icons/Icon-192.png',
  './icons/Icon-512.png',
  './assets/FontManifest.json',
  './assets/AssetManifest.bin.json',
  './assets/fonts/MaterialIcons-Regular.otf',
  './assets/packages/cupertino_icons/assets/CupertinoIcons.ttf',
  './assets/fonts/NotoSansArabic-400.ttf',
  './assets/fonts/NotoSansArabic-700.ttf',
  './assets/fonts/NotoSans-400.ttf',
  './assets/fonts/NotoSans-700.ttf',
  './fonts/roboto/v32/KFOmCnqEu92Fr1Me4GZLCzYlKw.woff2',
  ...CANVASKIT,
];

// Cache each URL on its own, so one missing file doesn't abort the rest.
async function cacheUrls(cacheName, urls) {
  const cache = await caches.open(cacheName);
  await Promise.all(urls.map(async (url) => {
    try {
      if (await cache.match(url)) return;
      const response = await fetch(url, { cache: 'reload' });
      if (response.ok) await cache.put(url, response);
    } catch (err) {
      console.warn('[SW] Could not cache', url, err);
    }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    cacheUrls(APP_CACHE, APP_SHELL).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((name) => name !== APP_CACHE && name !== PAGES_CACHE)
          .map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

function isPageImage(url) {
  return /\/pages\/page-\d+\.(webp|jpg)$/.test(url.pathname) ||
         /\/icons\/[^/]+\.png$/.test(url.pathname);
}

async function cacheFirst(request) {
  const cache = await caches.open(PAGES_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(event) {
  const request = event.request;
  const cache = await caches.open(APP_CACHE);
  const isNavigation = request.mode === 'navigate';

  let cached = await cache.match(request, { ignoreSearch: isNavigation });
  if (!cached && isNavigation) {
    cached = await cache.match('./index.html') || await cache.match('./');
  }

  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(network); // refresh in the background
    return cached;
  }
  const response = await network;
  return response || new Response('Offline', { status: 503, statusText: 'Offline' });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Only handle our own files; let the browser deal with everything else.
  if (url.origin !== self.location.origin) return;

  event.respondWith(isPageImage(url) ? cacheFirst(request) : staleWhileRevalidate(event));
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data === 'skipWaiting') {
    self.skipWaiting();
  } else if (data && data.type === 'cache-urls' && Array.isArray(data.urls)) {
    // Files the page loaded before this service worker controlled it.
    const appUrls = [];
    const pageUrls = [];
    for (const u of data.urls) {
      try {
        const url = new URL(u);
        if (url.origin !== self.location.origin) continue;
        (isPageImage(url) ? pageUrls : appUrls).push(u);
      } catch (_) { /* ignore bad URLs */ }
    }
    event.waitUntil(Promise.all([
      cacheUrls(APP_CACHE, appUrls),
      cacheUrls(PAGES_CACHE, pageUrls),
    ]));
  }
});
