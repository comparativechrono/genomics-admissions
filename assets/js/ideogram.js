/* =====================================================================
   The assessment's time, drawn as a chromosome: a band for each question,
   as wide as the minutes we suggest for it. The short arm is Part A, and
   the long arm is the rest, with the centromere between them.

   GMA.ideogram(plan, {height, letters, fitted}) → an element that draws
   itself to the width it is given.
     plan: {minutes, checkMinutes, parts: [{id, title, minutes, questions: [{id, type, minutes}]}]}
     .at(minutes)     moves the marker that shows the time now (what is used up fades)
     .here(id)        marks the question that is on the screen
     .starts          {question id: the minute it is meant to start at}
   The minutes are those of the plan: with extra time, the caller scales them.
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, ...kids) => {
    const el = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => v != null && el.setAttribute(k, v));
    kids.forEach((k) => el.appendChild(k));
    return el;
  };
  let made = 0;

  /** the bands: [{id, part, from, to (minutes), shade}] */
  function bandsOf(plan) {
    const out = [];
    let t = 0;
    const choice = ['b4', 'b1', 'b3', 'b2', 'b4', 'b1', 'b3', 'b2'];
    const open = ['b3', 'b1', 'b2'];
    let k = 0;
    plan.parts.forEach((p) => {
      const given = p.questions.reduce((n, q) => n + (q.minutes || 0), 0);
      const without = p.questions.filter((q) => !q.minutes).length;
      p.questions.forEach((q, i) => {
        const m = q.minutes || Math.max(0, p.minutes - given) / without;
        out.push({ id: q.id || p.id + (i + 1), part: p.id, from: t, to: t + m, shade: q.type === 'choice' ? choice[i % choice.length] : open[k++ % open.length] });
        t += m;
      });
    });
    if (plan.checkMinutes) out.push({ id: '', part: '', from: t, to: t + plan.checkMinutes, shade: 'b4' });
    return out;
  }

  function ideogram(plan, opts = {}) {
    const bands = bandsOf(plan);
    const total = bands.length ? bands[bands.length - 1].to : plan.minutes;
    const H = opts.height || 60;
    const below = opts.letters ? 17 : 6, above = opts.marker === false ? 2 : 7;
    const clip = 'gma-chromosome-' + ++made;
    const parts = plan.parts.map((p) => `Part ${p.id}, ${p.title}: ${GMA.plural(p.minutes, 'minute')}`).join('. ');
    const root = GMA.h('div.ideogram', { role: 'img', 'aria-label': `How the ${plan.minutes} minutes are laid out. ${parts}.${plan.checkMinutes ? ` Checking: ${GMA.plural(plan.checkMinutes, 'minute')}.` : ''}` });
    let now = null, here = null, width = 0;

    function draw() {
      const W = width, pad = opts.marker === false ? 1 : 5; // (room for the outline, and for half of the marker)
      if (W < 60) return;
      const x = (m) => pad + (m / total) * (W - 2 * pad), L = pad, R = W - pad;
      const r = H / 2, d = H * 0.3, w = Math.max(5, H * 0.42);
      const c = x(plan.parts.length > 1 ? plan.parts[0].minutes : total / 3);
      // the outline: two round ends, and a waist at the centromere
      const path = `M${L + r},0 H${c - w} C${c - w * 0.35},0 ${c - w * 0.35},${d} ${c},${d} C${c + w * 0.35},${d} ${c + w * 0.35},0 ${c + w},0 H${R - r} A${r},${r} 0 0 1 ${R - r},${H} ` +
        `H${c + w} C${c + w * 0.35},${H} ${c + w * 0.35},${H - d} ${c},${H - d} C${c - w * 0.35},${H - d} ${c - w * 0.35},${H} ${c - w},${H} H${L + r} A${r},${r} 0 0 1 ${L + r},0 Z`;
      const s = svg('svg', { width: W, height: H + above + below, viewBox: `0 ${-above} ${W} ${H + above + below}`, 'aria-hidden': 'true', focusable: 'false' });
      s.appendChild(svg('clipPath', { id: clip }, svg('path', { d: path })));
      const g = svg('g', { 'clip-path': `url(#${clip})` });
      bands.forEach((b) => g.appendChild(svg('rect', { class: 'band ' + b.shade, x: x(b.from), y: 0, width: x(b.to) - x(b.from) + 0.5, height: H })));
      if (now != null) g.appendChild(svg('rect', { class: 'used', x: 0, y: 0, width: x(Math.min(now, total)), height: H }));
      s.appendChild(g);
      s.appendChild(svg('path', { class: 'outline', d: path }));
      const cur = here && bands.find((b) => b.id === here);
      if (cur) s.appendChild(svg('rect', { class: 'here', x: x(cur.from) + 1, y: H + 2, width: Math.max(4, x(cur.to) - x(cur.from) - 2), height: 3, rx: 1.5 }));
      if (opts.letters) {
        plan.parts.forEach((p) => {
          const own = bands.filter((b) => b.part === p.id);
          const t = svg('text', { class: 'letter', x: (x(own[0].from) + x(own[own.length - 1].to)) / 2, y: H + 16, 'text-anchor': 'middle' });
          t.textContent = p.id;
          s.appendChild(t);
        });
      }
      if (now != null) {
        const m = x(Math.min(now, total));
        s.appendChild(svg('path', { class: 'now', d: `M${m},${H + 1} V-1 M${m - 4.5},-6 H${m + 4.5} L${m},0 Z` }));
      }
      root.replaceChildren(s);
    }

    new ResizeObserver((entries) => {
      const w = Math.floor(entries[0].contentRect.width);
      if (w !== width) {
        width = w;
        draw();
      }
    }).observe(root);
    root.at = (m) => {
      now = m;
      draw();
    };
    root.here = (id) => {
      here = id;
      draw();
    };
    root.starts = Object.fromEntries(bands.map((b) => [b.id, b.from]));
    return root;
  }

  GMA.ideogram = ideogram;
})();
