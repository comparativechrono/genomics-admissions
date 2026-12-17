/* Stand-ins for the Google services that google-script/Code.gs uses, so that the script can be run in Node: by its tests
   (test/script.test.js), and by the local server (test/serve.js), which plays the whole assessment without Google.

     const { google } = require('./google');
     const g = google({ paper: 'practice/paper.json' });   // a "Google account" of its own, with a paper
     g.G.setup(); g.password('…');                         // the script's own functions are in g.G
     g.post({ do: 'check', number: '…', … })               // → the reply, as the site gets it
     g.skew += 46 * 60000;                                 // the clock moved on by 46 minutes

   They are only as faithful as the tests need: a cell that is given text which looks like a number holds a number, text
   with a leading apostrophe holds the rest of it, and a formula is kept as it was written (g.formula(sheet, row, col)). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const crypto = require('crypto');

const CODE = path.join(__dirname, '..', 'google-script', 'Code.gs');

/** a zip file of [{name, bytes}] (what Utilities.zip gives) */
function zip(files) {
  const parts = [], dir = [];
  let at = 0;
  files.forEach(({ name, bytes }) => {
    const n = Buffer.from(name, 'utf8'), raw = Buffer.from(bytes), z = zlib.deflateRawSync(raw), crc = zlib.crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(z.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(head, n, z);
    dir.push(c, n);
    at += head.length + n.length + z.length;
  });
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}

function google(opts = {}) {
  const g = { skew: 0, props: {}, cache: {}, files: {}, folders: {}, books: {}, triggers: [], log: [], errors: [], locked: false, slow: 0, calls: {} };
  const now = () => Date.now() + g.skew;
  class Clock extends Date {
    constructor(...a) {
      if (a.length) super(...a);
      else super(now());
    }
    static now() { return now(); }
  }
  let n = 0;
  const id = (p) => `${p}${String(++n).padStart(5, '0')}${crypto.randomBytes(6).toString('hex')}`;
  const count = (k) => (g.calls[k] = (g.calls[k] || 0) + 1);

  /* ---- properties, cache, lock ---- */
  const store = (o, name) => ({
    getProperty: (k) => (count(name + '.get'), Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null),
    setProperty(k, v) {
      count(name + '.set');
      v = String(v);
      if (Buffer.byteLength(v) > 9 * 1024) throw new Error('Argument too large: value');
      o[k] = v;
      return this;
    },
    deleteProperty(k) { delete o[k]; return this; },
    getProperties: () => Object.assign({}, o)
  });
  const cache = {
    get: (k) => (g.cache[k] && g.cache[k].until > now() ? g.cache[k].v : null),
    put: (k, v, s) => {
      if (typeof v !== 'string') throw new Error('The cache holds text only.');
      if (Buffer.byteLength(v) > 100 * 1024) throw new Error('Argument too large: value');
      g.cache[k] = { v, until: now() + (s || 600) * 1000 };
    },
    remove: (k) => { delete g.cache[k]; },
    removeAll: (ks) => ks.forEach((k) => delete g.cache[k])
  };
  const lock = {
    tryLock: () => (g.locked ? false : (g.locked = true)),
    releaseLock: () => { g.locked = false; }
  };

  /* ---- blobs and Drive ---- */
  const blob = (data, type, name) => {
    const b = {
      bytes: Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'), type, name,
      getBytes: () => Array.from(b.bytes), getDataAsString: () => b.bytes.toString('utf8'), getName: () => b.name, getContentType: () => b.type,
      setName: (x) => ((b.name = x), b), setContentType: (x) => ((b.type = x), b)
    };
    return b;
  };
  const iterator = (list) => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  function makeFile(name, b, folder) {
    const f = {
      id: id('file'), name, blob: b, folder: null, edited: now(),
      getId: () => f.id, getName: () => f.name, getUrl: () => `https://drive.google.com/file/d/${f.id}/view`, getBlob: () => f.blob,
      setContent(t) { count('file.setContent'); f.blob = blob(t, f.blob.type, f.name); f.edited = now(); return f; },
      setDescription: (d) => ((f.description = d), f),
      moveTo(to) { if (f.folder) f.folder.files = f.folder.files.filter((x) => x !== f); f.folder = to; to.files.push(f); return f; },
      getLastUpdated: () => new Clock(f.edited)
    };
    g.files[f.id] = f;
    f.moveTo(folder);
    return f;
  }
  function makeFolder(name, parent) {
    const d = {
      id: id('fold'), name, files: [], folders: [], parent,
      getId: () => d.id, getName: () => d.name, getUrl: () => `https://drive.google.com/drive/folders/${d.id}`,
      createFolder: (x) => makeFolder(x, d),
      createFile(a, text, type) {
        count('folder.createFile');
        if (g.failCreate && g.failCreate(typeof a === 'string' ? a : a.name)) throw new Error('Service error: Drive');
        return typeof a === 'string' ? makeFile(a, blob(text, type, a), d) : makeFile(a.name, a, d);
      },
      getFilesByName: (x) => iterator(d.files.filter((f) => f.name === x)), getFoldersByName: (x) => iterator(d.folders.filter((f) => f.name === x))
    };
    if (parent) parent.folders.push(d);
    g.folders[d.id] = d;
    return d;
  }
  g.root = makeFolder('My Drive', null);
  const found = (o, i) => { if (!o[i]) throw new Error('No item with the given ID could be found.'); return o[i]; };

  /* ---- Sheets ---- */
  const typed = (v, format) => {
    if (typeof v !== 'string') return v;
    if (v.startsWith("'")) return { text: v.slice(1) };
    if (v.startsWith('=')) return { formula: v };
    if (format !== '@' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  };
  const read = (v) => (v === undefined || v === null ? '' : typeof v === 'object' && 'text' in v ? v.text : typeof v === 'object' && 'formula' in v ? '#' + v.formula.slice(0, 12) : v);
  function makeSheet(name) {
    const s = { name, cells: [], formats: {}, rules: {}, max: 1000, wide: 26 }; // (a new sheet has 1,000 rows and 26 columns)
    const at = (r, c) => (s.cells[r] || [])[c];
    Object.assign(s, {
      getName: () => s.name, setName: (x) => ((s.name = x), s),
      getLastRow() { for (let r = s.cells.length - 1; r > 0; r--) if ((s.cells[r] || []).some((v) => read(v) !== '')) return r; return 0; },
      getLastColumn() { let m = 0; s.cells.forEach((row) => (row || []).forEach((v, c) => { if (read(v) !== '') m = Math.max(m, c); })); return m; },
      getMaxRows: () => s.max, insertRowsAfter: (r, k) => ((s.max += k), s), getMaxColumns: () => s.wide, insertColumnsAfter: (c, k) => ((s.wide += k), s),
      setFrozenRows: () => {}, setFrozenColumns: () => {}, setColumnWidth(c) { if (c > s.wide) throw new Error('Those columns are out of bounds.'); return s; },
      getRange(r, c, nr = 1, nc = 1) {
        if (r < 1 || c < 1 || nr < 1 || nc < 1) throw new Error('The number of rows or columns in the range must be at least 1.');
        if (r + nr - 1 > s.max || c + nc - 1 > s.wide) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
        const range = {
          getValues: () => (count('range.getValues'), Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_2, j) => read(at(r + i, c + j))))),
          getValue: () => read(at(r, c)),
          setValues(vs) {
            count('range.setValues');
            if (vs.length !== nr || vs.some((row) => row.length !== nc)) throw new Error(`The number of columns in the data does not match the number of columns in the range. The data has ${vs[0].length} but the range has ${nc}.`);
            vs.forEach((row, i) => { s.cells[r + i] = s.cells[r + i] || []; row.forEach((v, j) => (s.cells[r + i][c + j] = typed(v, s.formats[c + j]))); });
            return range;
          },
          setValue: (v) => range.setValues(Array.from({ length: nr }, () => Array(nc).fill(v))),
          clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (s.cells[r + i]) s.cells[r + i][c + j] = ''; return range; },
          setNumberFormat(f) { for (let j = 0; j < nc; j++) s.formats[c + j] = f; return range; },
          setDataValidation(v) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) s.rules[`${r + i},${c + j}`] = v; return range; }
        };
        ['setFontWeight', 'setWrap', 'setVerticalAlignment', 'setBackground', 'setNote'].forEach((k) => (range[k] = () => range));
        return range;
      }
    });
    return s;
  }
  function makeBook(name) {
    const file = makeFile(name, blob('', 'application/vnd.google-apps.spreadsheet', name), g.root);
    const b = {
      sheets: [makeSheet('Sheet1')], file,
      getId: () => file.id, getUrl: () => `https://docs.google.com/spreadsheets/d/${file.id}`, getSheets: () => b.sheets,
      getSheetByName: (x) => b.sheets.find((s) => s.name === x) || null,
      insertSheet(x) { const s = makeSheet(x); b.sheets.push(s); return s; }, setSpreadsheetLocale: () => {}, setSpreadsheetTimeZone: () => {}
    };
    g.books[file.id] = b;
    return b;
  }
  const rule = () => {
    const r = {};
    ['requireNumberBetween', 'requireDate', 'requireValueInList', 'setAllowInvalid', 'setHelpText'].forEach((k) => (r[k] = (...a) => ((r['_' + k] = a), r)));
    r.build = () => r;
    return r;
  };

  const env = {
    Date: Clock,
    PropertiesService: { getScriptProperties: () => store(g.props, 'script') },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => lock },
    Utilities: {
      getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => Array.from(crypto.createHash(alg).update(s, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64'),
      newBlob: blob, zip: (list, name) => blob(zip(list.map((b) => ({ name: b.name, bytes: b.bytes }))), 'application/zip', name),
      formatDate: (d, zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d).replace(' at ', ', ')
    },
    DriveApp: { createFolder: (x) => makeFolder(x, g.root), getFolderById: (i) => found(g.folders, i), getFileById: (i) => found(g.files, i) },
    SpreadsheetApp: {
      create: makeBook, flush: () => {}, newDataValidation: rule,
      openById: (i) => { count('book.open'); if (g.failSheets) throw new Error('Service Spreadsheets failed'); return found(g.books, i); }
    },
    ScriptApp: {
      getProjectTriggers: () => g.triggers.map((t) => ({ getHandlerFunction: () => t.fn })),
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (m) => ({ create: () => g.triggers.push({ fn, m }) }) }) })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (t) => ({ text: t, mime: 'text/plain', setMimeType(m) { this.mime = m; return this; }, getContent() { return this.text; } })
    },
    console: { log: (...a) => g.log.push(a.join(' ')), error: (...a) => g.errors.push(a.join(' ')) }
  };
  g.G = vm.createContext(env);
  vm.runInContext(fs.readFileSync(opts.code || CODE, 'utf8'), g.G, { filename: 'Code.gs' });
  // (the paper: the private Paper.gs, or a paper in JSON, such as the practice version's)
  g.setPaper = (file) => vm.runInContext((/\.json$/.test(file) ? 'var PAPER = ' : '') + fs.readFileSync(file, 'utf8'), g.G, { filename: path.basename(file) });
  if (opts.paper) g.setPaper(opts.paper);

  /* ---- what the tests ask ---- */
  g.raw = (body) => g.G.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body), type: 'text/plain' } });
  g.post = (body) => JSON.parse(g.raw(body).getContent());
  g.get = () => JSON.parse(g.G.doGet({}).getContent());
  g.book = (key) => g.books[g.props[key]];
  g.sheet = (key, name) => g.book(key).getSheetByName(name);
  g.rows = (key, name) => { const s = g.sheet(key, name), r = s.getLastRow(); return r ? s.getRange(1, 1, r, s.getLastColumn()).getValues() : []; };
  g.formula = (key, name, r, c) => { const v = (g.sheet(key, name).cells[r] || [])[c]; return v && v.formula; };
  /** sets the shared password, on the register's Settings tab */
  g.password = (p) => {
    g.sheet('REGISTER_ID', 'Settings').getRange(2, 2).setValue(p);
    g.cache = {};
  };
  /** lets anyone with the password start, under any number (the Settings tab again) */
  g.anyone = (yes = true) => {
    g.sheet('REGISTER_ID', 'Settings').getRange(5, 2).setValue(yes ? 'No' : 'Yes');
    g.cache = {};
  };
  g.now = now;
  return g;
}

module.exports = { google, zip };
