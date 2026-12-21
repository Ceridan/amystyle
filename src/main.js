/**
 * AmyStyle Application Entry Point (INT-01)
 */

import { APP_VERSION } from './version.js';
import { loadPack } from './engine/catalog.js';
import { createOutfitStore } from './engine/state.js';
import { createStageRenderer } from './engine/renderer.js';
import { createAudioEngine } from './engine/audio.js';
import { mountStageUI } from './ui/stage.js';
import { mountWardrobeUI } from './ui/wardrobe.js';
import { mountLookbookUI } from './ui/lookbook.js';

const DEFAULT_PACK_URL = './assets/packs/starter-disney/catalog.json';
const MIN_SPLASH_VISIBLE_MS = 340;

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

function waitForWindowLoad(maxMs = 1500) {
  if (document.readyState === 'complete') return Promise.resolve();
  return withTimeout(
    new Promise((resolve) => window.addEventListener('load', resolve, { once: true })),
    maxMs
  );
}

/**
 * Pins the splash overlay directly to the current visualViewport rectangle so
 * centered splash content can never appear off-center during iPadOS layout-viewport snaps.
 */
function syncSplashToVisualViewport() {
  const splashEl = document.getElementById('splash-screen');
  if (!splashEl || splashEl.dataset.dismissed === 'true') return;
  const vv = window.visualViewport;
  if (!vv || !vv.width || !vv.height) return;
  splashEl.style.left = `${vv.offsetLeft}px`;
  splashEl.style.top = `${vv.offsetTop}px`;
  splashEl.style.width = `${vv.width}px`;
  splashEl.style.height = `${vv.height}px`;
  splashEl.style.right = 'auto';
  splashEl.style.bottom = 'auto';
}

/**
 * Waits until window.load and iPadOS standalone WebKit's cold-launch viewport
 * scale/orientation snap finish before revealing centered splash artwork or the game.
 */
function waitForStableViewport(quietMs = 260, maxMs = 1600) {
  return waitForWindowLoad(800).then(
    () =>
      new Promise((resolve) => {
        let settled = false;
        let quietTimer = null;
        const vv = window.visualViewport;
        let lastW = window.innerWidth;
        let lastH = window.innerHeight;
        const screenMax = Math.max(window.screen?.width || 0, window.screen?.height || 0);

        function isViewportNormal() {
          if (vv && Number.isFinite(vv.scale) && Math.abs(vv.scale - 1) >= 0.05) {
            return false;
          }
          if (vv && Number.isFinite(vv.width) && Math.abs(vv.width - window.innerWidth) > 24) {
            return false;
          }
          if (screenMax > 0 && (window.innerWidth > screenMax + 24 || window.innerHeight > screenMax + 24)) {
            return false;
          }
          return true;
        }

        function finish() {
          if (settled) return;
          settled = true;
          clearTimeout(quietTimer);
          clearTimeout(maxTimer);
          window.removeEventListener('resize', onViewportChange);
          if (vv) {
            vv.removeEventListener('resize', onViewportChange);
          }
          syncSplashToVisualViewport();
          resolve();
        }

        const maxTimer = setTimeout(finish, maxMs);

        function scheduleQuietCheck() {
          clearTimeout(quietTimer);
          lastW = window.innerWidth;
          lastH = window.innerHeight;
          syncSplashToVisualViewport();
          if (!isViewportNormal()) return;
          quietTimer = setTimeout(() => {
            if (window.innerWidth !== lastW || window.innerHeight !== lastH || !isViewportNormal()) {
              scheduleQuietCheck();
              return;
            }
            finish();
          }, quietMs);
        }

        function onViewportChange() {
          scheduleQuietCheck();
        }

        window.addEventListener('resize', onViewportChange);
        if (vv) {
          vv.addEventListener('resize', onViewportChange);
        }

        nextAnimationFrame()
          .then(() => nextAnimationFrame())
          .then(() => {
            if (!settled) scheduleQuietCheck();
          });
      })
  );
}

function revealSplashContent() {
  const splashEl = document.getElementById('splash-screen');
  if (!splashEl || splashEl.dataset.dismissed === 'true') return 0;
  syncSplashToVisualViewport();
  splashEl.classList.add('is-ready');
  return performance.now();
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
    return { checkNow: async () => 'unsupported' };
  }

  const toastEl = document.getElementById('update-toast');
  const toastBtn = document.getElementById('update-toast-btn');
  let waitingWorker = null;
  let activeRegistration = null;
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

  const startRegistration = () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((registration) => {
        activeRegistration = registration;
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

        // Check immediately on startup so freshly deployed updates appear without waiting
        registration.update().catch(() => {});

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
  };

  if (document.readyState === 'complete') {
    startRegistration();
  } else {
    window.addEventListener('load', startRegistration, { once: true });
  }

  return {
    async checkNow() {
      if (!activeRegistration) {
        const reg = await navigator.serviceWorker.getRegistration('./').catch(() => null);
        if (reg) activeRegistration = reg;
      }
      if (!activeRegistration) return 'unsupported';
      await activeRegistration.update();
      if (activeRegistration.waiting) {
        showUpdateToast(activeRegistration.waiting);
        return 'update-ready';
      }
      if (activeRegistration.installing) {
        return 'downloading';
      }
      return 'up-to-date';
    },
  };
}

function mountAboutModal({ modalEl, audio, swController }) {
  if (!modalEl) {
    return { openAbout() {}, closeAbout() {} };
  }

  const [baseVer, buildMeta] = String(APP_VERSION || '0.1.0').split('+');

  function closeAbout() {
    modalEl.hidden = true;
    modalEl.setAttribute('aria-hidden', 'true');
  }

  function renderAbout() {
    modalEl.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--about';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'About AmyStyle');

    const header = document.createElement('div');
    header.className = 'modal-header';

    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.textContent = '✨ About AmyStyle';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.setAttribute('aria-label', 'Close About');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      audio?.playPop?.();
      closeAbout();
    });

    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'about-body';

    const emblem = document.createElement('div');
    emblem.className = 'about-emblem';
    const icon = document.createElement('img');
    icon.src = './assets/icons/icon-192.png';
    icon.alt = 'AmyStyle icon';
    icon.width = 88;
    icon.height = 88;
    emblem.appendChild(icon);

    const appName = document.createElement('h3');
    appName.className = 'about-app-name';
    appName.textContent = 'AmyStyle — Enchanted Boutique';

    const versionPill = document.createElement('div');
    versionPill.className = 'about-version-pill';
    versionPill.textContent = `Version ${baseVer}`;

    const buildEl = buildMeta ? document.createElement('p') : null;
    if (buildEl) {
      buildEl.className = 'about-build';
      buildEl.textContent = `Build ${buildMeta}`;
    }

    const copyright = document.createElement('p');
    copyright.className = 'about-copyright';
    copyright.textContent = '© Ceridan';

    const statusEl = document.createElement('p');
    statusEl.className = 'about-update-status';
    statusEl.setAttribute('aria-live', 'polite');

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'about-check-btn';
    checkBtn.textContent = 'Check for Updates';
    checkBtn.addEventListener('click', async () => {
      audio?.playPop?.();
      checkBtn.disabled = true;
      statusEl.textContent = 'Checking…';
      try {
        const res = await swController?.checkNow?.();
        if (res === 'update-ready') {
          statusEl.textContent = '✨ New version ready — tap Refresh below!';
        } else if (res === 'downloading') {
          statusEl.textContent = '✨ Downloading new clothes…';
        } else if (res === 'up-to-date') {
          statusEl.textContent = 'You have the latest version! ✨';
        } else {
          statusEl.textContent = 'Updates check available on HTTPS/PWA.';
        }
      } catch {
        statusEl.textContent = 'Offline — connect to Wi-Fi to check.';
      } finally {
        checkBtn.disabled = false;
      }
    });

    body.append(emblem, appName, versionPill);
    if (buildEl) body.appendChild(buildEl);
    body.append(copyright, checkBtn, statusEl);

    card.append(header, body);
    modalEl.appendChild(card);
  }

  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) {
      audio?.playPop?.();
      closeAbout();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalEl.hidden) {
      closeAbout();
    }
  });

  return {
    openAbout() {
      renderAbout();
      modalEl.hidden = false;
      modalEl.setAttribute('aria-hidden', 'false');
    },
    closeAbout,
  };
}

function showBootError(err) {
  console.error('AmyStyle failed to start:', err);
  window.removeEventListener('resize', onSplashViewportResize);
  if (vv) vv.removeEventListener('resize', onSplashViewportResize);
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
  const stagePanelEl = document.getElementById('stage-panel');
  const wardrobePanelEl = document.getElementById('wardrobe-panel');
  const lookbookModalEl = document.getElementById('lookbook-modal');
  const photoModalEl = document.getElementById('photo-modal');
  const aboutModalEl = document.getElementById('about-modal');

  if (!stagePanelEl || !wardrobePanelEl) {
    throw new Error('Missing #stage-panel or #wardrobe-panel in index.html');
  }

  const swController = registerServiceWorker();

  // Keep splash centered against visualViewport if iPadOS resizes while splash is visible
  const vv = window.visualViewport;
  const onSplashViewportResize = () => syncSplashToVisualViewport();
  window.addEventListener('resize', onSplashViewportResize);
  if (vv) vv.addEventListener('resize', onSplashViewportResize);

  // Reveal the centered splash emblem only after iPadOS finishes its cold-launch viewport snap
  let splashShownAt = 0;
  const viewportReadyPromise = waitForStableViewport().then(() => {
    splashShownAt = revealSplashContent();
  });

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

  const aboutUI = mountAboutModal({
    modalEl: aboutModalEl,
    audio,
    swController,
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
    onOpenAbout: () => aboutUI.openAbout(),
  });

  mountWardrobeUI({
    rootEl: wardrobePanelEl,
    pack,
    store,
    audio,
  });

  // Wait for viewport stability, initial character SVGs, and visible wardrobe thumbnails
  await Promise.all([
    viewportReadyPromise,
    withTimeout(stageUI.initialRenderPromise, 3500),
    waitForImages(wardrobePanelEl, 1200),
    document.fonts?.ready ? withTimeout(document.fonts.ready, 500) : Promise.resolve(),
  ]);

  // Let CSS container queries and aspect-ratio sizing finish laying out after viewport settles
  await nextAnimationFrame();
  await nextAnimationFrame();

  if (splashShownAt > 0) {
    const visibleMs = performance.now() - splashShownAt;
    if (visibleMs < MIN_SPLASH_VISIBLE_MS) {
      await delay(MIN_SPLASH_VISIBLE_MS - visibleMs);
    }
  }

  window.removeEventListener('resize', onSplashViewportResize);
  if (vv) vv.removeEventListener('resize', onSplashViewportResize);
  dismissSplashScreen();
}

boot().catch(showBootError);
