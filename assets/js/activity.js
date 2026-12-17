/* =====================================================================
   The record of how an applicant works, which goes to the Google script
   with their answers. Applicants are told about it before they start
   (config.js: record), and the practice version shows them their own.

   It holds how long, how often and how much: never what was typed on the
   way to an answer, or what was on the clipboard.

     {q: {A1: {view, typing, added, removed, inside, pauses, first, last}},
                      seconds on the screen, and typing (the gaps between edits that are no more than 5 s apart);
                      characters added and removed, and changes made inside the text rather than at its end;
                      pauses of more than 10 s between edits; and when, in seconds from the start, the first and last
                      edits were made
      away: {n, s, longest},        times the page was left (for 2 s or more), and for how many seconds
      paste: {n, longest},          pastes and drops refused, and the longest, in characters
      block: {n, longest},          text that arrived all at once without being typed or pasted, and was refused
      copy, resumed, offline,       tries at copying the questions; times the page was opened again; times the
                                    connection was lost
      events: [[seconds, kind, question, value]…],
      words: [[seconds, question, words]…],     at most one for each question every 10 s
      agent, screen, zone}
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;
  const TYPING_GAP = 5, PAUSE = 10, AWAY_MIN = 2, MOST_EVENTS = 600;

  class Activity {
    /** saved: an earlier record of the same attempt, to carry on with; clock: () → seconds since the start */
    constructor(saved, clock) {
      this.clock = clock;
      this.d = Object.assign({ q: {}, away: { n: 0, s: 0, longest: 0 }, paste: { n: 0, longest: 0 }, block: { n: 0, longest: 0 }, copy: 0, resumed: 0, offline: 0, events: [], words: [] }, saved || {});
      this.d.agent = navigator.userAgent;
      this.d.screen = `${window.screen.width}x${window.screen.height}`;
      try {
        this.d.zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch (e) {
        this.d.zone = '';
      }
      this.current = null;
      this.gone = null; // (when the page was left, in seconds, while it is)
      this.lastTick = null;
      this._leave = () => this.leave();
      this._back = () => this.back();
      this._vis = () => (document.visibilityState === 'hidden' ? this.leave() : this.back());
      window.addEventListener('blur', this._leave);
      window.addEventListener('focus', this._back);
      document.addEventListener('visibilitychange', this._vis);
    }
    stop() {
      this.back();
      window.removeEventListener('blur', this._leave);
      window.removeEventListener('focus', this._back);
      document.removeEventListener('visibilitychange', this._vis);
      this.current = null;
    }
    now() {
      return Math.max(0, Math.round(this.clock()));
    }
    of(id) {
      return (this.d.q[id] = this.d.q[id] || { view: 0, typing: 0, added: 0, removed: 0, inside: 0, pauses: 0, first: null, last: null });
    }
    event(kind, value, q) {
      if (this.d.events.length < MOST_EVENTS) this.d.events.push([this.now(), kind, q || this.current || '', value == null ? 0 : value]);
    }
    /** another question (or page) is on the screen */
    show(id) {
      if (id === this.current) return;
      if (this.current !== null || id) this.event('nav', id || 'the last page');
      this.current = id;
      this.lastEdit = null;
    }
    /** every second or so: the time goes to the question on the screen, if the applicant is there */
    tick() {
      const t = performance.now();
      const s = this.lastTick == null ? 0 : Math.min(3, (t - this.lastTick) / 1000);
      this.lastTick = t;
      if (this.current && this.gone == null && document.visibilityState !== 'hidden') {
        const q = this.of(this.current);
        q.view = Math.round((q.view + s) * 10) / 10;
      }
    }
    leave() {
      if (this.gone == null) this.gone = this.clock();
    }
    back() {
      if (this.gone == null) return;
      const s = Math.round((this.clock() - this.gone) * 10) / 10;
      const at = Math.round(this.gone);
      this.gone = null;
      if (s < AWAY_MIN) return;
      const a = this.d.away;
      a.n++;
      a.s = Math.round((a.s + s) * 10) / 10;
      a.longest = Math.max(a.longest, s);
      if (this.d.events.length < MOST_EVENTS) this.d.events.push([Math.max(0, at), 'away', this.current || '', s]);
      this.lastEdit = null; // (time away isn't a pause for thought)
    }
    /** an edit: characters added and removed, and whether it was inside the text rather than at its end */
    edit(id, added, removed, inside) {
      const q = this.of(id), t = this.clock();
      if (this.lastEdit != null) {
        const gap = t - this.lastEdit;
        if (gap <= TYPING_GAP) q.typing = Math.round((q.typing + Math.max(0, gap)) * 100) / 100;
        else if (gap > PAUSE) q.pauses++;
      }
      this.lastEdit = t;
      q.added += added;
      q.removed += removed;
      if (inside) q.inside++;
      if (q.first == null) q.first = Math.round(t);
      q.last = Math.round(t);
    }
    /** how many words an answer has now */
    words(id, n) {
      const t = this.now(), list = this.d.words;
      for (let i = list.length - 1; i >= 0 && list[i][0] >= t - 10; i--) {
        if (list[i][1] === id && Math.floor(list[i][0] / 10) === Math.floor(t / 10)) {
          list[i][2] = n;
          return;
        }
      }
      list.push([t, id, n]);
    }
    /** something that wasn't let in: 'paste', 'drop' or 'block' (n characters), or 'copy' (of the questions) */
    refused(kind, n) {
      this.event(kind, n || 0);
      if (kind === 'copy') this.d.copy++;
      else {
        const o = kind === 'block' ? this.d.block : this.d.paste;
        o.n++;
        o.longest = Math.max(o.longest, n || 0);
      }
    }
    data() {
      return this.d;
    }
  }
  GMA.Activity = Activity;

  /** the record in plain sentences (the practice version shows applicants theirs) */
  GMA.activityInWords = function (d, total) {
    const s = [], L = GMA.length;
    const writing = Object.entries(d.q).filter(([, q]) => q.added);
    s.push(`You had the page open for ${L(total)}.`);
    Object.entries(d.q).forEach(([id, q]) => q.view >= 1 && s.push(`${id} was on the screen for ${L(q.view)}.${q.added ? ` You typed for about ${L(Math.max(1, q.typing))}: you added ${GMA.plural(q.added, 'character')} and deleted ${q.removed || 'none'}.` : ''}`));
    if (!writing.length) s.push('You did not type anything.');
    s.push(d.away.n ? `You left the page ${d.away.n === 1 ? 'once' : GMA.plural(d.away.n, 'time')}, for ${L(d.away.s)} in all.` : 'You did not leave the page.');
    if (d.paste.n) s.push(`You tried to paste text from outside ${d.paste.n === 1 ? 'once' : GMA.plural(d.paste.n, 'time')}. The page did not let it in, and noted how long it was (${GMA.plural(d.paste.longest, 'character')}), but not what it said.`);
    if (d.copy) s.push(`You tried to copy the questions ${d.copy === 1 ? 'once' : GMA.plural(d.copy, 'time')}.`);
    return s;
  };
})();
