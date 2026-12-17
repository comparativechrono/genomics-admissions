/* =====================================================================
   The assessment, from signing in to the receipt.

     sign in (application number, name, password)  → the rules, and Start
     → the questions, one at a time, with the clock → the last page (the
     password again)  → the receipt.

   The Google script has the last word on everything that matters: the
   password, the questions, the clock and the answers. The page keeps its
   own copy of the answers as well, so that a lost connection or a closed
   window loses nothing. With ?practice in the address, the same page runs
   the practice version, with nothing sent anywhere.

   What the page keeps in the browser ('gma:session', or 'gma:practice'):
     {code, token, name, number, course, started, deadline, minutes, paper,
      answers: {A1: {choice, at, flag}, B1: {items, at}, C1: {text, at}}, log, on (the question on the screen)}
   and, once it is submitted, only {receipt, submitted, name}.
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;
  const { h, store, dialog, plural, icon, config: CFG } = GMA;
  const PRACTICE = new URLSearchParams(location.search).has('practice');
  const KEY = PRACTICE ? 'practice' : 'session';
  const SIZES = [['regular', 'Regular'], ['large', 'Large'], ['xlarge', 'Extra large']];
  const COLOURS = [['default', 'Dark on white'], ['inverted', 'White on black'], ['yellow', 'Yellow on black'], ['cream', 'Black on cream'], ['blue', 'Black on light blue']];
  const firstName = (s) => String(s || '').trim();

  class App {
    constructor(root) {
      this.root = root;
      this.link = PRACTICE ? new GMA.PracticeLink() : new GMA.Link(CFG.script);
      this.offset = 0; // (the script's clock, less this computer's)
      this.skew = 0; // (the tests move the clock on with this)
      this.prefs = Object.assign({ size: 'regular', colours: 'default', hideTime: false, spelling: false }, store.get('prefs', {}));
      this.tab = Math.random().toString(36).slice(2);
      this.s = null;
      this._wire();
    }
    now() {
      return Date.now() + this.offset + this.skew;
    }
    /** the script's time, from a reply that took from sent until now to come */
    _sync(r, sent) {
      if (r && r.now) this.offset = r.now - (sent + Date.now()) / 2;
    }
    async _ask(body, how) {
      const sent = Date.now();
      const r = how ? await this.link.insist(body, how.tries, how.tell) : await this.link.ask(body);
      if (!how) this._sync(r, sent);
      else if (r.now) this.offset = r.now - Date.now();
      return r;
    }

    /* ================================================================
       pages before and after the assessment
       ================================================================ */
    /** a plain page: a heading, and what goes under it */
    _page(title, ...body) {
      this._stop();
      document.body.classList.remove('playing');
      const head = h('h1', { tabindex: '-1' }, title);
      this.root.replaceChildren(h('main.sheet', PRACTICE ? h('p.practice-tag', 'Practice version. Nothing is sent anywhere.') : null, head, body));
      document.title = `${title} – Genomic Medicine admissions assessment`;
      window.scrollTo(0, 0);
      head.focus({ preventScroll: true });
    }
    async begin() {
      const s = store.get(KEY, null);
      if (s && s.receipt) return this.receipt(s);
      if (s && s.paper && s.token) return this.comeBack(s);
      if (!PRACTICE && !/^https?:\/\//.test(CFG.script || '')) {
        return this._page('The assessment is not connected yet', h('p', 'You cannot sign in until it is. The practice version works already.'), h('p.acts', h('a.btn.primary', { href: 'assessment.html?practice' }, 'Try the practice version'), h('a.btn', { href: 'index.html' }, 'Back to the first page')));
      }
      this.signIn();
    }

    signIn(message) {
      const field = (label, input, hint) => h('label.field', h('span.field-l', label), hint ? h('span.field-h', hint) : null, input);
      const number = h('input', { type: 'text', name: 'number', autocomplete: 'off', spellcheck: 'false', maxlength: 40, required: true });
      const name = h('input', { type: 'text', name: 'name', autocomplete: 'name', spellcheck: 'false', maxlength: 80, required: true });
      const password = h('input', { type: 'password', name: 'assessment-password', autocomplete: 'off', required: true });
      const course = h('select', { name: 'course', required: true }, h('option', { value: '' }, 'Choose…'), CFG.courses.map((c) => h('option', c)));
      const error = h('p.error', { role: 'alert' }, message || '');
      const go = h('button.btn.primary', { type: 'submit' }, 'Sign in');
      const form = h('form.form', { novalidate: true },
        field('Application number', number, PRACTICE ? 'For practice, type any number.' : 'It’s in your invitation email.'),
        field('Full name', name, 'As it is on your application.'),
        CFG.courses.length && !PRACTICE ? field('Course', course) : null,
        field('Password', password, PRACTICE ? 'For practice, it’s the word “practice”.' : 'It’s in your invitation email too.'),
        error, h('p.acts', go));
      const about = h('p.quiet', h('a', { href: 'index.html' }, 'Read about the assessment first'));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const missing = [[number, 'your application number'], [name, 'your full name'], [course.isConnected ? course : null, 'your course'], [password, 'the password']].filter(([el]) => el && !el.value.trim());
        if (missing.length) {
          error.textContent = `Fill in ${missing.map((m) => m[1]).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
          return missing[0][0].focus();
        }
        error.textContent = '';
        go.disabled = true;
        go.textContent = 'Signing in…';
        const cred = { number: number.value, name: name.value.trim(), course: course.value, password: password.value };
        const r = await this._ask(Object.assign({ do: 'check' }, cred), { tries: 3 });
        go.disabled = false;
        go.textContent = 'Sign in';
        if (r.ok) return this.brief(cred, r);
        error.textContent = this._why(r);
        if (r.error === 'password') password.select();
      });
      this._page('Sign in', h('p.lede', PRACTICE ? 'This is how you’ll sign in on the day.' : 'Use the details in your invitation email. Signing in does not start the clock.'), form, about);
      (number.value ? name : number).focus({ preventScroll: true });
    }
    /** why something didn't work, and what to do about it */
    _why(r) {
      if (r.error === 'early' && r.opens) return `The assessment opens at ${GMA.time(r.opens)} on ${GMA.day(r.opens)} (your local time).`;
      if (r.error === 'closed' && r.closes) return `The assessment closed at ${GMA.time(r.closes)} on ${GMA.day(r.closes)} (your local time). If you think that’s a mistake, ${CFG.help}.`;
      if (r.error === 'network') return `The assessment cannot be reached. Check your connection and try again. Some networks and some countries block Google services, which it needs. If it still does not work, ${CFG.help}.`;
      if (r.error === 'busy' || r.error === 'server') return 'The assessment is very busy just now. Wait a few seconds, then try again.';
      return r.message || `That did not work. Try again, and if it goes on, ${CFG.help}.`;
    }

    /** the rules, and Start */
    brief(cred, r) {
      const started = r.going;
      const ticks = CFG.declarations.start.map((t) => {
        const box = h('input', { type: 'checkbox' });
        return { box, el: h('label.tick', box, h('span', t.replace('{name}', firstName(cred.name)))) };
      });
      const error = h('p.error', { role: 'alert' });
      const label = started ? (r.left > 0 ? 'Carry on' : 'Go to the last page') : `Start the ${r.minutes} minutes`;
      const go = h('button.btn.primary.big', { type: 'button' }, label);
      go.addEventListener('click', async () => {
        const not = ticks.find((t) => !t.box.checked);
        if (not) {
          error.textContent = 'Tick each of the statements before you start.';
          return not.box.focus();
        }
        error.textContent = '';
        go.disabled = true;
        go.textContent = 'Opening the assessment…';
        const a = await this._ask(Object.assign({ do: 'start', agreed: true, page: this.tab }, cred), { tries: 5, tell: () => (go.textContent = 'Still trying…') });
        go.disabled = false;
        go.textContent = label;
        if (!a.ok) return void (error.textContent = this._why(a));
        this._open(a);
      });
      const plan = r.plan && this._plan(r.plan, r.minutes);
      const E = (...x) => x.filter(Boolean);
      this._page(started ? 'Welcome back' : 'Before the clock starts',
        started ? h('p.lede', r.left > 0 ? `You started earlier, and you have ${GMA.length(r.left / 1000)} left. The clock is still running.` : 'Your time is up, but you have not submitted your answers. They’re locked and safe, and you can still submit them.')
          : h('p.lede', `You’ll have ${r.minutes} minutes${r.extra ? ', which includes your extra time' : ''}. The clock starts when you press Start, and nothing stops it, not even closing the page.`),
        started ? null : E(
          plan ? GMA.ideogram(plan, { height: 34, letters: true, marker: false }) : null,
          h('ul.plain',
            h('li', 'Answer the questions in any order, and go back to any of them. The picture shows how long we suggest for each.'),
            h('li', 'No marks are taken off for a wrong answer, so choose an answer to every multiple-choice question.'),
            h('li', 'Word limits are limits, not targets. A short answer with a good idea beats a long one.'),
            h('li', 'Your answers are saved as you go. When you’ve finished, you type the password again to submit them.'))),
        h('h2', 'Do this on your own, without AI'),
        h('p', CFG.rules.why), GMA.rulesView(), h('p', CFG.rules.consequence),
        h('h2', 'What this page records'),
        h('p', CFG.record.text), h('p', CFG.record.use),
        h('h2', 'Your agreement'),
        h('div.ticks', ticks.map((t) => t.el)), error,
        h('p.acts', go));
    }
    /** a plan whose minutes are scaled to the applicant's (with extra time) */
    _plan(plan, minutes) {
      const all = plan.parts.reduce((n, p) => n + p.minutes, plan.checkMinutes || 0) || minutes, k = minutes / all;
      return { minutes, checkMinutes: (plan.checkMinutes || 0) * k, parts: plan.parts.map((p) => ({ id: p.id, title: p.title, minutes: Math.round(p.minutes * k * 10) / 10, questions: p.questions.map((q) => ({ id: q.id, type: q.type, minutes: (q.minutes || 0) * k })) })) };
    }

    /* ================================================================
       the assessment itself
       ================================================================ */
    _open(r) {
      if (r.receipt) return this._done(r);
      this.s = { code: r.code, token: r.token, name: r.name, number: r.number, course: r.course, started: r.started, deadline: r.deadline, minutes: r.minutes, paper: r.paper, answers: r.answers || {}, log: r.log || null, on: 0 };
      this.play(!!r.again);
    }
    /** the page was loaded again in the middle of an attempt */
    async comeBack(s) {
      this._page('Getting your answers back', h('p', 'This takes a few seconds.'));
      this.s = s;
      if (!PRACTICE) {
        const sent = Date.now();
        const r = await this.link.ask({ do: 'resume', code: s.code, token: s.token, page: this.tab }, 12000);
        this._sync(r, sent);
        if (r.receipt) return this._done(r);
        if (r.error === 'session') {
          store.remove(KEY);
          this.s = null;
          return this.signIn(r.message);
        }
        if (r.ok) {
          // (of each answer, whichever copy was changed last: they may have gone on writing on another computer)
          Object.entries(r.answers || {}).forEach(([id, a]) => {
            if (!s.answers[id] || (a.at || 0) > (s.answers[id].at || 0)) s.answers[id] = a;
          });
          const seen = (l) => Object.values((l && l.q) || {}).reduce((n, q) => n + (q.view || 0), 0);
          if (seen(r.log) > seen(s.log)) s.log = r.log;
          s.deadline = r.deadline;
        }
      }
      this.play(true);
    }

    play(again) {
      const s = this.s, P = s.paper;
      this._stop();
      this.playing = true;
      document.body.classList.add('playing');
      document.title = `${PRACTICE ? 'Practice version' : 'Genomic Medicine admissions assessment'}`;
      this.qs = [];
      P.parts.forEach((part) => part.questions.forEach((q) => this.qs.push({ part, q })));
      this.act = new GMA.Activity(s.log, () => (this.now() - s.started) / 1000);
      if (again) {
        this.act.d.resumed++;
        this.act.event('resume');
      }
      this.boxes = [];
      this.dirty = again; // (the script hears at once that the page is open again)
      this.lastSent = 0;
      this.online = true;
      this.drawn = null;
      this.said = null;
      this._build();
      this._look();
      this._keep();
      this.timer = setInterval(() => this._tick(), 1000);
      if (this.now() >= s.deadline) this._timeUp(true);
      else if (s.on === 'end') this.end();
      else this.question(Math.min(s.on || 0, this.qs.length - 1));
      this._tick();
      this._claim();
    }
    _stop() {
      clearInterval(this.timer);
      clearTimeout(this._k);
      if (this.act && this.playing) this.act.stop();
      this.playing = false;
      this.locked = false;
    }
    _build() {
      const s = this.s, P = s.paper;
      const btn = (text, fn, cls = '') => {
        const b = h('button.btn' + cls, { type: 'button' }, text);
        b.addEventListener('click', fn);
        return b;
      };
      this.ui = {};
      const U = this.ui;
      U.clock = h('span.clock', { role: 'timer' });
      U.say = h('span.sr', { 'aria-live': 'polite' });
      U.status = h('span.status', { role: 'status' });
      U.picture = GMA.ideogram(this._plan(P, s.minutes), { height: 15, letters: true });
      U.stage = h('main.stage');
      U.trail = h('div.trail-parts');
      U.back = h('button.btn.step', { type: 'button', html: icon('left') + '<span>Back</span>' });
      U.next = h('button.btn.primary.step', { type: 'button' });
      U.back.addEventListener('click', () => this._step(-1));
      U.next.addEventListener('click', () => this._step(1));
      const options = h('button.btn.tool', { type: 'button', html: icon('sliders') + '<span>Options</span>' });
      options.addEventListener('click', () => this._options());
      this.root.replaceChildren(h('div.player',
        h('header.bar',
          h('div.bar-who', h('b', s.name), h('span', PRACTICE ? 'Practice version' : s.number)),
          h('div.bar-time', U.picture),
          h('div.bar-clock', U.clock, U.say),
          h('div.bar-tools', U.status, btn('Rules', () => this._rules(), '.tool'), options)),
        U.stage,
        h('nav.trail', { 'aria-label': 'Questions' }, U.trail, h('div.trail-steps', U.back, U.next))));
      window.scrollTo(0, 0);
    }
    /** the applicant's own settings: the size of the text, the colours, the spelling checker, the time */
    _look() {
      const p = this.prefs, el = this.root.querySelector('.player');
      if (!el) return;
      el.dataset.size = p.size;
      el.dataset.colours = p.colours;
      el.classList.toggle('no-time', !!p.hideTime);
      this.boxes.forEach((b) => b.setSpellcheck(p.spelling));
      this._showTime();
    }

    /* ---------------- one question ---------------- */
    question(i, quiet) {
      const { part, q } = this.qs[i], s = this.s, U = this.ui;
      s.on = i;
      this.at = i;
      this._flush();
      this.act.show(q.id);
      this.boxes = [];
      const a = (s.answers[q.id] = s.answers[q.id] || { at: 0 });
      const flag = h('button.flag', { type: 'button', 'aria-pressed': a.flag ? 'true' : 'false' });
      const flagged = () => (flag.innerHTML = icon(a.flag ? 'flagOn' : 'flag') + `<span>${a.flag ? 'Marked to come back to' : 'Mark to come back to'}</span>`);
      flagged();
      flag.addEventListener('click', () => {
        a.flag = !a.flag;
        flag.setAttribute('aria-pressed', a.flag ? 'true' : 'false');
        flagged();
        this._touch();
        this._trail();
      });
      const title = h('h1.q-title', { tabindex: '-1' }, h('span.q-id', q.id), ' ', q.title);
      const body = q.type === 'choice' ? this._choice(q, a) : q.type === 'list' ? this._list(q, a) : this._text(q, a);
      const side = h('section.q', { 'aria-label': `Question ${q.id}` }, h('div.q-head', title, flag), h('div.q-text', { html: q.text }), body, h('p.q-marks', q.marksNote || plural(q.marks, 'mark') + '.'));
      const sheet = part.passage
        ? h('div.two', h('section.passage', { 'aria-label': part.passageTitle || 'What you need to read', tabindex: '0' }, h('h2', part.passageTitle || ''), h('div', { html: part.passage })), side)
        : h('div.one', side);
      U.stage.className = 'stage';
      U.stage.replaceChildren(sheet);
      U.stage.scrollTop = 0;
      this._trail();
      if (!quiet) title.focus({ preventScroll: true });
    }
    _choice(q, a) {
      const set = h('fieldset.choices', h('legend.sr', 'Choose one answer'));
      q.options.forEach((o) => {
        const r = h('input', { type: 'radio', name: 'choice-' + q.id, value: o.id, checked: a.choice === o.id, disabled: this.locked });
        r.addEventListener('change', () => {
          a.choice = o.id;
          a.at = Math.round(this.now());
          this._touch();
          this._trail();
        });
        set.appendChild(h('label.choice', r, h('span', { html: o.t })));
      });
      return set;
    }
    _box(q, a, opts) {
      const box = new GMA.AnswerBox(Object.assign({
        spellcheck: this.prefs.spelling, locked: this.locked,
        onEdit: (added, removed, inside) => this.act.edit(q.id, added, removed, inside),
        onRefused: (kind, n) => this.act.refused(kind, n)
      }, opts, {
        onChange: (value) => {
          opts.keep(value);
          a.at = Math.round(this.now());
          this.act.words(q.id, this.boxes.reduce((n, b) => n + b.words(), 0));
          this._touch();
          clearTimeout(this._t);
          this._t = setTimeout(() => this.playing && this._trail(), 400);
        }
      }));
      this.boxes.push(box);
      return box.el;
    }
    _text(q, a) {
      return this._box(q, a, { value: a.text, max: q.words, lines: q.lines, label: `Your answer to ${q.id}`, keep: (v) => (a.text = v) });
    }
    _list(q, a) {
      const n = q.boxes || 4;
      a.items = Array.from({ length: n }, (_, i) => (a.items && a.items[i]) || '');
      return h('ol.boxes', a.items.map((v, i) => {
        const label = `${q.boxLabel || 'Answer'} ${i + 1}${!i && q.firstBoxNote ? `, ${q.firstBoxNote}` : ''}`;
        return h('li', h('span.box-label', label), this._box(q, a, { value: v, max: q.words, lines: 2, label, keep: (x) => (a.items[i] = x) }));
      }));
    }
    _answered(q) {
      const a = this.s.answers[q.id];
      if (!a) return false;
      return q.type === 'choice' ? !!a.choice : q.type === 'list' ? (a.items || []).some((x) => x.trim()) : !!String(a.text || '').trim();
    }

    /* ---------------- moving about ---------------- */
    _step(d) {
      if (this.at === 'end') return d < 0 && this.question(this.qs.length - 1);
      const i = this.at + d;
      if (i < 0) return;
      if (i >= this.qs.length) this.end();
      else this.question(i);
    }
    _trail() {
      const U = this.ui, last = this.qs.length - 1;
      const groups = [];
      this.qs.forEach(({ part, q }, i) => {
        if (!groups.length || groups[groups.length - 1].part !== part) groups.push({ part, list: [] });
        const done = this._answered(q), a = this.s.answers[q.id] || {}, here = this.at === i;
        const b = h('button.dot' + (done ? '.done' : '') + (here ? '.here' : '') + (a.flag ? '.flagged' : ''), { type: 'button', 'aria-current': here ? 'step' : null, 'aria-label': `${q.id}, ${q.title}, ${done ? 'answered' : 'not answered'}${a.flag ? ', marked to come back to' : ''}`, title: q.title }, q.id);
        b.addEventListener('click', () => this.question(i));
        groups[groups.length - 1].list.push(b);
      });
      U.trail.replaceChildren(...groups.map((g) => h('div.trail-part', { role: 'group', 'aria-label': `Part ${g.part.id}, ${g.part.title}` }, h('span.trail-name', g.part.title), h('div.trail-dots', g.list))));
      U.back.disabled = this.at === 0;
      U.next.hidden = this.at === 'end';
      U.next.innerHTML = this.at === last ? '<span>Finish</span>' + icon('right') : '<span>Next</span>' + icon('right');
      U.picture.here(this.at === 'end' ? '' : this.qs[this.at].q.id);
    }

    /* ---------------- the last page ---------------- */
    end() {
      const s = this.s, U = this.ui;
      s.on = 'end';
      this.at = 'end';
      this._flush();
      this.act.show('');
      this.boxes = [];
      const left = this.qs.filter(({ q }) => !this._answered(q));
      const list = h('ul.check', this.qs.map(({ q }, i) => {
        const a = s.answers[q.id] || {}, done = this._answered(q);
        const b = h('button', { type: 'button' }, h('b', q.id), h('span', q.title), h('span.check-state' + (done ? '' : '.no'), done ? (a.flag ? 'Answered, marked to come back to' : 'Answered') : a.flag ? 'Not answered, marked to come back to' : 'Not answered'));
        b.addEventListener('click', () => this.question(i));
        return h('li', b);
      }));
      const box = h('input', { type: 'checkbox' });
      const password = h('input', { type: 'password', name: 'assessment-password', autocomplete: 'off' });
      const error = h('p.error', { role: 'alert' });
      const go = h('button.btn.primary.big', { type: 'submit' }, 'Submit my answers');
      const help = h('div');
      const form = h('form.form', { novalidate: true },
        h('label.tick', box, h('span', CFG.declarations.end)),
        h('label.field', h('span.field-l', 'Password'), h('span.field-h', PRACTICE ? 'The one you signed in with: “practice”.' : 'The same one that you signed in with.'), password),
        error, h('p.acts', go), help);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (this.sending) return;
        if (!box.checked) {
          error.textContent = 'Tick the statement to confirm that the answers are your own work.';
          return box.focus();
        }
        if (!password.value.trim()) {
          error.textContent = 'Type the password to submit your answers.';
          return password.focus();
        }
        error.textContent = '';
        go.disabled = true;
        this.sending = true;
        go.textContent = 'Submitting…';
        this._settle();
        this.act.event('submit');
        this._flush();
        const r = await this._ask({ do: 'submit', code: s.code, token: s.token, page: this.tab, password: password.value, declared: true, answers: s.answers, log: this._log() }, { tries: 5, tell: () => (go.textContent = 'Still trying…') });
        this.sending = false;
        go.disabled = false;
        go.textContent = 'Submit my answers';
        if (r.ok) return this._done(r);
        if (r.error === 'moved') return this._elsewhere('on another computer');
        error.textContent = r.error === 'network' || r.error === 'busy' || r.error === 'server' ? 'Your answers have not gone through yet. They’re safe on this computer. Check your connection, then press Submit again.' : this._why(r);
        if (r.error === 'password') password.select();
        if (/^(network|busy|server)$/.test(r.error) && !help.firstChild) {
          const copy = h('button.btn', { type: 'button' }, 'Download a copy of my answers');
          copy.addEventListener('click', () => this._copyOfAnswers());
          help.append(h('p', `If it still does not go through, download a copy of your answers, ${CFG.help} and attach the file.`), h('p.acts', copy));
        }
      });
      const title = h('h1', { tabindex: '-1' }, this.locked ? 'Your time is up' : 'Ready to finish?');
      U.stage.className = 'stage';
      U.stage.replaceChildren(h('div.one', h('section.q',
        title,
        this.locked ? h('p.timeup', 'Your answers are locked and saved. Submit them now: it only takes a moment, and the time it takes does not count.')
          : h('p', left.length ? `You have not answered ${left.map((x) => x.q.id).join(', ').replace(/, ([^,]*)$/, ' or $1')}. You can go back to any question until your time is up.` : 'You’ve answered every question. You can go back to any of them until your time is up.'),
        list, form)));
      U.stage.scrollTop = 0;
      this._trail();
      title.focus({ preventScroll: true });
    }
    _copyOfAnswers() {
      const s = this.s;
      const body = this.qs.map(({ q }) => {
        const a = s.answers[q.id] || {};
        return `${q.id}\n${q.type === 'choice' ? a.choice || '(no answer)' : q.type === 'list' ? (a.items || []).map((x, i) => `${i + 1}. ${x}`).join('\n') : a.text || '(no answer)'}`;
      }).join('\n\n');
      const text = `Genomic Medicine admissions assessment\n${s.code}, application number ${s.number}, ${s.name}\nStarted ${new Date(s.started).toISOString()}, copied ${new Date(this.now()).toISOString()}\n\n${body}\n`;
      const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: `${s.code}-answers.txt` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    /* ---------------- the clock, and saving ---------------- */
    _tick() {
      if (!this.playing) return;
      const s = this.s;
      this.boxes.forEach((b) => b.guard());
      this.act.tick();
      this._showTime();
      if (!this.locked && this.now() >= s.deadline) return this._timeUp();
      const wait = this.online ? CFG.saveEvery : 15;
      if (this.dirty && !this.busy && !this.sending && Date.now() - this.lastSent > wait * 1000) this._send();
    }
    _showTime() {
      if (!this.s || !this.ui || !this.ui.clock) return;
      const s = this.s, U = this.ui, left = Math.min(s.minutes * 60000, s.deadline - this.now());
      U.clock.textContent = this.prefs.hideTime && left > 5 * 60000 ? 'Time hidden' : GMA.timeLeft(left);
      U.clock.className = 'clock' + (left <= 60000 ? ' last' : left <= 5 * 60000 ? ' soon' : '');
      const m = Math.max(0, (s.minutes * 60000 - left) / 60000);
      if (this.drawn == null || Math.abs(m - this.drawn) > 0.08) {
        this.drawn = m;
        U.picture.at(m);
      }
      // (a screen reader hears how long is left three times)
      [10, 5, 1].forEach((n) => {
        if (left <= n * 60000 && left > (n - 0.5) * 60000 && this.said !== n) {
          this.said = n;
          U.say.textContent = `${plural(n, 'minute')} left`;
        }
      });
    }
    _timeUp(late) {
      this.locked = true;
      this.boxes.forEach((b) => b.setLocked(true));
      if (!late) this.act.event('time');
      this._touch();
      this._flush();
      if (!PRACTICE && this.now() < this.s.deadline + 100000) this._send();
      this.end();
    }
    /** something changed: it is kept in the browser within a second, and goes to the script within a minute */
    _touch() {
      this.dirty = true;
      clearTimeout(this._k);
      this._k = setTimeout(() => this._flush(), 800);
      if (this.online && !this.busy) this._state('');
    }
    _flush() {
      clearTimeout(this._k);
      this._keep();
    }
    _keep() {
      if (!this.s || !this.playing) return;
      this.s.log = this._log();
      this.kept = store.set(KEY, this.s);
    }
    _log() {
      return this.act.data();
    }
    /** the record and the answers, up to this moment */
    _settle() {
      this.boxes.forEach((b) => b.guard());
      this.act.tick();
    }
    async _send() {
      const s = this.s;
      this.busy = true;
      this.dirty = false;
      this.lastSent = Date.now();
      this._state('Saving…');
      const sent = Date.now();
      const r = await this.link.ask({ do: 'save', code: s.code, token: s.token, page: this.tab, answers: s.answers, log: this._log() }, 30000);
      this.busy = false;
      if (!this.playing || this.s !== s) return;
      if (r.ok) {
        this._sync(r, sent);
        if (r.deadline) s.deadline = r.deadline;
        if (!this.online) this.act.event('online');
        this.online = true;
        return this._state(`Saved at ${GMA.time(Date.now())}`);
      }
      if (r.error === 'done') return this._done({ submitted: 0, receipt: s.code });
      if (r.error === 'moved') return this._elsewhere('on another computer');
      if (r.error === 'session') {
        this._state('Sign in again to go on saving', true);
        return dialog('Sign in again', h('div', h('p', r.message), h('p.acts', h('button.btn.primary', { type: 'button', onclick: () => { store.remove(KEY); location.reload(); } }, 'Sign in'))));
      }
      if (r.error === 'time') return; // (too late for this copy: the one before it counts)
      this.dirty = true;
      if (this.online) {
        this.act.d.offline++;
        this.act.event('offline');
      }
      this.online = false;
      this._state(this.kept ? 'No connection. Your work is safe on this computer' : 'No connection, and this browser cannot keep a copy', true);
    }
    /** the line at the top that says whether the answers are saved */
    _state(text, bad) {
      this.status = [text, !!bad];
      if (bad) this.notice = null;
      this._line();
    }
    /** something said on the same line for a few seconds */
    _notice(text) {
      this.notice = text;
      clearTimeout(this._n);
      this._n = setTimeout(() => { this.notice = null; this._line(); }, 4000);
      this._line();
    }
    _line() {
      if (!this.ui || !this.ui.status) return;
      const [text, bad] = this.notice ? [this.notice, false] : this.status || ['', false];
      this.ui.status.textContent = text;
      this.ui.status.classList.toggle('bad', bad);
    }

    /* ---------------- dialogs ---------------- */
    _rules() {
      dialog('The rules', h('div', h('p', CFG.rules.why), GMA.rulesView(), h('p', CFG.rules.consequence), h('p', CFG.record.use)), { wide: true });
    }
    _options() {
      const p = this.prefs;
      const set = (key, v) => {
        p[key] = v;
        store.set('prefs', p);
        this._look();
      };
      const group = (title, key, list) => h('fieldset.opt', h('legend', title), list.map(([v, l]) => {
        const r = h('input', { type: 'radio', name: 'opt-' + key, checked: p[key] === v });
        r.addEventListener('change', () => set(key, v));
        return h('label', r, h('span', l));
      }));
      dialog('Options', h('div', group('Text size', 'size', SIZES), group('Colours', 'colours', COLOURS),
        group('Spelling checker', 'spelling', [[false, 'Off'], [true, 'On']]), group('Time left', 'hideTime', [[false, 'Shown'], [true, 'Hidden until the last five minutes']])));
    }

    /* ---------------- after submitting ---------------- */
    _done(r) {
      const s = this.s || {};
      const total = s.started ? (this.now() - s.started) / 1000 : 0;
      const log = this.act && this.playing ? this._log() : null;
      const kept = { receipt: r.receipt, submitted: r.submitted || 0, name: r.name || s.name || '' };
      const paper = PRACTICE ? s.paper : null, answers = s.answers;
      this._stop();
      store.set(KEY, kept);
      if (PRACTICE) store.remove(KEY);
      this.receipt(kept, paper ? { paper, answers, log, total } : null);
      this.s = null;
    }
    receipt(k, practice) {
      if (PRACTICE) return this._practiceEnd(practice);
      const again = h('button.linkbtn', { type: 'button' }, 'Sign in as somebody else');
      again.addEventListener('click', () => {
        store.remove(KEY);
        this.signIn();
      });
      this._page('Your answers are in',
        h('p.lede', `Thank you${k.name ? ', ' + firstName(k.name) : ''}. ${k.submitted ? `We received your answers at ${GMA.time(k.submitted)} on ${GMA.day(k.submitted)}.` : 'We’ve received your answers.'}`),
        h('p', 'Your receipt is ', h('b.code', k.receipt), '. Make a note of it in case you need to contact us.'),
        h('p', 'You can close this page. Please do not discuss the questions with anyone, because other applicants may not have taken the assessment yet.'),
        h('p', `If anything went wrong while you were working, ${CFG.help} today and tell us what happened.`),
        h('p.quiet', again));
    }
    _practiceEnd(x) {
      const parts = [];
      if (x) {
        x.paper.parts.forEach((p) => p.questions.forEach((q) => {
          const a = (x.answers || {})[q.id] || {};
          if (q.type === 'choice') {
            const right = q.options.find((o) => o.id === q.answer), mine = q.options.find((o) => o.id === a.choice);
            const bare = (t) => t.replace(/\.$/, '');
            parts.push(h('div.after', h('h3', `${q.id}. ${q.title}`), h('p', mine ? (mine === right ? 'You chose the right answer: ' : `You chose “${bare(mine.t)}”. The right answer is “`) : 'The right answer is “', h('b', bare(right.t)), mine === right ? '.' : '”.'), h('p', q.why)));
          } else if (q.after) parts.push(h('div.after', h('h3', `${q.id}. ${q.title}`), h('div', { html: q.after })));
        }));
      }
      this._page('That’s how it works',
        h('p.lede', 'On the day, your answers would now be with us, and you’d have a receipt. Nothing from this practice was sent or kept.'),
        parts.length ? [h('h2', 'The questions'), parts] : null,
        x && x.log ? [h('h2', 'What we would have recorded'), h('p', 'This is the record that the page keeps while you work. In the real assessment, we see it. Your markers do not.'), h('ul.plain', GMA.activityInWords(x.log, x.total).map((t) => h('li', t)))] : null,
        h('p.acts', h('a.btn.primary', { href: 'index.html' }, 'Back to the first page'), h('a.btn', { href: 'assessment.html?practice' }, 'Practise again')));
    }

    /* ---------------- the page as a whole ---------------- */
    _wire() {
      const outside = (t) => this.playing && !(t && t.closest && t.closest('textarea, input, select, dialog'));
      // the questions can't be copied, dragged out or printed
      ['copy', 'cut'].forEach((ev) => document.addEventListener(ev, (e) => {
        if (!outside(e.target)) return;
        e.preventDefault();
        this.act.refused('copy');
        this._notice('The questions cannot be copied');
      }));
      ['contextmenu', 'dragstart', 'selectstart'].forEach((ev) => document.addEventListener(ev, (e) => outside(e.target.nodeType === 3 ? e.target.parentElement : e.target) && e.preventDefault()));
      document.addEventListener('keydown', (e) => {
        if (this.playing && (e.ctrlKey || e.metaKey) && /^[ps]$/i.test(e.key)) e.preventDefault();
      });
      window.addEventListener('beforeunload', (e) => {
        if (this.playing && !PRACTICE) e.preventDefault();
      });
      const last = () => {
        if (!this.playing) return;
        this._flush();
        if (this.dirty && !this.sending && this.now() < this.s.deadline + 100000) {
          this.link.leave({ do: 'save', code: this.s.code, token: this.s.token, page: this.tab, answers: this.s.answers, log: this._log() });
          this.dirty = false;
          this.lastSent = Date.now();
        }
      };
      window.addEventListener('pagehide', last);
      document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && last());
      window.addEventListener('online', () => this.playing && !this.online && (this.lastSent = 0));
    }
    /** the assessment is in use somewhere else, so this page stops */
    _elsewhere(where) {
      const tab = /tab/.test(where);
      this._page(`You’ve opened the assessment ${where}`, h('p', `Carry on there. The clock is still running. You can close this ${tab ? 'tab' : 'page'}.`), h('p.acts', h('button.btn', { type: 'button', onclick: () => location.reload() }, `Use this ${tab ? 'tab' : 'computer'} instead`)));
    }
    /** one tab at a time: the newest takes over, and says so in the others */
    _claim() {
      if (typeof BroadcastChannel !== 'function') return;
      if (!this.channel) {
        this.channel = new BroadcastChannel(`${CFG.storePrefix}:${KEY}`);
        this.channel.onmessage = (e) => {
          if (!this.playing || !e.data || e.data.tab === this.tab || e.data.code !== this.s.code) return;
          this._flush();
          this._elsewhere('in another tab');
        };
      }
      this.channel.postMessage({ tab: this.tab, code: this.s.code });
    }
  }

  GMA.App = App;
  GMA.app = new App(document.getElementById('app'));
  GMA.app.begin().then(() => (window.GMA_READY = true));
})();
