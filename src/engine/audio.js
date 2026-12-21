/**
 * AmyStyle Gentle Web Audio Synthesizer
 * Synthesizes soft, kid-friendly boutique sound effects with zero external audio assets.
 * AudioContext is lazily initialized and resumed on user gestures for iPad Safari compatibility.
 */

function resolveStorage(override) {
  if (override !== undefined) return override;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readMutedFlag(storage, storageKey) {
  if (!storage || !storageKey) return false;
  try {
    return storage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

function writeMutedFlag(storage, storageKey, muted) {
  if (!storage || !storageKey) return;
  try {
    storage.setItem(storageKey, muted ? 'true' : 'false');
  } catch {
    // Ignore Safari Private Mode / storage quota errors cleanly
  }
}

/**
 * Creates the Web Audio sound effects engine.
 * @param {{ storageKey?: string | null, storage?: Storage | null }} [options]
 */
export function createAudioEngine(options = { storageKey: 'amystyle_muted_v1' }) {
  const {
    storageKey = 'amystyle_muted_v1',
    storage: storageOverride = undefined,
  } = options || {};

  const storage = resolveStorage(storageOverride);
  let muted = readMutedFlag(storage, storageKey);
  let audioCtx = null;
  let noiseBuffer = null;

  function ensureContext() {
    if (muted) return null;

    if (!audioCtx) {
      const AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (typeof AudioCtor !== 'function') return null;
      try {
        audioCtx = new AudioCtor();
      } catch {
        return null;
      }
    }

    if (audioCtx.state === 'suspended') {
      try {
        const res = audioCtx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore resume errors before user gesture
      }
    }

    return audioCtx;
  }

  function getNoiseBuffer(ctx) {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
      return noiseBuffer;
    }
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.1));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return buffer;
  }

  /**
   * Soft warm bubble pop for tabs, color swatches, and UI buttons.
   */
  function playPop() {
    const ctx = ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.065);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.11);
  }

  /**
   * Twinkling ascending fairy-tale arpeggio chime for equipping wardrobe items, randomize, and saving looks.
   */
  function playSparkle() {
    const ctx = ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [1046.5, 1318.5, 1568.0, 2093.0]; // C6, E6, G6, C7

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const shimmer = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(freq * 2, start);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.03, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);

      osc.connect(gain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      shimmer.start(start);
      osc.stop(start + 0.3);
      shimmer.stop(start + 0.3);
    });
  }

  /**
   * Cute playful kitten chime-meow pitch sweep for equipping or tapping pets.
   */
  function playMeow() {
    const ctx = ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(510, now + 0.24);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1750, now);
    filter.Q.setValueAtTime(2.0, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.28);
  }

  /**
   * Crisp gentle camera shutter click for Photo Mode.
   */
  function playShutter() {
    const ctx = ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const clicks = [0, 0.055];

    for (const offset of clicks) {
      const start = now + offset;
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer(ctx);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(offset === 0 ? 2400 : 1800, start);
      filter.Q.setValueAtTime(1.4, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.042);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      src.start(start);
      src.stop(start + 0.05);
    }
  }

  /**
   * Soft descending two-note blip for undo actions.
   */
  function playUndo() {
    const ctx = ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [520, 380];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.085);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(start + 0.095);
    });
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    muted = !muted;
    writeMutedFlag(storage, storageKey, muted);
    return muted;
  }

  return {
    playPop,
    playSparkle,
    playMeow,
    playShutter,
    playUndo,
    isMuted,
    toggleMute,
  };
}
