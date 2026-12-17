/* =====================================================================
   The first page: the picture of the 45 minutes, the rules (from
   config.js), when the assessment is open, and the check of the
   applicant's computer.
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;
  const { h, icon, config: CFG } = GMA;
  const $ = (id) => document.getElementById(id);

  /* ---------- what the page says ---------- */
  const plan = CFG.plan;
  $('picture').appendChild(GMA.ideogram(plan, { height: 56, marker: false }));
  const columns = plan.parts.map((p) => p.minutes).concat(plan.checkMinutes || []);
  const parts = $('parts');
  parts.style.setProperty('--columns', columns.map((m) => `minmax(0, ${m}fr)`).join(' '));
  plan.parts.forEach((p) => parts.appendChild(h('div.part', h('b', p.title), h('span.part-min', `${p.minutes} minutes`), h('span', p.about))));
  if (plan.checkMinutes) parts.appendChild(h('div.part', h('b', 'Check'), h('span.part-min', `${plan.checkMinutes} min`)));
  $('why').textContent = CFG.rules.why;
  $('rules').appendChild(GMA.rulesView());
  $('consequence').textContent = CFG.rules.consequence;
  $('record-text').textContent = CFG.record.text;
  $('record-use').textContent = CFG.record.use;
  if (CFG.record.notice) {
    $('notice').href = CFG.record.notice;
    $('notice').textContent = CFG.record.noticeText;
  } else $('notice').parentNode.remove();
  document.querySelectorAll('[data-help]').forEach((el) => (el.textContent = CFG.help));

  /* ---------- is it open? ---------- */
  const connected = /^https?:\/\//.test(CFG.script || '');
  const link = connected ? new GMA.Link(CFG.script) : null;
  const say = (ms) => `${GMA.time(ms)} on ${GMA.day(ms)}`;
  function when(r) {
    if (!r || !r.ok || !r.ready) return '';
    if (r.opens && r.now < r.opens) return `The assessment opens at ${say(r.opens)}${r.closes ? `, and closes at ${say(r.closes)}` : ''} (your local time).`;
    if (r.closes && r.now > r.closes) return `The assessment closed at ${say(r.closes)} (your local time).`;
    return r.closes ? `The assessment is open. You can start until ${say(r.closes)} (your local time).` : '';
  }
  if (link) link.ping().then((r) => ($('when').textContent = when(r)));

  /* ---------- the check ---------- */
  const line = (ok, text) => h('li.' + (ok === true ? 'ok' : ok === false ? 'no' : 'maybe'), h('span.checks-ic', { html: icon(ok === true ? 'tick' : ok === false ? 'cross' : 'flag') }), h('span', text));
  function browserWorks() {
    try {
      const a = document.createElement('textarea');
      return 'onbeforeinput' in a && typeof HTMLDialogElement === 'function' && typeof ResizeObserver === 'function' && typeof AbortController === 'function';
    } catch (e) {
      return false;
    }
  }
  $('run').addEventListener('click', async () => {
    const out = $('checks'), btn = $('run'), verdict = $('verdict');
    btn.disabled = true;
    out.replaceChildren();
    verdict.textContent = '';
    const bad = [];
    const add = (ok, good, not) => {
      out.appendChild(line(ok, ok === true ? good : not));
      if (ok !== true) bad.push(ok);
    };
    add(browserWorks(), 'Your browser is up to date enough.', 'Your browser is too old for the assessment. Update it, or use an up-to-date version of Chrome, Edge, Firefox or Safari.');
    const keeps = GMA.store.set('check', 1) && GMA.store.get('check', 0) === 1;
    GMA.store.remove('check');
    add(keeps, 'Your browser can keep a copy of your answers while you work.', 'Your browser is not letting this page keep a copy of your answers. Use an ordinary window, not a private one.');
    const mouse = window.matchMedia('(any-pointer: fine)').matches, wide = Math.min(window.screen.width, window.innerWidth) >= 900;
    add(mouse ? true : null, 'This looks like a laptop or desktop computer.', 'This looks like a phone or tablet. Please use a laptop or desktop computer with a keyboard.');
    add(wide ? true : null, 'Your window is wide enough to show what you read beside what you write.', 'Your window is narrow. Make it as wide as you can, or use a larger screen.');
    if (!link) add(null, '', 'The assessment is not connected yet, so this cannot check that your computer can reach it. Come back and check again when you’ve had your invitation.');
    else {
      const wait = line(null, 'Checking that your computer can reach the assessment…');
      out.appendChild(wait);
      const r = await link.ping();
      wait.remove();
      add(!!(r.ok && r.ready), `Your computer can reach the assessment${r.ms > 6000 ? ', although the connection is slow' : ''}.`, r.ok ? 'Your computer can reach the assessment, but it has not been set up yet. Check again nearer the time.' : `Your computer cannot reach the assessment. Some networks (at work, for example) and some countries block Google services, which it needs. Try another network, and if that does not help, ${CFG.help} straight away.`);
      $('when').textContent = when(r);
    }
    btn.disabled = false;
    btn.textContent = 'Check again';
    verdict.textContent = !bad.length ? 'This computer is ready. Now try the practice version.' : bad.includes(false) ? 'This computer is not ready yet. Put right what’s marked with a cross, then check again.' : 'Nearly there. Have a look at what’s marked with a flag.';
  });

  window.GMA_READY = true;
})();
