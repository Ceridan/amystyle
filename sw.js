const APP_VERSION = '0.1.8';
const CACHE_VERSION = `amystyle-${APP_VERSION}`;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/styles/main.css',
  './src/version.js',
  './src/main.js',
  './src/engine/catalog.js',
  './src/engine/state.js',
  './src/engine/renderer.js',
  './src/engine/audio.js',
  './src/ui/scroll-hints.js',
  './src/ui/stage.js',
  './src/ui/wardrobe.js',
  './src/ui/lookbook.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/packs/starter-disney/catalog.json',
];

const PACK_MANIFESTS = ['./assets/packs/starter-disney/catalog.json'];

async function cacheFreshUrl(cache, url) {
  const request = new Request(url, { cache: 'no-cache' });
  const response = await fetch(request);
  if (!response || !response.ok) {
    throw new Error(`Precache failed for ${url} (${response ? response.status : 'no response'})`);
  }
  await cache.put(url, response.clone());
  return response;
}

function collectPackAssetUrls(catalogData, manifestUrl) {
  if (!catalogData || !Array.isArray(catalogData.items)) return [];

  const manifestAbs = new URL(manifestUrl, self.location.href);
  const urls = new Set();

  for (const item of catalogData.items) {
    if (!item || typeof item !== 'object') continue;

    if (item.layers && typeof item.layers === 'object') {
      for (const relPath of Object.values(item.layers)) {
        if (typeof relPath === 'string' && relPath.trim()) {
          const resolved = new URL(relPath.trim(), manifestAbs);
          if (resolved.origin === self.location.origin) {
            urls.add(resolved.href);
          }
        }
      }
    }

    if (typeof item.thumbnail === 'string' && item.thumbnail.trim()) {
      const resolved = new URL(item.thumbnail.trim(), manifestAbs);
      if (resolved.origin === self.location.origin) {
        urls.add(resolved.href);
      }
    }
  }

  return Array.from(urls);
}

async function precachePackSprites(cache, manifestUrl) {
  let response = await cache.match(manifestUrl);
  if (!response) {
    response = await cacheFreshUrl(cache, manifestUrl);
  }
  const catalogData = await response.clone().json();
  const spriteUrls = collectPackAssetUrls(catalogData, manifestUrl);

  // Batch fetches to stay gentle on iPad Safari while warming the full pack for Airplane Mode
  const BATCH_SIZE = 8;
  for (let i = 0; i < spriteUrls.length; i += BATCH_SIZE) {
    const batch = spriteUrls.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map((assetUrl) =>
        cacheFreshUrl(cache, assetUrl).catch((err) => {
          console.warn('AmyStyle SW: optional sprite precache skipped:', assetUrl, err);
        })
      )
    );
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.all(CORE_ASSETS.map((url) => cacheFreshUrl(cache, url)));
      for (const manifestUrl of PACK_MANIFESTS) {
        await precachePackSprites(cache, manifestUrl);
      }
    })()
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
            .filter(
              (key) =>
                (key.startsWith('amystyle-') || key.startsWith('amydoll-')) &&
                key !== CACHE_VERSION
            )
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
      const fallback = (await cache.match('./index.html')) || (await cache.match('./'));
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
