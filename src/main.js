/**
 * AmyStyle Application Entry Point (INT-01)
 */

import { loadPack } from './engine/catalog.js';
import { createOutfitStore } from './engine/state.js';
import { createStageRenderer } from './engine/renderer.js';
import { createAudioEngine } from './engine/audio.js';
import { mountStageUI } from './ui/stage.js';
import { mountWardrobeUI } from './ui/wardrobe.js';
import { mountLookbookUI } from './ui/lookbook.js';

const DEFAULT_PACK_URL = './assets/packs/starter-disney/catalog.json';
const MIN_SPLASH_MS = 380;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextAnimationFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 16);
    }
  });
}

function withTimeout(promise, ms) {
  return Promise.race([Promise.resolve(promise).catch(() => {}), delay(ms)]);
}

function waitForImages(containerEl, maxMs = 1200) {
  if (!containerEl) return Promise.resolve();
  const viewportH = window.innerHeight || 900;
  const imgs = Array.from(containerEl.querySelectorAll('img')).filter((img) => {
    const rect = img.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < viewportH;
  });
  if (imgs.length === 0) return Promise.resolve();

  const tasks = imgs.map((img) => {
    if (img.complete && img.naturalWidth > 0) {
      return typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        img.removeEventListener('load', done);
        img.removeEventListener('error', done);
        resolve();
      };
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
    });
  });

  return withTimeout(Promise.all(tasks), maxMs);
}

function dismissSplashScreen() {
  const splashEl = document.getElementById('splash-screen');
  if (!splashEl || splashEl.dataset.dismissed === 'true') return;
  splashEl.dataset.dismissed = 'true';
  splashEl.setAttribute('aria-busy', 'false');
  splashEl.classList.add('is-hiding');

  const cleanup = () => {
    if (splashEl.parentNode) {
      splashEl.parentNode.removeChild(splashEl);
    }
  };

  splashEl.addEventListener('transitionend', cleanup, { once: true });
  setTimeout(cleanup, 450);
}

function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  const toastEl = document.getElementById('update-toast');
  const toastBtn = document.getElementById('update-toast-btn');
  let waitingWorker = null;
  let reloading = false;

  function showUpdateToast(worker) {
    waitingWorker = worker;
    if (!toastEl) return;
    toastEl.hidden = false;
  }

  if (toastBtn) {
    toastBtn.addEventListener('click', () => {
      if (waitingWorker) {
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((registration) => {
        if (registration.waiting) {
          showUpdateToast(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const nextWorker = registration.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', () => {
            if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateToast(nextWorker);
            }
          });
        });

        let lastUpdateCheck = Date.now();
        const checkForUpdates = () => {
          const now = Date.now();
          if (now - lastUpdateCheck < 30_000) return;
          lastUpdateCheck = now;
          registration.update().catch(() => {});
        };

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdates();
          }
        });
        window.addEventListener('online', checkForUpdates);
      })
      .catch((err) => {
        console.warn('AmyStyle: service worker registration skipped:', err);
      });
  });
}

function showBootError(err) {
  console.error('AmyStyle failed to start:', err);
  dismissSplashScreen();
  const appEl = document.getElementById('app');
  if (!appEl) return;
  appEl.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText =
    'margin:auto;max-width:420px;padding:24px;border-radius:20px;background:#fff;border:2px solid #f0b8d4;text-align:center;color:#432c44;box-shadow:0 12px 30px rgba(124,68,114,0.14);';
  const heading = document.createElement('h2');
  heading.textContent = '✨ AmyStyle needs a quick reload';
  const msg = document.createElement('p');
  msg.textContent = err?.message || 'Could not load the wardrobe catalog.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Try Again';
  btn.style.cssText =
    'margin-top:12px;padding:12px 24px;border-radius:14px;border:none;background:#e85d9f;color:#fff;font-weight:700;font-size:16px;';
  btn.addEventListener('click', () => window.location.reload());
  box.append(heading, msg, btn);
  appEl.appendChild(box);
}

async function boot() {
  const bootStartMs = performance.now();
  const stagePanelEl = document.getElementById('stage-panel');
  const wardrobePanelEl = document.getElementById('wardrobe-panel');
  const lookbookModalEl = document.getElementById('lookbook-modal');
  const photoModalEl = document.getElementById('photo-modal');

  if (!stagePanelEl || !wardrobePanelEl) {
    throw new Error('Missing #stage-panel or #wardrobe-panel in index.html');
  }

  const pack = await loadPack(DEFAULT_PACK_URL);
  const store = createOutfitStore(pack, { storageKey: 'amystyle_state_v1' });
  const audio = createAudioEngine({ storageKey: 'amystyle_muted_v1' });

  // Create stage canvas container before binding renderer so mountStageUI preserves it
  const stageCanvasEl = document.createElement('div');
  stageCanvasEl.className = 'stage-canvas-wrap';
  stagePanelEl.appendChild(stageCanvasEl);

  const renderer = createStageRenderer(stageCanvasEl, pack);

  const lookbookUI = mountLookbookUI({
    lookbookModalEl,
    photoModalEl,
    pack,
    store,
    renderer,
    audio,
  });

  const stageUI = mountStageUI({
    rootEl: stagePanelEl,
    stageCanvasEl,
    pack,
    store,
    renderer,
    audio,
    onOpenLookbook: () => lookbookUI.openLookbook(),
    onOpenPhoto: () => lookbookUI.openPhotoMode(),
  });

  mountWardrobeUI({
    rootEl: wardrobePanelEl,
    pack,
    store,
    audio,
  });

  registerServiceWorker();

  // Wait for initial character SVGs, first wardrobe thumbnails, and layout frames to settle
  await Promise.all([
    withTimeout(stageUI.initialRenderPromise, 3500),
    waitForImages(wardrobePanelEl, 1200),
    document.fonts?.ready ? withTimeout(document.fonts.ready, 500) : Promise.resolve(),
  ]);

  // Let CSS container queries and aspect-ratio sizing finish laying out before revealing the stage
  await nextAnimationFrame();
  await nextAnimationFrame();

  const elapsedMs = performance.now() - bootStartMs;
  if (elapsedMs < MIN_SPLASH_MS) {
    await delay(MIN_SPLASH_MS - elapsedMs);
  }

  dismissSplashScreen();
}

boot().catch(showBootError);
