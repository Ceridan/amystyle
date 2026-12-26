/**
 * Lookbook IndexedDB Gallery & Photo Mode Modal (UI-01)
 */

const DB_NAME = 'amystyle_lookbook_v1';
const DB_VERSION = 1;
const STORE_NAME = 'looks';
const FALLBACK_STORAGE_KEY = 'amystyle_lookbook_fallback_v1';

const LOOK_EMOJIS = ['👑', '🐾', '🌸', '✨', '💖', '🎀'];
const STICKER_TRAY_EMOJIS = ['🐾', '💖', '✨', '👑', '🌸', '⭐', '🦋', '🎀'];

const STICKER_SPAWN_SPOTS = [
  { xPct: 22, yPct: 20 },
  { xPct: 78, yPct: 20 },
  { xPct: 18, yPct: 45 },
  { xPct: 82, yPct: 42 },
  { xPct: 24, yPct: 70 },
  { xPct: 76, yPct: 68 },
  { xPct: 50, yPct: 14 },
  { xPct: 50, yPct: 84 },
];

let memoryFallbackLooks = [];

function generateLookId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `look_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

function formatShortDate(timestamp) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

function readFallbackLooks() {
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return [...memoryFallbackLooks];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...memoryFallbackLooks];
  } catch {
    return [...memoryFallbackLooks];
  }
}

function writeFallbackLooks(looks) {
  memoryFallbackLooks = [...looks];
  try {
    localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(looks));
  } catch {
    // Ignore storage quota / private mode failures; memoryFallbackLooks holds session data
  }
}

function openLookbookDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
    } catch (err) {
      reject(err);
    }
  });
}

async function getAllLooks() {
  try {
    const db = await openLookbookDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? req.result : [];
        items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Failed to read looks'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    const items = readFallbackLooks();
    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return items;
  }
}

async function saveLookRecord(record) {
  try {
    const db = await openLookbookDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to save look'));
      };
    });
  } catch {
    const items = readFallbackLooks().filter((item) => item.id !== record.id);
    items.unshift(record);
    writeFallbackLooks(items);
  }
}

async function deleteLookRecord(id) {
  try {
    const db = await openLookbookDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to delete look'));
      };
    });
  } catch {
    const items = readFallbackLooks().filter((item) => item.id !== id);
    writeFallbackLooks(items);
  }
}

async function shareOrDownloadPngBlob(blob, filename = 'amystyle.png') {
  if (!blob) return 'error';

  if (typeof navigator !== 'undefined' && typeof File !== 'undefined' && typeof navigator.share === 'function') {
    const file = new File([blob], filename, { type: 'image/png' });
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: 'AmyStyle Outfit',
        });
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return 'cancelled';
        }
        // Fall through to anchor download if share failed for another reason
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

export function mountLookbookUI({
  lookbookModalEl,
  photoModalEl,
  pack,
  store,
  renderer,
  audio,
}) {
  let selectedEmoji = LOOK_EMOJIS[0];
  let pendingDeleteId = null;
  let activePhotoObjectUrl = null;
  let stickerSpotIndex = 0;

  function revokePhotoPreviewUrl() {
    if (activePhotoObjectUrl) {
      URL.revokeObjectURL(activePhotoObjectUrl);
      activePhotoObjectUrl = null;
    }
  }

  function closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.hidden = true;
    modalEl.setAttribute('aria-hidden', 'true');
  }

  function closeAll() {
    pendingDeleteId = null;
    revokePhotoPreviewUrl();
    closeModal(lookbookModalEl);
    closeModal(photoModalEl);
  }

  function attachBackdropClose(modalEl) {
    if (!modalEl) return;
    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) {
        audio?.playPop?.();
        closeAll();
      }
    });
  }

  attachBackdropClose(lookbookModalEl);
  attachBackdropClose(photoModalEl);

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const isOpen =
          (lookbookModalEl && !lookbookModalEl.hidden) ||
          (photoModalEl && !photoModalEl.hidden);
        if (isOpen) closeAll();
      }
    });
  }

  async function renderThumbnailDataUrl(state) {
    if (!renderer || typeof renderer.exportToPngBlob !== 'function') return '';
    try {
      const blob = await renderer.exportToPngBlob(state, { width: 320, height: 480 });
      if (!blob) return '';
      return await blobToDataUrl(blob);
    } catch {
      return '';
    }
  }

  async function saveCurrentOutfitToLookbook(nameInputValue, emoji = selectedEmoji) {
    const looks = await getAllLooks();
    const trimmed = (nameInputValue || '').trim();
    const name = trimmed || `Royal Look #${looks.length + 1}`;
    const state = store.getState();
    const snapshot = typeof store.getSnapshot === 'function' ? store.getSnapshot() : state;
    const thumbnailDataUrl = await renderThumbnailDataUrl(state);

    const record = {
      id: generateLookId(),
      name,
      emoji: emoji || '👑',
      createdAt: Date.now(),
      snapshot,
      thumbnailDataUrl,
    };
    await saveLookRecord(record);
    return record;
  }

  // =========================================================================
  // Lookbook Modal
  // =========================================================================

  async function renderLookbookModal() {
    if (!lookbookModalEl) return;
    lookbookModalEl.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'My Lookbook');

    // Header
    const header = document.createElement('div');
    header.className = 'modal-header';

    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.textContent = `📖 ${pack?.name ? `${pack.name} ` : ''}Lookbook`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.setAttribute('aria-label', 'Close Lookbook');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      audio?.playPop?.();
      closeAll();
    });

    header.append(title, closeBtn);

    // Body
    const body = document.createElement('div');
    body.className = 'modal-body';

    // Save Current Look Form
    const saveCard = document.createElement('form');
    saveCard.className = 'lookbook-save-card';

    const formRow = document.createElement('div');
    formRow.className = 'lookbook-form-row';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'lookbook-input';
    nameInput.maxLength = 40;
    nameInput.placeholder = 'Name this look (e.g. Royal Ball or Cat Café)';
    nameInput.setAttribute('aria-label', 'Look name');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'boutique-btn boutique-btn--primary';
    saveBtn.textContent = '💖 Save Look';

    formRow.append(nameInput, saveBtn);

    const emojiRow = document.createElement('div');
    emojiRow.className = 'emoji-tag-row';
    emojiRow.setAttribute('aria-label', 'Pick a look tag emoji');

    for (const emoji of LOOK_EMOJIS) {
      const eBtn = document.createElement('button');
      eBtn.type = 'button';
      eBtn.className = `emoji-tag-btn${emoji === selectedEmoji ? ' is-active' : ''}`;
      eBtn.textContent = emoji;
      eBtn.setAttribute('aria-pressed', String(emoji === selectedEmoji));
      eBtn.addEventListener('click', () => {
        selectedEmoji = emoji;
        audio?.playPop?.();
        emojiRow.querySelectorAll('.emoji-tag-btn').forEach((btn) => {
          const active = btn.textContent === selectedEmoji;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      });
      emojiRow.appendChild(eBtn);
    }

    saveCard.append(formRow, emojiRow);

    const galleryWrap = document.createElement('div');

    async function refreshGallery() {
      const looks = await getAllLooks();
      galleryWrap.innerHTML = '';

      if (!looks.length) {
        const empty = document.createElement('div');
        empty.className = 'wardrobe-empty-state';
        const icon = document.createElement('div');
        icon.className = 'wardrobe-empty-icon';
        icon.textContent = '📖✨';
        const heading = document.createElement('p');
        heading.className = 'wardrobe-empty-title';
        heading.textContent = 'Your Lookbook is waiting!';
        const hint = document.createElement('p');
        hint.className = 'wardrobe-empty-hint';
        hint.textContent = 'Style an outfit you love and tap Save Look above to keep it forever.';
        empty.append(icon, heading, hint);
        galleryWrap.appendChild(empty);
        return;
      }

      const grid = document.createElement('div');
      grid.className = 'lookbook-grid';

      for (const look of looks) {
        const lookCard = document.createElement('article');
        lookCard.className = 'look-card';

        const thumb = document.createElement('div');
        thumb.className = 'look-card-thumb';
        if (look.thumbnailDataUrl) {
          const img = document.createElement('img');
          img.src = look.thumbnailDataUrl;
          img.alt = look.name;
          thumb.appendChild(img);
        } else {
          const fallbackEmoji = document.createElement('span');
          fallbackEmoji.style.fontSize = '44px';
          fallbackEmoji.textContent = look.emoji || '👑';
          thumb.appendChild(fallbackEmoji);
        }

        const meta = document.createElement('div');
        meta.className = 'look-card-meta';

        const lookTitle = document.createElement('h3');
        lookTitle.className = 'look-card-title';
        lookTitle.textContent = `${look.emoji || '👑'} ${look.name}`;

        const lookDate = document.createElement('span');
        lookDate.className = 'look-card-date';
        lookDate.textContent = formatShortDate(look.createdAt);

        meta.append(lookTitle, lookDate);

        const actions = document.createElement('div');
        actions.className = 'look-card-actions';

        if (pendingDeleteId === look.id) {
          const confirmDelBtn = document.createElement('button');
          confirmDelBtn.type = 'button';
          confirmDelBtn.className = 'boutique-btn boutique-btn--danger';
          confirmDelBtn.textContent = 'Delete Look?';
          confirmDelBtn.addEventListener('click', async () => {
            await deleteLookRecord(look.id);
            pendingDeleteId = null;
            audio?.playUndo?.();
            await refreshGallery();
          });

          const cancelDelBtn = document.createElement('button');
          cancelDelBtn.type = 'button';
          cancelDelBtn.className = 'boutique-btn';
          cancelDelBtn.textContent = 'Keep';
          cancelDelBtn.addEventListener('click', () => {
            pendingDeleteId = null;
            audio?.playPop?.();
            refreshGallery();
          });

          actions.append(confirmDelBtn, cancelDelBtn);
        } else {
          const wearBtn = document.createElement('button');
          wearBtn.type = 'button';
          wearBtn.className = 'boutique-btn boutique-btn--primary';
          wearBtn.textContent = '👗 Wear';
          wearBtn.addEventListener('click', () => {
            if (look.snapshot) {
              store.loadSnapshot(look.snapshot);
            }
            audio?.playSparkle?.();
            closeAll();
          });

          const photoBtn = document.createElement('button');
          photoBtn.type = 'button';
          photoBtn.className = 'boutique-btn boutique-btn--soft';
          photoBtn.textContent = '📸 Photo';
          photoBtn.addEventListener('click', async () => {
            audio?.playShutter?.();
            let blob = null;
            if (renderer && typeof renderer.exportToPngBlob === 'function' && look.snapshot) {
              try {
                blob = await renderer.exportToPngBlob(look.snapshot, { width: 1024, height: 1536 });
              } catch {
                blob = null;
              }
            }
            if (!blob && look.thumbnailDataUrl) {
              blob = await dataUrlToBlob(look.thumbnailDataUrl);
            }
            const safeSlug = (look.name || 'amystyle').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            await shareOrDownloadPngBlob(blob, `${safeSlug || 'amystyle'}.png`);
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'boutique-btn boutique-btn--danger';
          delBtn.textContent = '🗑️';
          delBtn.setAttribute('aria-label', `Delete ${look.name}`);
          delBtn.addEventListener('click', () => {
            pendingDeleteId = look.id;
            audio?.playPop?.();
            refreshGallery();
          });

          actions.append(wearBtn, photoBtn, delBtn);
        }

        lookCard.append(thumb, meta, actions);
        grid.appendChild(lookCard);
      }

      galleryWrap.appendChild(grid);
    }

    saveCard.addEventListener('submit', async (e) => {
      e.preventDefault();
      saveBtn.disabled = true;
      try {
        await saveCurrentOutfitToLookbook(nameInput.value, selectedEmoji);
        nameInput.value = '';
        audio?.playSparkle?.();
        await refreshGallery();
      } finally {
        saveBtn.disabled = false;
      }
    });

    body.append(saveCard, galleryWrap);
    card.append(header, body);
    lookbookModalEl.appendChild(card);

    await refreshGallery();
  }

  async function openLookbook() {
    closeModal(photoModalEl);
    revokePhotoPreviewUrl();
    pendingDeleteId = null;
    if (!lookbookModalEl) return;
    lookbookModalEl.hidden = false;
    lookbookModalEl.setAttribute('aria-hidden', 'false');
    await renderLookbookModal();
  }

  // =========================================================================
  // Photo Mode Modal
  // =========================================================================

  async function renderPhotoModal() {
    if (!photoModalEl) return;
    photoModalEl.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--photo';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Photo Mode');

    const header = document.createElement('div');
    header.className = 'modal-header';

    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.textContent = '📸 Photo Studio';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.setAttribute('aria-label', 'Close Photo Mode');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      audio?.playPop?.();
      closeAll();
    });

    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'modal-body';

    const previewWrap = document.createElement('div');
    previewWrap.className = 'photo-preview-wrap';

    const previewFrame = document.createElement('div');
    previewFrame.className = 'photo-preview-frame';

    const previewImg = document.createElement('img');
    previewImg.alt = 'Current AmyStyle outfit preview';
    previewFrame.appendChild(previewImg);
    previewWrap.appendChild(previewFrame);

    const statusMsg = document.createElement('div');
    statusMsg.className = 'photo-status-msg';
    statusMsg.setAttribute('aria-live', 'polite');

    async function refreshPreview() {
      if (!renderer || typeof renderer.exportToPngBlob !== 'function') return;
      try {
        const blob = await renderer.exportToPngBlob(store.getState(), { width: 680, height: 1020 });
        if (!blob) return;
        revokePhotoPreviewUrl();
        activePhotoObjectUrl = URL.createObjectURL(blob);
        previewImg.src = activePhotoObjectUrl;
      } catch {
        // Preview fallback if renderer export fails
      }
    }

    // Quick Sticker Tray
    const traySection = document.createElement('div');
    traySection.className = 'sticker-tray-section';

    const trayHeader = document.createElement('div');
    trayHeader.className = 'sticker-tray-label';

    const trayTitle = document.createElement('span');
    trayTitle.textContent = 'Tap to add cute stickers (drag them on stage!):';

    const clearStickersBtn = document.createElement('button');
    clearStickersBtn.type = 'button';
    clearStickersBtn.className = 'boutique-btn';
    clearStickersBtn.style.minHeight = '40px';
    clearStickersBtn.style.padding = '4px 12px';
    clearStickersBtn.style.fontSize = '12.5px';
    clearStickersBtn.textContent = 'Clear Stickers';
    clearStickersBtn.hidden = !(store.getState().stickers?.length);
    clearStickersBtn.addEventListener('click', async () => {
      store.clearStickers();
      audio?.playUndo?.();
      clearStickersBtn.hidden = true;
      await refreshPreview();
    });

    trayHeader.append(trayTitle, clearStickersBtn);

    const tray = document.createElement('div');
    tray.className = 'sticker-tray';

    const stickerChoices = Array.from(
      new Set([...STICKER_TRAY_EMOJIS, ...(Array.isArray(pack?.themeStickers) ? pack.themeStickers : [])])
    );

    for (const emoji of stickerChoices) {
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = 'sticker-tray-btn';
      sBtn.textContent = emoji;
      sBtn.setAttribute('aria-label', `Add ${emoji} sticker`);
      sBtn.addEventListener('click', async () => {
        const spot = STICKER_SPAWN_SPOTS[stickerSpotIndex % STICKER_SPAWN_SPOTS.length];
        stickerSpotIndex += 1;
        store.addSticker(emoji, spot.xPct, spot.yPct);
        audio?.playPop?.();
        clearStickersBtn.hidden = false;
        statusMsg.textContent = `Added ${emoji} sticker!`;
        await refreshPreview();
      });
      tray.appendChild(sBtn);
    }

    traySection.append(trayHeader, tray);
    body.append(previewWrap, traySection, statusMsg);

    // Footer actions
    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const saveLookbookBtn = document.createElement('button');
    saveLookbookBtn.type = 'button';
    saveLookbookBtn.className = 'boutique-btn boutique-btn--soft';
    saveLookbookBtn.textContent = '📖 Save to Lookbook';
    saveLookbookBtn.addEventListener('click', async () => {
      saveLookbookBtn.disabled = true;
      try {
        await saveCurrentOutfitToLookbook('', '📸');
        audio?.playSparkle?.();
        statusMsg.textContent = 'Saved to your Lookbook! 💖';
      } finally {
        saveLookbookBtn.disabled = false;
      }
    });

    const savePhotoBtn = document.createElement('button');
    savePhotoBtn.type = 'button';
    savePhotoBtn.className = 'boutique-btn boutique-btn--primary';
    savePhotoBtn.textContent = '📱 Save Photo to iPad';
    savePhotoBtn.addEventListener('click', async () => {
      savePhotoBtn.disabled = true;
      audio?.playShutter?.();
      try {
        const blob = await renderer?.exportToPngBlob?.(store.getState(), {
          width: 1024,
          height: 1536,
        });
        const result = await shareOrDownloadPngBlob(blob, 'amystyle.png');
        if (result === 'shared') {
          statusMsg.textContent = 'Photo ready to save or share! ✨';
        } else if (result === 'downloaded') {
          statusMsg.textContent = 'Downloaded amystyle.png! ✨';
        }
      } finally {
        savePhotoBtn.disabled = false;
      }
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'boutique-btn';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', () => {
      audio?.playPop?.();
      closeAll();
    });

    footer.append(saveLookbookBtn, savePhotoBtn, doneBtn);
    card.append(header, body, footer);
    photoModalEl.appendChild(card);

    await refreshPreview();
  }

  async function openPhotoMode() {
    closeModal(lookbookModalEl);
    if (!photoModalEl) return;
    photoModalEl.hidden = false;
    photoModalEl.setAttribute('aria-hidden', 'false');
    await renderPhotoModal();
  }

  return {
    openLookbook,
    openPhotoMode,
    closeAll,
  };
}
