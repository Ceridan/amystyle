/**
 * Horizontal Scroll Rail & Subtle Left/Right Arrow Hints
 * Automatically shows compact left/right chevron hints whenever a horizontal bar overflows,
 * and allows tapping an arrow to scroll smoothly in addition to finger swiping.
 */

export function createScrollRail(scrollerEl, { className = '', label = 'menu' } = {}) {
  const railEl = document.createElement('div');
  railEl.className = `scroll-rail ${className}`.trim();

  const leftBtn = document.createElement('button');
  leftBtn.type = 'button';
  leftBtn.className = 'scroll-hint scroll-hint--left';
  leftBtn.setAttribute('aria-label', `Scroll ${label} left`);
  leftBtn.innerHTML = '<span class="scroll-hint-chevron" aria-hidden="true">‹</span>';

  const rightBtn = document.createElement('button');
  rightBtn.type = 'button';
  rightBtn.className = 'scroll-hint scroll-hint--right';
  rightBtn.setAttribute('aria-label', `Scroll ${label} right`);
  rightBtn.innerHTML = '<span class="scroll-hint-chevron" aria-hidden="true">›</span>';

  railEl.append(leftBtn, scrollerEl, rightBtn);

  function update() {
    const maxScroll = Math.max(0, scrollerEl.scrollWidth - scrollerEl.clientWidth);
    const isOverflowing = maxScroll > 2;
    const hasLeft = isOverflowing && scrollerEl.scrollLeft > 2;
    const hasRight = isOverflowing && maxScroll - scrollerEl.scrollLeft > 2;

    railEl.classList.toggle('is-overflowing', isOverflowing);

    leftBtn.classList.toggle('is-visible', hasLeft);
    leftBtn.tabIndex = hasLeft ? 0 : -1;
    leftBtn.setAttribute('aria-hidden', String(!hasLeft));

    rightBtn.classList.toggle('is-visible', hasRight);
    rightBtn.tabIndex = hasRight ? 0 : -1;
    rightBtn.setAttribute('aria-hidden', String(!hasRight));
  }

  function nudge(direction) {
    const maxScroll = Math.max(0, scrollerEl.scrollWidth - scrollerEl.clientWidth);
    if (maxScroll <= 0) return;
    const step = Math.max(120, Math.round(scrollerEl.clientWidth * 0.65));
    const target = Math.max(0, Math.min(maxScroll, scrollerEl.scrollLeft + direction * step));
    scrollerEl.scrollTo({ left: target, behavior: 'smooth' });
  }

  leftBtn.addEventListener('click', () => nudge(-1));
  rightBtn.addEventListener('click', () => nudge(1));

  let rafId = 0;
  function scheduleUpdate() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      update();
    });
  }

  scrollerEl.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('resize', scheduleUpdate);

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(scrollerEl);
    resizeObserver.observe(railEl);
  }

  scheduleUpdate();

  return {
    railEl,
    update: scheduleUpdate,
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      scrollerEl.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (resizeObserver) resizeObserver.disconnect();
    },
  };
}
