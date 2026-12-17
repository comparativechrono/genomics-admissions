/* =====================================================================
   The line to the Google script, and a stand-in for it in the practice
   version.

     const link = new GMA.Link(address);
     await link.ask({do: 'check', …})   → the script's reply: {ok: true, …} or {ok: false, error, message}
                                          (error 'network': it couldn't be reached; 'busy': Google gave no proper reply)
     await link.ping()                  → {ok, ready, open, opens, closes, ms}
     link.leave({do: 'save', …})        a last save, while the page is closing
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;

  class Link {
    constructor(script) {
      this.script = script;
      this.waits = [2000, 5000, 10000, 15000]; // (between one try and the next)
    }
    /** (the body is a JSON string sent as text/plain, a "simple" request, because Apps Script can't answer a CORS
        preflight; and without cookies, so that an applicant's own Google account plays no part) */
    async ask(body, ms = 45000) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), ms);
      let res;
      try {
        res = await fetch(this.script, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', credentials: 'omit', signal: ctl.signal });
      } catch (e) {
        return { ok: false, error: 'network', message: 'The assessment cannot be reached just now.' };
      } finally {
        clearTimeout(timer);
      }
      try {
        const r = await res.json();
        if (r && typeof r === 'object' && 'ok' in r) return r;
      } catch (e) {
        /* (a page of Google's instead of a reply: too many people at once, usually) */
      }
      return { ok: false, error: 'busy', message: 'The assessment is very busy just now.' };
    }
    /** asks again when the line or Google fails, waiting a little longer each time; tell(n) hears of each try after the first */
    async insist(body, tries = 5, tell) {
      let r;
      for (let n = 0; n < tries; n++) {
        if (n) {
          if (tell) tell(n);
          await new Promise((ok) => setTimeout(ok, this.waits[Math.min(n, this.waits.length) - 1] * (0.75 + Math.random() / 2)));
        }
        r = await this.ask(body);
        if (r.ok || !/^(network|busy|server)$/.test(r.error)) return r;
      }
      return r;
    }
    leave(body) {
      try {
        const s = JSON.stringify(body);
        // (browsers let a closing page send up to 64 kB)
        if (s.length < 60000) fetch(this.script, { method: 'POST', body: s, credentials: 'omit', keepalive: true }).catch(() => {});
      } catch (e) {
        /* the answers are still in the browser, and go when the page is opened again */
      }
    }
    async ping() {
      const t = performance.now(), ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const res = await fetch(this.script, { credentials: 'omit', redirect: 'follow', signal: ctl.signal });
        const r = await res.json();
        return Object.assign(r, { ms: Math.round(performance.now() - t) });
      } catch (e) {
        return { ok: false, error: 'network' };
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** the practice version's: it answers in the same way, from practice/paper.json, and nothing leaves the browser */
  class PracticeLink {
    constructor() {
      this.password = 'practice';
    }
    async paper() {
      if (!this._paper) {
        const r = await fetch('practice/paper.json', { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        this._paper = await r.json();
      }
      return this._paper;
    }
    async ask(body) {
      let P;
      try {
        P = await this.paper();
      } catch (e) {
        return { ok: false, error: 'network', message: 'The practice questions could not be loaded. Check your connection and try again.' };
      }
      const now = Date.now(), say = (o) => Object.assign({ ok: true, now }, o);
      const wrong = String(body.password || '').trim().toLowerCase() !== this.password;
      switch (body.do) {
        case 'check':
          if (!String(body.name || '').trim()) return { ok: false, error: 'name', message: 'Type your full name.' };
          if (wrong) return { ok: false, error: 'password', message: 'For the practice version, the password is “practice”.' };
          return say({ title: P.title, minutes: P.minutes, extra: false, going: false, plan: P });
        case 'start':
          return say({ code: 'PRACTICE', token: 'practice', name: body.name, number: body.number, course: body.course || '', started: now, deadline: now + P.minutes * 60000, minutes: P.minutes, again: false, paper: P });
        case 'submit':
          if (wrong) return { ok: false, error: 'password', message: 'That is not the password you used to open the assessment. For the practice version, it’s “practice”.' };
          return say({ submitted: now, receipt: 'PRACTICE' });
        default:
          return say({ saved: now });
      }
    }
    insist(body) {
      return this.ask(body);
    }
    leave() {}
    async ping() {
      return { ok: true, ready: true, open: true, ms: 0 };
    }
  }

  GMA.Link = Link;
  GMA.PracticeLink = PracticeLink;
})();
