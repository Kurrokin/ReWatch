// webOS TV delivers pointer and wheel input as normal browser events. The
// system owns Home, volume, voice, power and long Back. See LG's Magic Remote
// and System UI Visibility guides. appinfo.json enables short Back (461).
const codes = {
  13: 'Enter', 27: 'Back', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
  461: 'Back', 403: 'ColorF0Red', 404: 'ColorF1Green', 405: 'ColorF2Yellow', 406: 'ColorF3Blue',
  415: 'MediaPlay', 19: 'MediaPause', 417: 'MediaFastForward', 412: 'MediaRewind', 413: 'MediaStop',
  10252: 'MediaPlayPause', 427: 'ChannelUp', 428: 'ChannelDown'
};
const controls = 'button, a[href], input:not([type="hidden"]), textarea, select, [tabindex="0"]';
const hidden = '[hidden], [inert], [aria-hidden="true"]';
const current = '[aria-current]:not([aria-current="false"]), [aria-selected="true"], .active, .selected';
const editor = el => el?.matches('textarea, input:not([type="button"],[type="range"],[type="checkbox"],[type="radio"],[type="submit"])') || el?.isContentEditable;
const visible = el => el && !el.closest(hidden) && el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
const usable = el => el?.matches(controls) && !el.matches(':disabled, [aria-disabled="true"], [tabindex="-1"]') && visible(el);
const centerX = r => (r.left + r.right) / 2;
const centerY = r => (r.top + r.bottom) / 2;

function scope() {
  const modals = document.querySelectorAll('[data-modal], dialog[open]');
  for (let i = modals.length - 1; i >= 0; --i) if (visible(modals[i])) return modals[i];
  return document.body;
}

function keyName(event) {
  const code = event.keyCode || event.which;
  if (codes[code]) return codes[code];
  if (code >= 48 && code <= 57) return String.fromCharCode(code);
  if (event.key === 'Escape' || event.key === 'BrowserBack') return 'Back';
  return event.key || '';
}

// Prefer the nearest control along the requested axis. Keep the original
// column through rows of uneven width, including rows with only one item.
function nearest(from, candidates, direction, column) {
  const r = from.getBoundingClientRect();
  const across = direction === 'left' || direction === 'right';
  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  let cost = Infinity, best;
  for (const el of candidates) {
    if (el === from || !usable(el)) continue;
    const t = el.getBoundingClientRect();
    const advance = sign * (across ? centerX(t) - centerX(r) : centerY(t) - centerY(r));
    if (advance < 2) continue;
    let score;
    if (across) {
      // Never jump diagonally to a different row at a shelf boundary.
      if (t.top >= r.bottom || t.bottom <= r.top) continue;
      score = advance + Math.abs(centerY(t) - centerY(r)) * 3;
    } else {
      // Ignore same-row cards of different heights and focus scale effects.
      if (advance < Math.min(t.height, r.height) * .5) continue;
      const distance = Math.max(t.left - column, column - t.right, 0);
      const gap = Math.max(0, sign > 0 ? t.top - r.bottom : r.top - t.bottom);
      score = gap + advance * .15 + distance * .65 + Math.abs(centerX(t) - column) * .08;
    }
    if (score < cost) { cost = score; best = el; }
  }
  return best;
}

export class Remote {
  constructor({ onKey, onBack, onWheel, isSuspended } = {}) {
    this.onKey = onKey;
    this.onBack = onBack;
    this.onWheel = onWheel;
    this.suspended = isSuspended || (() => false);
    this.last = new WeakMap();
    this.controller = new AbortController();
    const listen = (type, fn, options) => document.addEventListener(type, fn, {
      ...options, signal: this.controller.signal
    });
    this.mode('keys');
    listen('keydown', e => this.keydown(e));
    listen('wheel', e => this.wheel(e), { passive: false });
    listen('cursorStateChange', e => this.mode(e.detail?.visibility ? 'pointer' : 'keys'));
    // A temporary keyboard hide can be voice input. Do not blur on that event.
    listen('keyboardStateChange', e => { this.keyboard = Boolean(e.detail?.visibility); });
    listen('focusin', e => {
      if (this.suspended() || !usable(e.target) || editor(e.target)) return;
      const root = scope();
      if (root.contains(e.target)) this.last.set(root, e.target);
    });
    listen('mousemove', e => this.point(e));
    listen('mouseover', e => {
      // Scrolling under a stationary cursor must not override D-pad input.
      if (document.body.dataset.input === 'pointer') this.point(e);
    });
    listen('mousedown', e => {
      if (!this.suspended() && scope().contains(e.target)) this.mode('pointer');
    });
  }

  destroy() { this.controller.abort(); }

  mode(name) {
    if (document.body.dataset.input !== name) document.body.dataset.input = name;
  }

  point(event) {
    if (this.suspended()) return;
    this.mode('pointer');
    const item = event.target.closest(controls);
    // Merely pointing at a text field would launch the TV keyboard. Likewise,
    // don't take focus away from someone typing with the virtual keyboard.
    if (!item || item === document.activeElement || editor(item) || editor(document.activeElement)) return;
    if (scope().contains(item) && usable(item)) {
      this.column = null;
      item.focus({ preventScroll: true });
    }
  }

  focus(target, preserveColumn = false) {
    if (this.suspended()) return;
    const root = scope();
    const el = typeof target === 'string' ? root.querySelector(target) : target;
    if (!el || !root.contains(el) || !usable(el)) return this.refresh();
    if (!preserveColumn) this.column = null;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    // The buttons sit near the bottom of the showcase. Revealing just the
    // focused button leaves the title and artwork behind the fixed header.
    if (el.closest('.heroBar')) el.closest('.page')?.scrollTo({top:0,behavior:'instant'});
    return el;
  }

  refresh() {
    if (this.suspended()) return;
    const root = scope();
    const active = document.activeElement;
    if (root.contains(active) && usable(active)) return active;
    const saved = this.last.get(root);
    const item = saved && root.contains(saved) && usable(saved) ? saved :
      Array.from(root.querySelectorAll('[data-initial]')).find(usable) ||
      Array.from(root.querySelectorAll(controls)).find(usable);
    if (item) return this.focus(item);
  }

  move(direction) {
    const root = scope(), from = document.activeElement;
    if (!root.contains(from) || !usable(from)) return this.refresh();
    const explicit = from.dataset[direction];
    if (explicit) return this.focus(explicit);
    const side = from.closest('[data-sidebar]');
    const across = direction === 'left' || direction === 'right';
    // Focusable text regions, for example the full title synopsis, have no
    // child controls to scroll into view. At their edges navigation resumes.
    if (!across && from.matches('[data-scroll]') && !from.querySelector(controls)) {
      const down = direction === 'down';
      if (down ? from.scrollHeight - from.scrollTop > from.clientHeight + 1 : from.scrollTop > 1) {
        from.scrollBy({ top: (down ? .65 : -.65) * from.clientHeight, behavior: 'instant' });
        return from;
      }
    }
    const row = from.closest('[data-row]');
    const all = Array.from(root.querySelectorAll(controls));
    let target;
    if (side && across) {
      if (direction === 'left') return;
      const saved = this.content;
      const items = all.filter(el => !el.closest('[data-sidebar]'));
      target = saved && root.contains(saved) && usable(saved) ? saved :
        items.find(el => el.hasAttribute('data-initial') && usable(el)) || items.find(usable);
    } else {
      if (!across) this.column ??= centerX(from.getBoundingClientRect());
      const items = all.filter(el => {
        if (el.closest('[data-sidebar]') !== side) return false;
        return across || !row || el.closest('[data-row]') !== row;
      });
      // A toolbar can include a row of tabs and separate account controls.
      // Also prefer offscreen siblings to a fixed header when scrolling up.
      const group = across ? row : from.closest('[data-scroll]');
      if (group) target = nearest(from, items.filter(el => group.contains(el)), direction, this.column);
      target ||= nearest(from, items, direction, this.column);
      if (!target && direction === 'left' && !side) {
        const menu = all.filter(el => el.closest('[data-sidebar]') && usable(el));
        target = menu.find(el => el.matches(current)) || menu[0];
        if (target) this.content = from;
      }
    }
    if (target) return this.focus(target, !across);
  }

  keydown(event) {
    if (event.defaultPrevented || this.suspended() || event.altKey || event.ctrlKey || event.metaKey ||
        event.isComposing || event.keyCode === 229) return;
    const key = keyName(event);
    const active = document.activeElement;
    const arrow = key.startsWith('Arrow');
    if (arrow || key === 'Enter' || key === 'Tab' || key === 'Back') this.mode('keys');
    if (editor(active)) {
      if (key === 'Back' && this.keyboard) {
        event.preventDefault();
        active.blur();
        this.keyboard = false;
        const root = scope();
        const previous = this.last.get(root);
        const section = active.closest('form, [data-modal], [data-scroll]') || root;
        const next = previous && root.contains(previous) && usable(previous) ? previous :
          Array.from(section.querySelectorAll(controls)).find(el => !editor(el) && usable(el));
        if (next) this.focus(next);
        return;
      }
      // Retain native text entry, caret movement, composition and form submit.
      const edge = active.selectionStart === active.selectionEnd && (
        (key === 'ArrowLeft' && active.selectionStart === 0) ||
        (key === 'ArrowRight' && active.selectionEnd === active.value?.length));
      if (this.keyboard || (!edge && key !== 'Back' && key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Tab')) return;
    }
    if (event.repeat && (key === 'Enter' || key === 'Back')) return event.preventDefault();
    if (this.onKey?.(key, event) === true) return event.preventDefault();
    if (key === 'Back' && this.onBack) {
      event.preventDefault();
      this.onBack();
    } else if (arrow) {
      event.preventDefault();
      this.move(key.slice(5).toLowerCase());
    } else if (key === 'Enter') {
      event.preventDefault();
      if (scope().contains(active) && usable(active)) active.click();
      else this.refresh();
    } else if (key === 'Tab' && scope() !== document.body) {
      event.preventDefault();
      const items = Array.from(scope().querySelectorAll(controls)).filter(usable);
      const next = items.indexOf(active) + (event.shiftKey ? -1 : 1);
      if (items.length) this.focus(items[(next + items.length) % items.length]);
    }
  }

  wheel(event) {
    if (event.defaultPrevented || event.ctrlKey || this.suspended() || this.keyboard) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    if (this.onWheel?.(delta, event) === true) return event.preventDefault();
    const keys = document.body.dataset.input === 'keys';
    const anchor = keys ? document.activeElement : event.target;
    const root = scope();
    if (!root.contains(anchor)) return event.preventDefault();
    const row = anchor.closest('[data-row]');
    const sign = Math.sign(delta);
    const atStart = row && sign < 0 && row.scrollLeft <= 1 &&
      (!keys || anchor === row.querySelector(controls));
    if (row && row.scrollWidth > row.clientWidth + 1 && !atStart) {
      event.preventDefault();
      if (keys) this.move(sign > 0 ? 'right' : 'left');
      else {
        const item = row.querySelector(controls);
        const step = (item?.offsetWidth || row.clientWidth / 4) + (parseFloat(getComputedStyle(row).columnGap) || 0);
        row.scrollBy({ left: sign * step, behavior: 'instant' });
      }
    } else if (keys) {
      event.preventDefault();
      this.move(sign > 0 ? 'down' : 'up');
    } else {
      const scroll = anchor.closest('[data-scroll]');
      if (scroll && scroll.scrollHeight > scroll.clientHeight) {
        event.preventDefault();
        scroll.scrollBy({ top: sign * scroll.clientHeight * .28, behavior: 'instant' });
      }
    }
  }
}
