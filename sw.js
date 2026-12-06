const CACHE_VERSION = 'amydoll-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/styles/main.css',
  './src/main.js',
  './src/engine/catalog.js',
  './src/engine/state.js',
  './src/engine/renderer.js',
  './src/engine/audio.js',
  './src/ui/stage.js',
  './src/ui/wardrobe.js',
  './src/ui/lookbook.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/packs/starter-disney/catalog.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(CORE_ASSETS))
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('amydoll-') && key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function networkFirstCatalog(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error('Offline and catalog.json not cached');
  }
}

async function cacheFirstWithBackgroundPopulate(request, event) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);

  if (cached) {
    // Refresh cache in the background when online without blocking cached playback
    event.waitUntil(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            return cache.put(request, response.clone());
          }
          return undefined;
        })
        .catch(() => undefined)
    );
    return cached;
  }

  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    if (request.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith('catalog.json')) {
    event.respondWith(networkFirstCatalog(request));
    return;
  }

  event.respondWith(cacheFirstWithBackgroundPopulate(request, event));
});
