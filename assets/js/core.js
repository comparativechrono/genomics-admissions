/* =====================================================================
   Shared helpers: building HTML, the browser's storage, dialogs, words and
   times. (From the BMS workbench's core.js, cut down to what this site uses.)
   Plain browser JavaScript: there is no build step.
   ===================================================================== */
(function () {
  'use strict';
  const GMA = (window.GMA = window.GMA || {});
  const CFG = (GMA.config = Object.assign({ script: '', storePrefix: 'gma', saveEvery: 45, courses: [] }, window.GMA_CONFIG || {}));

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /** h('div.class#id', {attributes}, ...children): an element. {html}, {text}, {dataset} and {onclick} do what they say. */
  function h(tag, attrs, ...kids) {
    const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
    const el = document.createElement(m[1] || 'div');
    (m[2] || '').replace(/([.#])([\w-]+)/g, (_, t, v) => {
      if (t === '.') el.classList.add(v);
      else el.id = v;
    });
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
      kids.unshift(attrs);
      attrs = null;
    }
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    const add = (k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) k.forEach(add);
      else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  }

  /** the browser's storage, which may be full, switched off or empty: never an error */
  const store = {
    get(key, fallback) {
      try {
        const v = window.localStorage.getItem(`${CFG.storePrefix}:${key}`);
        return v == null ? fallback : JSON.parse(v);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        window.localStorage.setItem(`${CFG.storePrefix}:${key}`, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
    remove(key) {
      try {
        window.localStorage.removeItem(`${CFG.storePrefix}:${key}`);
      } catch (e) {
        /* nothing to remove */
      }
    }
  };

  /* ---------- words ---------- */
  const WORDISH = /[\p{L}\p{N}]/u;
  /** how many words: runs of characters with a letter or a digit in them (the Google script counts in the same way) */
  const countWords = (text) => (String(text || '').match(/\S+/g) || []).filter((w) => WORDISH.test(w)).length;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  /* ---------- times ---------- */
  const time = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  /** "Monday 18 January 2027" */
  const day = (ms) => `${new Date(ms).toLocaleDateString('en-GB', { weekday: 'long' })} ${new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
  /** "31 min left"; minutes and seconds in the last five minutes */
  function timeLeft(ms) {
    if (ms <= 0) return 'Time’s up';
    if (ms > 5 * 60000) return `${Math.ceil(ms / 60000)} min left`;
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
  }
  /** seconds → "40 seconds", "3 minutes" */
  const length = (s) => (s < 90 ? plural(Math.round(s), 'second') : plural(Math.round(s / 60), 'minute'));

  /* ---------- dialogs ---------- */
  /** a dialog → {el, close}. The browser's own <dialog> keeps the keyboard inside it, and gives the focus back. */
  function dialog(title, body, opts = {}) {
    const close = () => d.open && d.close();
    const x = h('button.dlg-x', { type: 'button', 'aria-label': 'Close', html: GMA.icon('close') });
    x.addEventListener('click', close);
    const d = h('dialog.dlg' + (opts.wide ? '.wide' : ''), { 'aria-labelledby': 'dlg-title' }, h('div.dlg-head', h('h2#dlg-title', title), x), h('div.dlg-body', body));
    d.addEventListener('click', (e) => e.target === d && close());
    d.addEventListener('close', () => {
      d.remove();
      if (opts.onClose) opts.onClose();
    });
    document.body.appendChild(d);
    d.showModal();
    return { el: d, close };
  }
  /** a yes-or-no question → a promise of true or false */
  function ask(title, text, yes, no) {
    return new Promise((resolve) => {
      let answer = false;
      const b = h('button.btn.primary', { type: 'button' }, yes);
      const c = h('button.btn', { type: 'button' }, no);
      const d = dialog(title, h('div', h('p', text), h('div.dlg-acts', c, b)), { onClose: () => resolve(answer) });
      b.addEventListener('click', () => {
        answer = true;
        d.close();
      });
      c.addEventListener('click', () => d.close());
    });
  }

  /* ---------- icons ---------- */
  const PATHS = {
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    tick: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    cross: '<path d="M6 6l12 12M18 6L6 18"/>',
    flag: '<path d="M6 21V4h12l-3 4.5 3 4.5H6"/>',
    flagOn: '<path d="M6 21V4h12l-3 4.5 3 4.5H6" fill="currentColor"/>',
    left: '<path d="M15 5l-7 7 7 7"/>',
    right: '<path d="M9 5l7 7-7 7"/>',
    sliders: '<path d="M4 7h9M19 7h1M4 17h3M13 17h7"/><circle cx="16" cy="7" r="2.6"/><circle cx="10" cy="17" r="2.6"/>'
  };
  GMA.icon = (name) => `<svg class="ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name] || ''}</svg>`;

  /* ---------- the rules, as they are shown on both pages ---------- */
  GMA.rulesView = function () {
    const R = CFG.rules;
    const list = (cls, title, items, icon) => h('div.rules-col.' + cls, h('h3', title), h('ul', items.map((t) => h('li', h('span.rules-ic', { html: GMA.icon(icon) }), h('span', { html: t })))));
    return h('div.rules', list('can', 'You can use', R.can, 'tick'), list('cannot', 'You cannot use', R.cannot, 'cross'));
  };

  Object.assign(GMA, { esc, h, store, countWords, plural, time, day, timeLeft, length, dialog, ask });
})();
