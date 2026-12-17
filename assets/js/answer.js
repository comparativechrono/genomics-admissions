/* =====================================================================
   An answer box: plain text, a word limit that stops the typing, and no
   way in for text that wasn't typed here.

   As in the BMS supervisions, only what was copied in the assessment can
   be pasted into it, and here that means the applicant's own answers: the
   questions can't be copied at all. What is cut or copied is kept in the
   page, and only a short note goes on the computer's clipboard, so that
   text doesn't leave the assessment that way either.

   It is a <textarea>, not a formatted editor: it behaves the same in every
   browser, and it works with screen readers, magnifiers and other
   assistive software.
   ===================================================================== */
(function () {
  'use strict';
  const GMA = window.GMA;
  const { h, countWords, plural } = GMA;
  const BLOCK = 60; // more characters than this at once (that aren't our own) were not typed
  const NOTE = 'This text was copied inside the admissions assessment, so it can only be pasted into an answer there.';
  const clip = { text: '' };

  /** what changed between two texts: {added, removed, inside} */
  function change(a, b) {
    let i = 0;
    const n = Math.min(a.length, b.length);
    while (i < n && a[i] === b[i]) i++;
    let j = 0;
    while (j < n - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return { added: b.length - i - j, removed: a.length - i - j, inside: j > 0 && b.slice(b.length - j).trim().length > 0 };
  }

  class AnswerBox {
    /* opts: value, max (words), lines, label (for screen readers), spellcheck, locked, free (nothing is refused: an
       agreed arrangement), and
       onChange(value, words), onEdit(added, removed, inside), onRefused(kind, characters) */
    constructor(opts) {
      this.o = opts;
      this.value = String(opts.value || '');
      this.area = h('textarea.box-area', {
        rows: opts.lines || 6, 'aria-label': opts.label, spellcheck: opts.spellcheck ? 'true' : 'false', lang: 'en-GB', autocomplete: 'off', autocorrect: 'off',
        // (writing assistants that live in the browser are asked to stay out)
        writingsuggestions: 'false', 'data-gramm': 'false', 'data-gramm_editor': 'false', 'data-enable-grammarly': 'false', 'data-lt-active': 'false', 'data-ms-editor': 'false', 'data-1p-ignore': true, 'data-lpignore': 'true'
      });
      this.area.value = this.value;
      this.count = h('span.box-count');
      this.note = h('span.box-note', { role: 'status' });
      this.el = h('div.box', this.area, h('div.box-foot', this.note, this.count));
      const A = this.area;
      A.addEventListener('beforeinput', (e) => this._before(e));
      A.addEventListener('input', (e) => this._input(e));
      A.addEventListener('compositionend', () => (this.composing = false));
      A.addEventListener('paste', (e) => this._paste(e));
      A.addEventListener('copy', (e) => this._copy(e, false));
      A.addEventListener('cut', (e) => this._copy(e, true));
      A.addEventListener('dragstart', (e) => e.preventDefault());
      A.addEventListener('dragover', (e) => e.preventDefault());
      A.addEventListener('drop', (e) => {
        e.preventDefault();
        this._refuse('drop', e.dataTransfer ? e.dataTransfer.getData('text/plain').length : 0);
      });
      this.setLocked(!!opts.locked);
      this._count();
    }
    words() {
      return countWords(this.value);
    }
    setLocked(on) {
      this.locked = on;
      this.area.readOnly = on;
      this.el.classList.toggle('locked', on);
    }
    setSpellcheck(on) {
      this.area.setAttribute('spellcheck', on ? 'true' : 'false');
    }
    focus() {
      this.area.focus();
    }
    /** called every second: text put in behind the page's back (by an extension, say) is taken out again */
    guard() {
      if (this.area.value === this.value || this.composing) return;
      const c = change(this.value, this.area.value);
      this._restore();
      this._refuse('block', c.added);
    }

    /* ---------- typing ---------- */
    _before(e) {
      const type = e.inputType || '';
      if (this.locked) return e.preventDefault();
      if (!/^insert/.test(type) || this.own) return;
      const text = e.data != null ? e.data : e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
      if (/^insertFrom(Paste|Drop|Yank|PasteAsQuotation)$/.test(type)) {
        e.preventDefault();
        return this._refuse(type === 'insertFromDrop' ? 'drop' : 'paste', text.length);
      }
      if (text.length > BLOCK && !this.o.free) {
        e.preventDefault();
        return this._refuse('block', text.length);
      }
      if (!e.cancelable) return;
      const add = /^insert(LineBreak|Paragraph)$/.test(type) ? '\n' : text;
      if (this._over(add)) {
        e.preventDefault();
        this._full();
      }
    }
    /** would the text be over the limit with this put in at the cursor? (Deleting and moving on are never stopped.) */
    _over(add) {
      const max = this.o.max;
      if (!max || !add) return false;
      const A = this.area, v = A.value;
      const n = countWords(v.slice(0, A.selectionStart) + add + v.slice(A.selectionEnd));
      return n > max && n > countWords(v);
    }
    _input(e) {
      this.composing = !!e.isComposing;
      const type = e.inputType || '', next = this.area.value, c = change(this.value, next);
      const undo = /^history/.test(type);
      if (c.added > BLOCK && !this.own && !undo && !this.o.free) {
        this._restore();
        return this._refuse('block', c.added);
      }
      // (keyboards that compose words, which can't be stopped beforehand, may run over the limit by a few words)
      if (this.o.max && !undo && countWords(next) > Math.max(this.o.max + 5, this.words())) {
        this._restore();
        return this._full();
      }
      this.value = next;
      if (!this.own && (c.added || c.removed)) this.o.onEdit(c.added, c.removed, c.inside);
      this._count();
      this.o.onChange(this.value, this.words());
    }
    _restore() {
      const A = this.area, at = Math.min(A.selectionStart, this.value.length);
      A.value = this.value;
      A.setSelectionRange(at, at);
    }

    /* ---------- the clipboard ---------- */
    _copy(e, cut) {
      e.preventDefault();
      const A = this.area, text = A.value.slice(A.selectionStart, A.selectionEnd);
      if (!text) return;
      clip.text = text;
      if (e.clipboardData) e.clipboardData.setData('text/plain', NOTE);
      if (cut && !this.locked) document.execCommand('delete');
    }
    _paste(e) {
      e.preventDefault();
      if (this.locked) return;
      const got = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      const files = e.clipboardData && e.clipboardData.files ? e.clipboardData.files.length : 0;
      // (our own note, whatever the computer did to its line breaks: the applicant's own text goes in)
      if (got.trim() === NOTE && clip.text) return this._insert(clip.text);
      this._refuse('paste', got.length || files);
    }
    _insert(text) {
      const max = this.o.max;
      if (max && this._over(text)) {
        const A = this.area;
        const room = max - countWords(A.value.slice(0, A.selectionStart) + ' ' + A.value.slice(A.selectionEnd));
        return this._say(`That would take you over the limit of ${max} words. You have room for ${plural(Math.max(0, room), 'word')}.`);
      }
      this.own = true;
      this.area.focus();
      // (execCommand keeps the browser's undo working; setRangeText is for browsers without it)
      if (!document.execCommand('insertText', false, text)) {
        this.area.setRangeText(text, this.area.selectionStart, this.area.selectionEnd, 'end');
        this.area.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
      }
      this.own = false;
    }
    _refuse(kind, n) {
      this.o.onRefused(kind, n);
      this._say(kind === 'block' ? 'Answers have to be typed in, so that text was not added.' : 'You cannot paste here, except text that you’ve cut or copied from your own answers.');
      this._flash();
    }
    _full() {
      this._say(`You’ve reached the limit of ${this.o.max} words.`);
      this._flash();
    }
    _flash() {
      this.el.classList.remove('refused');
      void this.el.offsetWidth;
      this.el.classList.add('refused');
    }
    _say(text) {
      this.note.textContent = text;
      clearTimeout(this._t);
      this._t = setTimeout(() => (this.note.textContent = ''), 7000);
    }
    _count() {
      const n = this.words(), max = this.o.max;
      this.count.textContent = max ? `${n} of ${max} words` : plural(n, 'word');
      this.count.classList.toggle('full', !!max && n >= max);
    }
  }
  GMA.AnswerBox = AnswerBox;
})();
