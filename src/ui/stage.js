/**
 * Stage UI & Pointer Interaction Controller (UI-01)
 */

import { createScrollRail } from './scroll-hints.js';

const SPARKLE_GLYPHS = ['✨', '⭐', '💖', '🌸', '💫'];

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function createToolbarButton({ id, icon, label, title, className = '', onClick }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `toolbar-btn ${className}`.trim();
  if (id) btn.id = id;
  btn.title = title || label;
  btn.setAttribute('aria-label', title || label);

  const iconEl = document.createElement('span');
  iconEl.className = 'toolbar-btn-icon';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = icon;

  const labelEl = document.createElement('span');
  labelEl.className = 'toolbar-btn-label';
  labelEl.textContent = label;

  btn.append(iconEl, labelEl);
  btn.addEventListener('click', onClick);
  return { btn, iconEl, labelEl };
}

function getOutfitSignature(state) {
  return JSON.stringify({
    equipped: state?.equipped || {},
    multiEquipped: state?.multiEquipped || {},
    colors: state?.colors || {},
  });
}

export function mountStageUI({
  rootEl,
  pack,
  store,
  renderer,
  audio,
  onOpenLookbook,
  onOpenPhoto,
  onOpenAbout,
  stageCanvasEl,
}) {
  if (!rootEl) throw new Error('mountStageUI requires rootEl');

  // Preserve an existing .stage-canvas-wrap created by INT-01 before mounting
  const existingCanvasWrap = stageCanvasEl || rootEl.querySelector('.stage-canvas-wrap');
  const canvasWrap = existingCanvasWrap || document.createElement('div');
  if (!canvasWrap.classList.contains('stage-canvas-wrap')) {
    canvasWrap.classList.add('stage-canvas-wrap');
  }

  // Clear any non-canvas placeholder children while keeping canvasWrap node intact
  while (rootEl.firstChild) {
    rootEl.removeChild(rootEl.firstChild);
  }

  // Build top floating action toolbar
  const toolbarEl = document.createElement('div');
  toolbarEl.className = 'stage-toolbar';
  toolbarEl.setAttribute('role', 'toolbar');
  toolbarEl.setAttribute('aria-label', 'Stage Actions');

  const undoCtrl = createToolbarButton({
    icon: '↩️',
    label: 'Undo',
    title: 'Undo last change',
    onClick: () => {
      if (!store.canUndo()) return;
      store.undo();
      audio?.playUndo?.();
    },
  });

  const redoCtrl = createToolbarButton({
    icon: '↪️',
    label: 'Redo',
    title: 'Redo change',
    onClick: () => {
      if (!store.canRedo()) return;
      store.redo();
      audio?.playUndo?.();
    },
  });

  const availablePoses = Array.isArray(pack?.poses) && pack.poses.length > 1 ? pack.poses : [];
  let poseBarOpen = false;
  let poseBarEl = null;

  const poseCtrl = availablePoses.length > 0
    ? createToolbarButton({
        icon: '💃',
        label: 'Pose',
        title: 'Choose character pose',
        className: 'toolbar-btn--pose',
        onClick: () => {
          poseBarOpen = !poseBarOpen;
          syncPoseBarVisibility();
          audio?.playPop?.();
        },
      })
    : null;

  const surpriseCtrl = createToolbarButton({
    icon: '🎲',
    label: 'Surprise',
    title: 'Surprise Me!',
    className: 'toolbar-btn--magic',
    onClick: () => {
      store.randomize();
      triggerSparkleBurst(50, 44, 12);
      audio?.playSparkle?.();
    },
  });

  const resetCtrl = createToolbarButton({
    icon: '🔄',
    label: 'Reset',
    title: 'Reset outfit',
    onClick: () => {
      store.reset();
      audio?.playUndo?.();
    },
  });

  const lookbookCtrl = createToolbarButton({
    icon: '📖',
    label: 'Lookbook',
    title: 'Open Lookbook',
    onClick: () => {
      audio?.playPop?.();
      onOpenLookbook?.();
    },
  });

  const photoCtrl = createToolbarButton({
    icon: '📸',
    label: 'Photo',
    title: 'Open Photo Mode',
    className: 'toolbar-btn--accent',
    onClick: () => {
      audio?.playPop?.();
      onOpenPhoto?.();
    },
  });

  const soundCtrl = createToolbarButton({
    icon: audio?.isMuted?.() ? '🔇' : '🔊',
    label: audio?.isMuted?.() ? 'Muted' : 'Sound',
    title: 'Toggle sound effects',
    onClick: () => {
      audio?.toggleMute?.();
      syncSoundButton();
      if (!audio?.isMuted?.()) {
        audio?.playPop?.();
      }
    },
  });

  function syncSoundButton() {
    const muted = Boolean(audio?.isMuted?.());
    soundCtrl.iconEl.textContent = muted ? '🔇' : '🔊';
    soundCtrl.labelEl.textContent = muted ? 'Muted' : 'Sound';
    soundCtrl.btn.setAttribute('aria-pressed', String(!muted));
  }
  syncSoundButton();

  const aboutCtrl = createToolbarButton({
    icon: 'ℹ️',
    label: 'About',
    title: 'About AmyStyle',
    onClick: () => {
      audio?.playPop?.();
      onOpenAbout?.();
    },
  });

  toolbarEl.append(
    undoCtrl.btn,
    redoCtrl.btn,
    ...(poseCtrl ? [poseCtrl.btn] : []),
    surpriseCtrl.btn,
    resetCtrl.btn,
    lookbookCtrl.btn,
    photoCtrl.btn,
    soundCtrl.btn,
    aboutCtrl.btn
  );

  const toolbarRail = createScrollRail(toolbarEl, {
    className: 'scroll-rail--toolbar',
    label: 'stage actions',
  });

  // Build stage frame + floating pose bar + sparkle overlay
  const stageFrameEl = document.createElement('div');
  stageFrameEl.className = 'stage-frame';

  if (availablePoses.length > 0) {
    poseBarEl = document.createElement('div');
    poseBarEl.className = 'pose-picker-bar';
    poseBarEl.setAttribute('role', 'group');
    poseBarEl.setAttribute('aria-label', 'Character Poses');
    poseBarEl.hidden = true;

    for (const pose of availablePoses) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pose-pill-btn';
      btn.dataset.poseId = pose.id;
      btn.title = pose.name;
      btn.setAttribute('aria-label', `${pose.name} pose`);

      const iconSpan = document.createElement('span');
      iconSpan.className = 'pose-pill-icon';
      iconSpan.setAttribute('aria-hidden', 'true');
      iconSpan.textContent = pose.icon || '✨';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'pose-pill-label';
      nameSpan.textContent = pose.name;

      btn.append(iconSpan, nameSpan);
      btn.addEventListener('click', () => {
        const changed = store.setPose?.(pose.id);
        if (changed) {
          audio?.playSparkle?.();
        } else {
          audio?.playPop?.();
        }
      });
      poseBarEl.appendChild(btn);
    }
  }

  function syncPoseBarVisibility() {
    if (!poseBarEl || !poseCtrl) return;
    poseBarEl.hidden = !poseBarOpen;
    poseCtrl.btn.classList.toggle('is-open', poseBarOpen);
    poseCtrl.btn.setAttribute('aria-expanded', String(poseBarOpen));
  }

  function syncPoseControls(state) {
    if (!poseBarEl || !poseCtrl) return;
    const activePoseId = state?.pose || availablePoses[0]?.id || 'classic';
    const activePose = availablePoses.find((p) => p.id === activePoseId) || availablePoses[0];
    poseCtrl.iconEl.textContent = activePose && activePose.id !== 'classic' ? activePose.icon : '💃';
    poseCtrl.btn.classList.toggle('has-active-pose', Boolean(activePose && activePose.id !== 'classic'));

    for (const btn of poseBarEl.querySelectorAll('.pose-pill-btn')) {
      const isActive = btn.dataset.poseId === activePoseId;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  const onDocumentPointerDown = (e) => {
    if (!poseBarOpen || !poseBarEl || !poseCtrl) return;
    if (poseBarEl.contains(e.target) || poseCtrl.btn.contains(e.target)) return;
    poseBarOpen = false;
    syncPoseBarVisibility();
  };

  const onDocumentKeyDown = (e) => {
    if (e.key === 'Escape' && poseBarOpen) {
      poseBarOpen = false;
      syncPoseBarVisibility();
    }
  };

  if (poseBarEl) {
    document.addEventListener('pointerdown', onDocumentPointerDown);
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  const sparklesEl = document.createElement('div');
  sparklesEl.className = 'stage-sparkles';
  sparklesEl.setAttribute('aria-hidden', 'true');

  if (poseBarEl) {
    stageFrameEl.append(canvasWrap, poseBarEl, sparklesEl);
  } else {
    stageFrameEl.append(canvasWrap, sparklesEl);
  }
  rootEl.append(toolbarRail.railEl, stageFrameEl);

  function triggerSparkleBurst(centerXPct = 50, centerYPct = 46, count = 8) {
    const wrapRect = canvasWrap.getBoundingClientRect();
    const frameRect = stageFrameEl.getBoundingClientRect();
    const originLeft = wrapRect.width
      ? ((wrapRect.left - frameRect.left) + (wrapRect.width * centerXPct) / 100)
      : (frameRect.width * centerXPct) / 100;
    const originTop = wrapRect.height
      ? ((wrapRect.top - frameRect.top) + (wrapRect.height * centerYPct) / 100)
      : (frameRect.height * centerYPct) / 100;

    for (let i = 0; i < count; i += 1) {
      const particle = document.createElement('span');
      particle.className = 'sparkle-particle';
      particle.textContent = SPARKLE_GLYPHS[i % SPARKLE_GLYPHS.length];
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const dist = 36 + Math.random() * 54;
      const dx = Math.round(Math.cos(angle) * dist);
      const dy = Math.round(Math.sin(angle) * dist - 12);
      const rot = Math.round((Math.random() - 0.5) * 180);

      particle.style.left = `${originLeft}px`;
      particle.style.top = `${originTop}px`;
      particle.style.setProperty('--dx', `${dx}px`);
      particle.style.setProperty('--dy', `${dy}px`);
      particle.style.setProperty('--rot', `${rot}deg`);
      sparklesEl.appendChild(particle);

      particle.addEventListener('animationend', () => {
        particle.remove();
      });
    }
  }

  // Ensure sticker items expose a subtle tap-to-remove button if renderer doesn't emit one
  function decorateStickers() {
    const stickerEls = canvasWrap.querySelectorAll('[data-sticker-uid]');
    stickerEls.forEach((el) => {
      if (el.querySelector('[data-sticker-remove], .sticker-remove')) return;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'sticker-remove';
      removeBtn.setAttribute('data-sticker-remove', 'true');
      removeBtn.setAttribute('aria-label', 'Remove sticker');
      removeBtn.textContent = '×';
      el.appendChild(removeBtn);
    });
  }

  // Drag & Tap State via Pointer Events on .stage-canvas-wrap
  let dragSession = null;
  let lastStickerTap = { uid: null, time: 0 };

  function syncDragVisuals() {
    if (!dragSession) return;
    if (dragSession.type === 'pet') {
      const petEl = canvasWrap.querySelector('[data-draggable="pet"], .pet-layer');
      if (petEl) petEl.classList.add('is-dragging');
    } else if (dragSession.type === 'sticker') {
      const stickerEl = canvasWrap.querySelector(`[data-sticker-uid="${CSS.escape(dragSession.uid)}"]`);
      if (stickerEl) stickerEl.classList.add('is-dragging');
    }
  }

  function clientToStagePct(clientX, clientY) {
    const rect = canvasWrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return { xPct: 50, yPct: 50 };
    return {
      xPct: ((clientX - rect.left) / rect.width) * 100,
      yPct: ((clientY - rect.top) / rect.height) * 100,
    };
  }

  canvasWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;

    const removeBtn = e.target.closest?.('[data-sticker-remove], .sticker-remove');
    if (removeBtn) {
      const stickerEl = removeBtn.closest('[data-sticker-uid]');
      const uid = stickerEl?.getAttribute('data-sticker-uid');
      if (uid) {
        e.preventDefault();
        e.stopPropagation();
        store.removeSticker(uid);
        audio?.playUndo?.();
      }
      return;
    }

    const stickerEl = e.target.closest?.('[data-sticker-uid]');
    if (stickerEl) {
      const uid = stickerEl.getAttribute('data-sticker-uid');
      const state = store.getState();
      const sticker = state.stickers?.find((s) => s.uid === uid);
      const ptr = clientToStagePct(e.clientX, e.clientY);
      const startXPct = sticker ? sticker.xPct : ptr.xPct;
      const startYPct = sticker ? sticker.yPct : ptr.yPct;

      dragSession = {
        type: 'sticker',
        uid,
        targetEl: stickerEl,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startXPct,
        startYPct,
        offsetX: startXPct - ptr.xPct,
        offsetY: startYPct - ptr.yPct,
        lastXPct: startXPct,
        lastYPct: startYPct,
        moved: false,
      };
      e.preventDefault();
      canvasWrap.setPointerCapture?.(e.pointerId);
      stickerEl.classList.add('is-dragging');
      return;
    }

    const petEl = e.target.closest?.('[data-draggable="pet"], .pet-layer');
    if (petEl) {
      const state = store.getState();
      const petPos = state.petPosition || pack?.defaultOutfit?.petPosition || { xPct: 77, yPct: 81 };
      const ptr = clientToStagePct(e.clientX, e.clientY);

      dragSession = {
        type: 'pet',
        targetEl: petEl,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startXPct: petPos.xPct,
        startYPct: petPos.yPct,
        offsetX: petPos.xPct - ptr.xPct,
        offsetY: petPos.yPct - ptr.yPct,
        lastXPct: petPos.xPct,
        lastYPct: petPos.yPct,
        moved: false,
      };
      e.preventDefault();
      canvasWrap.setPointerCapture?.(e.pointerId);
      petEl.classList.add('is-dragging');
    }
  });

  canvasWrap.addEventListener('pointermove', (e) => {
    if (!dragSession || e.pointerId !== dragSession.pointerId) return;

    const dx = e.clientX - dragSession.startClientX;
    const dy = e.clientY - dragSession.startClientY;
    if (!dragSession.moved && Math.hypot(dx, dy) > 5) {
      dragSession.moved = true;
    }
    if (!dragSession.moved) return;

    const ptr = clientToStagePct(e.clientX, e.clientY);
    if (dragSession.type === 'pet') {
      const xPct = clamp(Math.round((ptr.xPct + dragSession.offsetX) * 10) / 10, 12, 88);
      const yPct = clamp(Math.round((ptr.yPct + dragSession.offsetY) * 10) / 10, 40, 92);
      dragSession.lastXPct = xPct;
      dragSession.lastYPct = yPct;
      // Update DOM directly during drag to avoid 60Hz store commits, undo flooding, and wardrobe flicker
      if (dragSession.targetEl) {
        dragSession.targetEl.style.left = `${xPct}%`;
        dragSession.targetEl.style.top = `${yPct}%`;
      }
    } else if (dragSession.type === 'sticker') {
      const xPct = clamp(Math.round((ptr.xPct + dragSession.offsetX) * 10) / 10, 6, 94);
      const yPct = clamp(Math.round((ptr.yPct + dragSession.offsetY) * 10) / 10, 6, 94);
      dragSession.lastXPct = xPct;
      dragSession.lastYPct = yPct;
      if (dragSession.targetEl) {
        dragSession.targetEl.style.left = `${xPct}%`;
        dragSession.targetEl.style.top = `${yPct}%`;
      }
    }
  });

  function finishDrag(e, cancelled = false) {
    if (!dragSession || e.pointerId !== dragSession.pointerId) return;
    const session = dragSession;
    dragSession = null;

    if (canvasWrap.hasPointerCapture?.(e.pointerId)) {
      canvasWrap.releasePointerCapture(e.pointerId);
    }

    canvasWrap.querySelectorAll('.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
    if (cancelled) {
      if (session.targetEl) {
        session.targetEl.style.left = `${session.startXPct}%`;
        session.targetEl.style.top = `${session.startYPct}%`;
      }
      return;
    }

    if (session.type === 'pet') {
      if (session.moved) {
        store.setPetPosition(session.lastXPct, session.lastYPct);
      } else {
        audio?.playMeow?.();
        triggerSparkleBurst(session.lastXPct, Math.max(15, session.lastYPct - 10), 5);
      }
    } else if (session.type === 'sticker') {
      if (session.moved) {
        store.moveSticker(session.uid, session.lastXPct, session.lastYPct);
      } else {
        const now = Date.now();
        if (lastStickerTap.uid === session.uid && now - lastStickerTap.time < 360) {
          lastStickerTap = { uid: null, time: 0 };
          store.removeSticker(session.uid);
          audio?.playUndo?.();
        } else {
          lastStickerTap = { uid: session.uid, time: now };
        }
      }
    }
  }

  canvasWrap.addEventListener('pointerup', (e) => finishDrag(e, false));
  canvasWrap.addEventListener('pointercancel', (e) => finishDrag(e, true));

  // Subscribe to store updates
  let lastOutfitSig = null;

  function renderFromStore(state) {
    const nextSig = getOutfitSignature(state);
    const outfitChanged = lastOutfitSig !== null && nextSig !== lastOutfitSig;
    lastOutfitSig = nextSig;

    const renderPromise = Promise.resolve(renderer?.render?.(state));
    decorateStickers();
    syncDragVisuals();

    undoCtrl.btn.disabled = !store.canUndo();
    redoCtrl.btn.disabled = !store.canRedo();
    syncPoseControls(state);

    if (outfitChanged) {
      triggerSparkleBurst(50, 48, 7);
    }

    return renderPromise;
  }

  const initialRenderPromise = renderFromStore(store.getState());
  const unsubscribe = store.subscribe(renderFromStore);

  return {
    stageCanvasEl: canvasWrap,
    initialRenderPromise,
    triggerSparkleBurst,
    destroy() {
      if (poseBarEl) {
        document.removeEventListener('pointerdown', onDocumentPointerDown);
        document.removeEventListener('keydown', onDocumentKeyDown);
      }
      toolbarRail.destroy();
      if (typeof unsubscribe === 'function') unsubscribe();
    },
  };
}
