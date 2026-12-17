/**
 * Genomic Medicine admissions assessment – the Google script.
 *
 * The assessment's site talks to this script, which runs in your Google account. The script
 *   - holds the questions (in a second file, Paper, which never goes on the site or in the public repository), and
 *     sends them to an applicant only when they have typed the right password and started the clock;
 *   - keeps the clock, so that closing the page or changing the computer's time gains nothing;
 *   - saves each applicant's answers as they write, and takes them in when they type the password again to submit;
 *   - marks the multiple-choice questions;
 *   - puts the work in a folder of your Google Drive: the written answers without names, for the markers, and a
 *     register with names, times, activity and marks, for you.
 *
 * Setting it up (about 20 minutes) is described in README.md, beside this file. In short: paste this file and Paper.gs
 * into a new Apps Script project, run setup() once, type the password and list the applicants in the register that it
 * makes (the tabs Settings and Candidates), and deploy the project as a web app (Execute as: Me; Who has access: Anyone).
 *
 * Functions to run yourself, from the editor: setup() – makes the folder, the register and the marking sheet (or checks
 * them); makePasswords() – gives each applicant on the register's Candidates tab a password of their own, if you want
 * that; tidyUp() – takes in attempts that were never submitted, and works out the results from the markers' marks (it
 * also runs by itself every ten minutes); startNewRound() – forgets this round's applicants, ready for another year
 * (the files in your Drive stay).
 *
 * Built on the hand-in script of the BMS supervisions (handin/Code.gs in comparativechrono/BMS-supervisions).
 */

var VERSION = 1;
var SERVICE = 'Genomic Medicine admissions assessment';
var ZONE = 'Europe/London';
var DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

var HEAD_START_S = 5;         // the clock starts this long after the questions are sent, so that the wait isn't counted
var SAVE_GRACE_S = 120;       // a save that arrives this long after the time is up still counts (a slow connection)
var LATE_AFTER_MIN = 10;      // submitted more than this after the time is up: the register says that it was late
var CLOSE_AFTER_MIN = 20;     // not submitted this long after the time is up: the last saved copy goes to the markers
var WRONG_ALLOWED = 10;       // wrong passwords for one application number in WRONG_WINDOW_S seconds; then a rest
var WRONG_ALLOWED_ALL = 500;  // the same for everyone together (against guessing)
var WRONG_WINDOW_S = 600;
var MARKERS = 2;              // how many people mark each script (each has a tab of their own in the marking sheet)
var TEST = /^TEST/;           // an application number that starts like this is for you, to try the whole thing at any time, as
                              // often as you like. It needs a line on the Candidates tab, with a password of its own.

var FOLDER = 'Genomic Medicine admissions assessment';
var MARKERS_FOLDER = 'For markers (no names)';
var ACTIVITY_FOLDER = 'Activity reports (not for markers)';
var DATA_FOLDER = 'Data (leave as it is)';
var REGISTER = 'Register (names, times and marks)';
var MARKING = 'Marking sheet';

/* =====================================================================================================================
   The web app
   ===================================================================================================================== */

/** the address opened in a browser, and the site's check of an applicant's computer: is it set up, and is it open? */
function doGet() {
  var out = { ok: true, service: SERVICE, version: VERSION, ready: ready_(), now: Date.now() };
  if (out.ready) {
    var s = settings_();
    out.opens = s.opens;
    out.closes = s.closes;
    out.open = (!s.opens || out.now >= s.opens) && (!s.closes || out.now <= s.closes);
  }
  return json_(out);
}

/** everything else the site asks: a JSON body, sent as text/plain (which needs no CORS preflight) */
function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}') || {};
  } catch (err) {
    return json_(fail_('request', 'The request could not be read.'));
  }
  var actions = { check: check_, start: start_, resume: resume_, save: save_, submit: submit_ };
  var act = Object.prototype.hasOwnProperty.call(actions, req['do']) ? actions[req['do']] : null;
  if (!act) return json_(fail_('request', 'The request could not be read.'));
  try {
    var out = act(req);
    out.now = Date.now();
    return json_(out);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return json_(fail_('server', 'Something went wrong on our side. Try again in a moment.'));
  }
}

/** signing in: is the password right, may this applicant start, and how long do they have? (The clock isn't started.) */
function check_(req) {
  var g = gate_(req);
  if (!g.ok) return g;
  var P = paper_();
  var rec = g.rec;
  var minutes = rec ? rec.minutes : minutesFor_(g.who);
  return {
    ok: true, title: P.title, minutes: minutes, extra: minutes > P.minutes,
    going: !!rec, left: rec ? Math.max(0, rec.deadline - Date.now()) : null,
    plan: plan_()
  };
}

/** starting the clock (or, for an attempt already going, carrying on with it: from another computer, say) */
function start_(req) {
  var g = gate_(req);
  if (!g.ok) return g;
  if (g.rec) {
    // (the password to submit with is the one that opened it last, in case it was changed since the start)
    var hash = hash_(g.rec.salt, req.password);
    if (hash !== g.rec.hash) {
      g.rec.hash = hash;
      keep_(g.rec);
    }
    return opened_(g.rec, true, req.page);
  }
  var name = line_(req.name, 80);
  if (!req.agreed) return fail_('agree', 'You need to agree to the rules before you start.');

  var P = paper_();
  var minutes = minutesFor_(g.who);
  var salt = Utilities.getUuid();
  var rec = {
    code: '', token: Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''),
    number: g.number, name: name, course: line_(req.course, 60), paper: P.id, minutes: minutes,
    extra: minutes - P.minutes, salt: salt, hash: hash_(salt, req.password), state: 'going', fileId: '',
    started: Date.now(), test: g.test || undefined
  };
  // (one attempt for one number, even if Start is pressed twice)
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy', 'A lot of people are starting at once. Try again in a few seconds.');
  try {
    var already = recordByNumber_(g.number);
    if (already && !(g.test && already.state !== 'going')) return opened_(already, true, req.page);
    rec.code = newCode_(g.test);
    rec.deadline = rec.started + minutes * 60000;
    keep_(rec);
    props_().setProperty('n:' + g.number, rec.code);
  } finally {
    lock.releaseLock();
  }
  var file = DriveApp.getFolderById(prop_('DATA_ID')).createFile(rec.code + ' saved copy.json', JSON.stringify(packed_(rec, req, Date.now())), 'application/json');
  rec.fileId = file.getId();
  rec.started = Date.now() + HEAD_START_S * 1000;
  rec.deadline = rec.started + minutes * 60000;
  keep_(rec);
  // (the register's line: if the register is busy, tidyUp adds it later, rather than keep the applicant waiting)
  rec.listed = !!tryLocked_(3000, function () { registerLine_(rec, null); return true; });
  keep_(rec);
  return opened_(rec, false, req.page);
}

/** the page was reloaded, or opened again: what the script has of this attempt */
function resume_(req) {
  var rec = recordOf_(req);
  if (!rec) return fail_('session', 'This page has lost its place. Sign in again to carry on. Your answers are safe.');
  if (rec.state === 'submitted') return receipt_(rec);
  return opened_(rec, true, req.page);
}

/** the answers so far, sent by the page every minute or so, and when the time runs out */
function save_(req) {
  var rec = recordOf_(req);
  if (!rec) return fail_('session', 'This page has lost its place. Sign in again to carry on. Your answers are safe.');
  if (rec.state === 'submitted') return fail_('done', 'Your answers have already been submitted.');
  if (moved_(rec, req.page)) return fail_('moved', MOVED);
  var now = Date.now();
  if (now > rec.deadline + SAVE_GRACE_S * 1000) return fail_('time', 'Your time is up, so this copy was not kept.');
  var data = packed_(rec, req, now);
  DriveApp.getFileById(rec.fileId).setContent(JSON.stringify(data));
  trail_(rec, now, data.answers);
  return { ok: true, saved: now, deadline: rec.deadline };
}

/** the password again, and the answers are in */
function submit_(req) {
  var rec = recordOf_(req);
  if (!rec) return fail_('session', 'This page has lost its place. Sign in again to submit. Your answers are safe.');
  if (rec.state === 'submitted') return receipt_(rec); // (sent twice: the same receipt)
  if (moved_(rec, req.page)) return fail_('moved', MOVED);
  if (!same_(hash_(rec.salt, req.password), rec.hash)) {
    return fail_('password', 'That is not the password you used to open the assessment. Check it and try again.');
  }
  if (!req.declared) return fail_('declare', 'Confirm that the answers are your own work before you submit.');
  var now = Date.now();
  var data = packed_(rec, req, now);
  data.submitted = now;
  data.trail = trailOf_(rec);
  var file = DriveApp.getFolderById(prop_('DATA_ID')).createFile(rec.code + ' submitted.json', JSON.stringify(data), 'application/json');
  var wasClosed = rec.state === 'closed';
  rec.state = 'submitted';
  rec.submitted = now;
  rec.finalId = file.getId();
  rec.waiting = true; // (until the documents and the lines of the sheets are made)
  if (wasClosed) rec.again = true; // (the last saved copy had already gone to the markers)
  keep_(rec);
  // The answers are safe from here on. If the rest is slow or fails, the applicant still gets their receipt, and tidyUp
  // does it later.
  try {
    tryLocked_(4000, function () { deliver_(rec, data); return true; });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
  }
  return receipt_(rec);
}

/* ---------------------------------------------------------------------------------------------------------------------
   who may come in
   --------------------------------------------------------------------------------------------------------------------- */
/** the checks that come before anything else → {ok: true, number, who (their line of the Candidates tab), rec (their
    attempt, if they have started), test}, or why not */
function gate_(req) {
  var number = number_(req.number), name = line_(req.name, 80), test = TEST.test(number);
  if (test ? !made_() : !ready_()) return fail_('setup', 'The assessment has not been set up yet. Please tell the admissions team.');
  if (number.length < 3) return fail_('number', 'Type your application number.');
  if (!name) return fail_('name', 'Type your full name.');
  var cache = CacheService.getScriptCache();
  var mine = Number(cache.get('w:' + number) || 0), all = Number(cache.get('w:*') || 0);
  if (mine >= WRONG_ALLOWED || all >= WRONG_ALLOWED_ALL) {
    return fail_('wait', 'Too many wrong passwords have been tried. Wait ten minutes, then try again.');
  }
  var who = candidates_()[number] || null;
  // (a TEST number never opens with the shared password, or an applicant could use one to look at the questions first)
  var right = (who && who.password) || (test ? '' : settings_().password);
  if (!right || !req.password || !same_(plain_(req.password), plain_(right))) {
    cache.put('w:' + number, String(mine + 1), WRONG_WINDOW_S);
    cache.put('w:*', String(all + 1), WRONG_WINDOW_S);
    return fail_('password', 'That application number and password do not go together. Check both against your invitation email and try again.');
  }
  var rec = recordByNumber_(number);
  if (rec && rec.state !== 'going' && test) rec = null;
  // (a name that has nothing in common with the one we have: somebody else's number, or a slip)
  if (!nameFits_(name, rec ? rec.name : who && who.name)) {
    return fail_('name', 'That name does not go with that application number. Type your name as it is on your application.');
  }
  if (rec && rec.state === 'submitted') {
    return fail_('done', 'You’ve already submitted your answers, so the assessment cannot be opened again.', { submitted: rec.submitted });
  }
  if (!rec && !test) {
    var s = settings_(), now = Date.now();
    if (s.listedOnly && !who) return fail_('list', 'That application number is not on our list. Check it against your invitation email.');
    if (s.opens && now < s.opens) return fail_('early', 'The assessment is not open yet.', { opens: s.opens, closes: s.closes });
    if (s.closes && now > s.closes) return fail_('closed', 'The assessment has closed.', { closes: s.closes });
  }
  return { ok: true, number: number, who: who, rec: rec, test: test };
}

/** what the page needs to show the assessment. The page that asks (page: a word of its own) is now the one in use. */
function opened_(rec, again, page) {
  if (page) CacheService.getScriptCache().put('p:' + rec.code, line_(page, 40), 21600);
  var out = {
    ok: true, code: rec.code, token: rec.token, name: rec.name, number: rec.number, course: rec.course,
    started: rec.started, deadline: rec.deadline, minutes: rec.minutes, again: !!again, paper: publicPaper_(rec.code)
  };
  if (again && rec.fileId) {
    var data = readData_(rec.fileId);
    out.answers = (data && data.answers) || {};
    out.log = (data && data.log) || null;
  }
  return out;
}

/** has the assessment been opened on another computer since this page was? (Its answers may be older than the ones we have.) */
function moved_(rec, page) {
  var used = page ? CacheService.getScriptCache().get('p:' + rec.code) : null;
  return !!used && used !== line_(page, 40);
}
var MOVED = 'You’ve opened the assessment somewhere else since, so this page has stopped saving.';

/** do two names share a word (whatever their capitals, accents and order)? Yes, too, when there is nothing to compare. */
function nameFits_(typed, known) {
  var split = function (s) { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}]+/u).filter(function (w) { return w.length > 1; }); };
  var a = split(typed), b = split(known);
  return !a.length || !b.length || a.some(function (w) { return b.indexOf(w) >= 0; });
}

function receipt_(rec) {
  return { ok: true, submitted: rec.submitted, receipt: rec.code, name: rec.name };
}

function minutesFor_(who) {
  var P = paper_();
  var extra = who ? Math.max(0, Math.min(300, who.extra || 0)) : 0;
  return Math.ceil(P.minutes * (1 + extra / 100));
}

/* =====================================================================================================================
   The paper (the variable PAPER, in the file Paper)
   ===================================================================================================================== */
function paper_() {
  return typeof PAPER === 'undefined' ? null : PAPER;
}

/** the parts and their minutes: what an applicant sees before the clock starts */
function plan_() {
  var P = paper_();
  return {
    checkMinutes: P.checkMinutes || 0,
    parts: P.parts.map(function (p) {
      return { id: p.id, title: p.title, minutes: p.minutes, questions: p.questions.map(function (q) { return { id: q.id, type: q.type, marks: q.marks, minutes: q.minutes || 0 }; }) };
    })
  };
}

/** the paper as an applicant gets it: only the fields named here, so never an answer, a reason or a marking criterion;
    with each question's options in an order of the applicant's own */
function publicPaper_(code) {
  var P = paper_();
  var pick = function (o, keys) {
    var out = {};
    keys.forEach(function (k) { if (o[k] !== undefined) out[k] = o[k]; });
    return out;
  };
  return {
    id: P.id, title: P.title, minutes: P.minutes, checkMinutes: P.checkMinutes || 0,
    parts: P.parts.map(function (p) {
      var part = pick(p, ['id', 'title', 'minutes', 'passageTitle', 'passage']);
      part.questions = p.questions.map(function (q) {
        var o = pick(q, ['id', 'type', 'marks', 'minutes', 'title', 'text', 'marksNote', 'words', 'lines', 'boxes', 'boxLabel', 'firstBoxNote']);
        if (q.type === 'choice') {
          var options = q.options.map(function (x) { return { id: x.id, t: x.t }; });
          o.options = q.keepOrder ? options : shuffled_(options, code + '/' + q.id);
        }
        return o;
      });
      return part;
    })
  };
}

/** a list in an order that depends only on the seed (the same each time the applicant comes back) */
function shuffled_(list, seed) {
  var h = 2166136261;
  for (var i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  var next = function () {
    h = (h + 0x6d2b79f5) >>> 0;
    var t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  var out = list.slice();
  for (var k = out.length - 1; k > 0; k--) {
    var j = Math.floor(next() * (k + 1));
    var x = out[k];
    out[k] = out[j];
    out[j] = x;
  }
  return out;
}

/** every question, in order (with its part's id) */
function questions_() {
  var out = [];
  paper_().parts.forEach(function (p) { p.questions.forEach(function (q) { out.push({ part: p.id, q: q }); }); });
  return out;
}

/** what is wrong with the paper, if anything (setup() says) */
function paperProblems_() {
  var P = paper_();
  if (!P) return ['There is no paper. Add a second file called Paper to this project, and paste Paper.gs into it.'];
  var bad = [], ids = {}, minutes = P.checkMinutes || 0;
  if (!(P.minutes > 0)) bad.push('The paper has no minutes.');
  (P.parts || []).forEach(function (p) {
    minutes += p.minutes || 0;
    (p.questions || []).forEach(function (q) {
      if (!/^[A-Za-z0-9-]+$/.test(q.id || '')) bad.push('A question of part ' + p.id + ' has no id, or one with other characters than letters, digits and -.');
      if (ids[q.id]) bad.push('Two questions have the id ' + q.id + '.');
      ids[q.id] = true;
      if (q.type === 'choice') {
        var keys = (q.options || []).map(function (o) { return o.id; });
        if (keys.indexOf(q.answer) < 0) bad.push(q.id + ': the answer (' + q.answer + ') is not one of its options.');
        if (keys.some(function (k, i) { return keys.indexOf(k) !== i; })) bad.push(q.id + ': two options have the same id.');
      } else if (q.type !== 'text' && q.type !== 'list') bad.push(q.id + ': its type must be choice, text or list.');
    });
  });
  if (!Object.keys(ids).length) bad.push('The paper has no questions.');
  if (Math.abs(minutes - P.minutes) > 0.01) bad.push('The parts (with checkMinutes) add up to ' + minutes + ' minutes, not ' + P.minutes + '.');
  return bad;
}

/** the multiple-choice questions, marked → {score, max, right: {A1: true…}} */
function markChoices_(answers) {
  var out = { score: 0, max: 0, right: {} };
  questions_().forEach(function (x) {
    if (x.q.type !== 'choice') return;
    var a = answers[x.q.id] || {};
    out.max += x.q.marks || 1;
    out.right[x.q.id] = a.choice === x.q.answer;
    if (out.right[x.q.id]) out.score += x.q.marks || 1;
  });
  return out;
}

/* =====================================================================================================================
   An applicant's answers
   ===================================================================================================================== */
/** what is kept of an attempt: who, when, the answers (only those of the paper, each of the kind it should be) and the
    page's record of the applicant's activity */
function packed_(rec, req, now) {
  return {
    v: 1, code: rec.code, number: rec.number, name: rec.name, course: rec.course, paper: rec.paper,
    started: rec.started, deadline: rec.deadline, minutes: rec.minutes, saved: now,
    answers: cleanAnswers_(req.answers), log: cleanLog_(req.log)
  };
}

function cleanAnswers_(answers) {
  var out = {};
  if (!answers || typeof answers !== 'object') return out;
  questions_().forEach(function (x) {
    var q = x.q, a = answers[q.id];
    if (!a || typeof a !== 'object') return;
    var o = { at: Math.max(0, Math.floor(Number(a.at) || 0)) };
    if (a.flag) o.flag = true;
    if (q.type === 'choice') {
      o.choice = q.options.some(function (p) { return p.id === a.choice; }) ? a.choice : null;
    } else if (q.type === 'list') {
      o.items = (Array.isArray(a.items) ? a.items : []).slice(0, q.boxes || 4).map(function (s) { return prose_(s, 4000); });
    } else {
      o.text = prose_(a.text, 20000);
    }
    out[q.id] = o;
  });
  return out;
}

function cleanLog_(log) {
  if (!log || typeof log !== 'object') return {};
  var s = JSON.stringify(log);
  if (s.length <= 90000) return JSON.parse(s);
  var small = JSON.parse(s);
  small.events = (small.events || []).slice(-200);
  small.words = (small.words || []).slice(-300);
  s = JSON.stringify(small);
  return s.length <= 90000 ? small : {};
}

/** the text of a written answer ('' if there is none); a list's items are numbered, one to a line */
function answerText_(q, a) {
  if (!a) return '';
  if (q.type === 'list') {
    return (a.items || []).map(function (s, i) { return s.trim() ? (i + 1) + '. ' + s.trim().replace(/\s*\n\s*/g, ' ') : ''; }).filter(String).join('\n');
  }
  return String(a.text || '').trim();
}

function words_(s) {
  return (String(s || '').match(/\S+/g) || []).filter(function (w) { return /[\p{L}\p{N}]/u.test(w); }).length;
}

/** how many words are in an answer (the numbers that answerText_ puts before a list's items aren't counted) */
function answerWords_(q, a) {
  if (!a) return 0;
  return q.type === 'list' ? (a.items || []).reduce(function (n, s) { return n + words_(s); }, 0) : words_(a.text);
}

function allWords_(answers) {
  return questions_().reduce(function (n, x) { return n + (x.q.type === 'choice' ? 0 : answerWords_(x.q, answers[x.q.id])); }, 0);
}

/* the script's own note of how the answers grew (seconds since the start, words in all), at each save: kept for a few
   hours beside the page's own record */
function trail_(rec, now, answers) {
  try {
    var cache = CacheService.getScriptCache();
    var t = cache.get('t:' + rec.code) || '';
    cache.put('t:' + rec.code, (t + Math.round((now - rec.started) / 1000) + ':' + allWords_(answers) + ' ').slice(-20000), 21600);
  } catch (err) {
    console.error(err);
  }
}
function trailOf_(rec) {
  return (CacheService.getScriptCache().get('t:' + rec.code) || '').trim().split(' ').filter(String).map(function (x) { return x.split(':').map(Number); });
}

function readData_(id) {
  try {
    return JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString());
  } catch (err) {
    console.error(err);
    return null;
  }
}

/* =====================================================================================================================
   What comes out: the script for the markers, the activity report, and the lines of the register and the marking sheet
   ===================================================================================================================== */
/** makes an attempt's documents and lines (each once, even if it is asked twice). Call it with the script's lock held. */
function deliver_(rec, data) {
  var done = rec.done || (rec.done = {});
  var now = rec.submitted ? new Date(rec.submitted) : null;
  if (rec.again && !done.again) {
    // submitted after the last saved copy had gone to the markers: theirs is replaced only if the answers changed
    var before = rec.fileId ? readData_(rec.fileId) : null;
    if (before && written_(before.answers) !== written_(data.answers)) {
      done.script = done.marking = done.activity = null;
      rec.note = 'Submitted after the last saved copy had gone to the markers, and the answers had changed. Both copies are in the folder.';
    }
    done.again = true;
  }
  if (!done.script) {
    done.script = DriveApp.getFolderById(prop_('MARKERS_ID')).createFile(scriptDocument_(rec, data)).getUrl();
    keep_(rec);
  }
  if (!done.activity) {
    done.activity = DriveApp.getFolderById(prop_('ACTIVITY_ID')).createFile(activityDocument_(rec, data)).getUrl();
    keep_(rec);
  }
  if (!done.marking) {
    markingLines_(rec, data, done.script);
    done.marking = true;
    keep_(rec);
  }
  registerLine_(rec, data);
  rec.listed = true;
  rec.waiting = undefined;
  keep_(rec);
}

function written_(answers) {
  return JSON.stringify(questions_().map(function (x) {
    var a = (answers || {})[x.q.id] || {};
    return x.q.type === 'choice' ? a.choice || null : answerText_(x.q, a);
  }));
}

function status_(rec) {
  if (rec.test && rec.state !== 'going') return rec.state === 'submitted' ? 'Test: submitted' : 'Test: not submitted';
  if (rec.state === 'submitted') return rec.submitted > rec.deadline + LATE_AFTER_MIN * 60000 ? 'Submitted late' : 'Submitted';
  if (rec.state === 'closed') return 'Not submitted: the last saved copy was used';
  return rec.test ? 'Test: in progress' : 'In progress';
}

/** the written answers, with the applicant's code and no name */
function scriptDocument_(rec, data) {
  var P = paper_();
  var blocks = [{ style: 'Title', text: rec.code }, { style: 'Meta', text: P.title + ' (' + P.id + '). Written answers, without the applicant’s name.' }];
  if (rec.state !== 'submitted') blocks.push({ style: 'Meta', text: 'The time ran out before these answers were submitted. This is the last copy that was saved.' });
  questions_().forEach(function (x) {
    var q = x.q;
    if (q.type === 'choice') return;
    var a = data.answers[q.id] || {}, n = answerWords_(q, a), text = answerText_(q, a);
    var max = q.words ? (q.type === 'list' ? q.words * (q.boxes || 4) : q.words) : 0;
    blocks.push({ style: 'Heading1', text: q.id + '. ' + q.title });
    if (!text) blocks.push({ style: 'Meta', text: 'No answer.' });
    text.split(/\n+/).forEach(function (line) { if (line.trim()) blocks.push({ text: line.trim() }); });
    if (text) blocks.push({ style: 'Meta', text: n + (n === 1 ? ' word' : ' words') + (max ? ' (the limit is ' + max + ')' : '') });
  });
  return docx_(rec.code + (rec.again && rec.note ? ' (submitted later)' : '') + '.docx', blocks);
}

/** the numbers behind the register's line: minutes, words, times away… */
function summary_(rec, data) {
  var log = (data && data.log) || {}, q = log.q || {}, away = log.away || {}, paste = log.paste || {};
  var num = function (v) { return Math.max(0, Number(v) || 0); };
  var s = { questions: {}, parts: {} };
  questions_().forEach(function (x) {
    var l = q[x.q.id] || {}, a = data.answers[x.q.id] || {};
    var typing = num(l.typing), added = num(l.added), w = x.q.type === 'choice' ? 0 : answerWords_(x.q, a);
    var o = {
      view: num(l.view), typing: typing, words: w, added: added, removed: num(l.removed), inside: num(l.inside),
      pauses: num(l.pauses), first: l.first == null ? null : num(l.first), last: l.last == null ? null : num(l.last),
      pace: typing >= 20 && w ? Math.round(w / (typing / 60)) : null,
      corrections: added ? Math.round(100 * num(l.removed) / added) : null
    };
    s.questions[x.q.id] = o;
    s.parts[x.part] = (s.parts[x.part] || 0) + o.view;
  });
  s.awayTimes = num(away.n);
  s.awaySeconds = num(away.s);
  s.awayLongest = num(away.longest);
  s.pastes = num(paste.n);
  s.pasteLongest = num(paste.longest);
  s.blocks = num((log.block || {}).n);
  s.blockLongest = num((log.block || {}).longest);
  s.copies = num(log.copy);
  s.resumed = num(log.resumed);
  s.offline = num(log.offline);
  var end = rec.submitted || (data && data.saved) || rec.deadline;
  s.used = Math.max(0, Math.min(rec.minutes + 60, (end - rec.started) / 60000));
  return s;
}

/** Things in the record that a person may want to look at. They are prompts, not proof. From what point they are mentioned
    is set in the paper (look), which is private, because this file is public: what isn't set there isn't mentioned. */
function worthALook_(rec, data, s, marks) {
  var out = [], L = paper_().look || {};
  var from = function (v, k) { return L[k] != null && v >= L[k]; };
  var mins = function (sec) { return sec < 90 ? Math.round(sec) + ' s' : (Math.round(sec / 6) / 10) + ' min'; };
  if (from(s.awayTimes, 'awayTimes') || from(s.awaySeconds, 'awaySeconds') || from(s.awayLongest, 'awayLongest')) {
    out.push('Left the page ' + s.awayTimes + (s.awayTimes === 1 ? ' time' : ' times') + ', for ' + mins(s.awaySeconds) + ' in all (longest ' + mins(s.awayLongest) + ').');
  }
  if (s.pastes) out.push('Tried to paste text from outside ' + s.pastes + (s.pastes === 1 ? ' time' : ' times') + ' (longest ' + s.pasteLongest + ' characters). It was refused.');
  if (s.blocks) out.push('A block of text arrived at once, not typed, ' + s.blocks + (s.blocks === 1 ? ' time' : ' times') + ' (longest ' + s.blockLongest + ' characters). It was refused.');
  var a = 0;
  questions_().forEach(function (x) { if (x.q.type === 'choice') a += s.questions[x.q.id].view; });
  if (marks.max && from(marks.score / marks.max, 'choiceShare') && a < (L.choiceSeconds || 0) * Object.keys(marks.right).length) {
    out.push('Multiple choice: ' + marks.score + ' of ' + marks.max + ' right in ' + mins(a) + '.');
  }
  questions_().forEach(function (x) {
    var o = s.questions[x.q.id];
    if (x.q.type === 'choice' || !from(o.words, 'words')) return;
    if (o.pace && from(o.pace, 'pace') && o.corrections !== null && o.corrections <= (L.corrections || 0) && o.inside <= (L.inside || 0)) {
      out.push(x.q.id + ': ' + o.words + ' words typed straight through at ' + o.pace + ' words a minute, with almost no corrections.');
    }
    if (o.added && o.words * 3 > o.added) out.push(x.q.id + ': there are more words than the typing recorded for them.');
  });
  if (rec.state === 'submitted' && rec.submitted > rec.deadline + LATE_AFTER_MIN * 60000) {
    out.push('Submitted ' + Math.round((rec.submitted - rec.deadline) / 60000) + ' minutes after the time was up.');
  }
  // (what the script had by the deadline, against what was submitted after it)
  var trail = (data && data.trail) || [];
  if (rec.state === 'submitted' && rec.submitted > rec.deadline + SAVE_GRACE_S * 1000 && trail.length) {
    var last = trail[trail.length - 1][1], now = allWords_(data.answers);
    if (now > last + 25) out.push('Submitted with ' + (now - last) + ' more words than the last copy saved in time.');
  }
  if (s.resumed >= 2) out.push('The page was opened again ' + s.resumed + ' times.');
  if (rec.note) out.push(rec.note);
  return out;
}

var COURSE_COLUMNS = ['Code', 'Application number', 'Name', 'Course', 'Status', 'Started', 'Finished', 'Minutes allowed', 'Minutes used'];
function registerHeadings_() {
  var P = paper_(), h = COURSE_COLUMNS.slice();
  h.push('Multiple choice (out of ' + markChoices_({}).max + ')');
  P.parts.forEach(function (p) {
    if (p.questions.every(function (q) { return q.type === 'choice'; })) h.push('Part ' + p.id + ' minutes');
    else p.questions.forEach(function (q) { h.push(q.id + ' minutes'); });
  });
  questions_().forEach(function (x) { if (x.q.type !== 'choice') h.push(x.q.id + ' words'); });
  return h.concat(['Times away', 'Minutes away', 'Pastes refused', 'Worth a look', 'How the writing grew', 'Script', 'Activity report']);
}

/** an attempt's line in the register: added when it starts (data: null), filled in when it ends */
function registerLine_(rec, data) {
  var sheet = SpreadsheetApp.openById(prop_('REGISTER_ID')).getSheetByName('Register');
  var line = [rec.code, cell_(rec.number), cell_(rec.name), cell_(rec.course), status_(rec), new Date(rec.started), rec.submitted ? new Date(rec.submitted) : '', rec.minutes];
  if (data) {
    var P = paper_(), s = summary_(rec, data), marks = markChoices_(data.answers), one = function (v) { return Math.round(v * 10) / 10; };
    line.push(one(s.used), marks.score);
    P.parts.forEach(function (p) {
      if (p.questions.every(function (q) { return q.type === 'choice'; })) line.push(one((s.parts[p.id] || 0) / 60));
      else p.questions.forEach(function (q) { line.push(one(s.questions[q.id].view / 60)); });
    });
    questions_().forEach(function (x) { if (x.q.type !== 'choice') line.push(s.questions[x.q.id].words); });
    line.push(s.awayTimes, one(s.awaySeconds / 60), s.pastes, cell_(worthALook_(rec, data, s, marks).join('\n')), growth_(rec, data),
      link_(rec.done && rec.done.script, 'Open'), link_(rec.done && rec.done.activity, 'Open'));
  }
  var width = registerHeadings_().length;
  while (line.length < width) line.push('');
  sheet.getRange(rowOf_(sheet, rec.code) || newRow_(sheet), 1, 1, width).setValues([line]);
}

/** the words in all the written answers at each minute, as a small line chart in a cell */
function growth_(rec, data) {
  var m = wordsByMinute_(rec, data);
  return m.length > 1 && m[m.length - 1] > 0 ? '=SPARKLINE({' + m.join(',') + '},{"charttype","line";"ymin",0})' : '';
}
function wordsByMinute_(rec, data) {
  var list = ((data && data.log && data.log.words) || []).filter(function (x) { return Array.isArray(x) && x.length >= 3; });
  var now = {}, out = [], k = 0;
  var end = Math.min(rec.minutes + 1, Math.ceil(list.length ? (Number(list[list.length - 1][0]) || 0) / 60 : 0));
  for (var m = 0; m <= end; m++) {
    while (k < list.length && Number(list[k][0]) <= m * 60) {
      now[String(list[k][1])] = Math.max(0, Math.floor(Number(list[k][2]) || 0));
      k++;
    }
    out.push(Object.keys(now).reduce(function (n, q) { return n + now[q]; }, 0));
  }
  return out;
}

/** the activity report: what the page recorded, in words (for you, not for the markers) */
function activityDocument_(rec, data) {
  var s = summary_(rec, data), marks = markChoices_(data.answers), log = data.log || {};
  var clock = function (t) { t = Math.max(0, Math.round(Number(t) || 0)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); };
  var when = function (ms) { return ms ? Utilities.formatDate(new Date(ms), ZONE, 'd MMMM yyyy, HH:mm:ss') : 'not submitted'; };
  var b = [
    { style: 'Title', text: 'Activity report: ' + rec.code },
    { style: 'Meta', text: rec.name + ', application number ' + rec.number + (rec.course ? ', ' + rec.course : '') + '. Keep this away from the markers.' },
    { text: 'Started: ' + when(rec.started) + '. Submitted: ' + when(rec.submitted) + '. Minutes allowed: ' + rec.minutes + '. Minutes used: ' + (Math.round(s.used * 10) / 10) + '.' },
    { text: 'This record shows how the applicant worked. It cannot show why. A pause, a look away or fast typing has many innocent explanations, so use it to decide whether to ask a question, and never as proof by itself.' }
  ];
  var look = worthALook_(rec, data, s, marks);
  b.push({ style: 'Heading1', text: 'Worth a look' });
  if (!look.length) b.push({ text: 'Nothing stands out.' });
  look.forEach(function (x) { b.push({ text: '• ' + x }); });

  b.push({ style: 'Heading1', text: 'Question by question' });
  b.push({ table: [['Question', 'On screen', 'Typing', 'Words', 'Words a minute while typing', 'Deleted, as a share of typed', 'Changes inside the text', 'Pauses over 10 s']].concat(questions_().map(function (x) {
    var o = s.questions[x.q.id], c = x.q.type === 'choice';
    return [x.q.id + (c ? (marks.right[x.q.id] ? ' (right)' : ' (not right)') : ''), clock(o.view), c ? '' : clock(o.typing), c ? '' : o.words, o.pace == null ? '' : o.pace, o.corrections == null ? '' : o.corrections + '%', c ? '' : o.inside, c ? '' : o.pauses];
  })) });
  b.push({ style: 'Meta', text: 'Times are minutes:seconds. Typing counts the time between keystrokes that are less than five seconds apart.' });

  var said = { away: 'left the page for', paste: 'tried to paste', drop: 'tried to drop in', block: 'a block of text arrived at once, refused:', copy: 'tried to copy the question', nav: 'went to', resume: 'opened the page again', offline: 'lost the connection', online: 'the connection came back', time: 'the time ran out', submit: 'went to submit', tab: 'opened the assessment in a second tab' };
  b.push({ style: 'Heading1', text: 'What happened, in order' });
  var rows = [['Time', 'Question', 'What']];
  ((log.events || [])).slice(0, 400).forEach(function (e) {
    if (!Array.isArray(e) || !Object.prototype.hasOwnProperty.call(said, e[1])) return;
    var what = said[e[1]];
    if (e[1] === 'away') what += ' ' + clock(e[3]);
    else if (e[1] === 'nav') what += ' ' + line_(e[3], 20);
    else if (e[1] === 'paste' || e[1] === 'drop' || e[1] === 'block') what += ' ' + Math.max(0, Math.floor(Number(e[3]) || 0)) + ' characters';
    rows.push([clock(e[0]), line_(e[2], 20), what]);
  });
  b.push(rows.length > 1 ? { table: rows } : { text: 'Nothing was recorded.' });

  var m = wordsByMinute_(rec, data);
  b.push({ style: 'Heading1', text: 'Words written, minute by minute' });
  b.push({ text: m.length > 1 ? m.map(function (n, i) { return i + ' min: ' + n; }).join(', ') + '.' : 'No writing was recorded.' });
  if (data.trail && data.trail.length) {
    b.push({ text: 'The script’s own note of the copies it was sent (minutes:seconds, words): ' + data.trail.map(function (x) { return clock(x[0]) + ', ' + x[1]; }).join('; ') + '.' });
  }
  if (log.agent) b.push({ style: 'Meta', text: 'Browser: ' + line_(log.agent, 300) });
  return docx_(rec.code + ' activity' + (rec.again && rec.note ? ' (submitted later)' : '') + '.docx', b);
}

/** a script's lines in the marking sheet: its answers, and a line for each marker to fill in */
function markingLines_(rec, data, url) {
  var book = SpreadsheetApp.openById(prop_('MARKING_ID'));
  var code = rec.code + (rec.again && rec.note ? ' (submitted later)' : '');
  var open = questions_().filter(function (x) { return x.q.type !== 'choice'; });
  var answers = book.getSheetByName('Answers');
  var row = newRow_(answers);
  answers.getRange(row, 1, 1, open.length + 2).setValues([[code, link_(url, 'Open')].concat(open.map(function (x) { return cell_(answerText_(x.q, data.answers[x.q.id])) || '(no answer)'; }))]);
  answers.getRange(row, 1, 1, open.length + 2).setVerticalAlignment('top').setWrap(true);
  var C = paper_().criteria || [];
  for (var m = 1; m <= MARKERS; m++) {
    var sheet = book.getSheetByName('Marker ' + m);
    var r = newRow_(sheet), first = column_(3), last = column_(2 + C.length);
    sheet.getRange(r, 1, 1, C.length + 4).setValues([[code, link_(url, 'Open')].concat(C.map(function () { return ''; }),
      ['=IF(COUNT(' + first + r + ':' + last + r + ')=' + C.length + ',SUM(' + first + r + ':' + last + r + '),"")', ''])]);
    C.forEach(function (c, i) {
      sheet.getRange(r, 3 + i).setDataValidation(SpreadsheetApp.newDataValidation().requireNumberBetween(0, c.max).setAllowInvalid(false).setHelpText('A number from 0 to ' + c.max + '.').build());
    });
  }
}

/* =====================================================================================================================
   Looking after it: setup, the ten-minute tidy-up, the results, and a new round
   ===================================================================================================================== */
/** run this once, from the editor (and again after changing the paper): it makes whatever isn't there yet */
function setup() {
  var bad = paperProblems_();
  if (bad.length) {
    console.log('The paper needs attention before anything else:\n- ' + bad.join('\n- '));
    return;
  }
  var root = prop_('FOLDER_ID') ? DriveApp.getFolderById(prop_('FOLDER_ID')) : DriveApp.createFolder(FOLDER);
  set_('FOLDER_ID', root.getId());
  var sub = function (key, name) {
    if (!prop_(key)) set_(key, root.createFolder(name).getId());
    return DriveApp.getFolderById(prop_(key));
  };
  var forMarkers = sub('MARKERS_ID', MARKERS_FOLDER);
  sub('ACTIVITY_ID', ACTIVITY_FOLDER);
  sub('DATA_ID', DATA_FOLDER);
  if (!prop_('REGISTER_ID')) set_('REGISTER_ID', makeRegister_(root));
  if (!prop_('MARKING_ID')) set_('MARKING_ID', makeMarking_(forMarkers));
  if (!headingsFit_()) {
    console.log('The paper’s questions or criteria have changed since the register and the marking sheet were made, and there are already attempts in them. Run startNewRound, then setup again, to have new ones.');
  }
  try {
    var there = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'tidyUp'; });
    if (!there) ScriptApp.newTrigger('tidyUp').timeBased().everyMinutes(10).create();
  } catch (err) {
    console.log('The ten-minute tidy-up could not be switched on (' + err + '). Run tidyUp yourself after the assessment.');
  }
  var P = paper_(), marks = questions_().reduce(function (n, x) { return n + (x.q.marks || 0); }, 0);
  console.log('The paper is ' + P.id + ': ' + questions_().length + ' questions, ' + marks + ' marks, ' + P.minutes + ' minutes.');
  console.log('The folder: ' + root.getUrl());
  console.log('The register: ' + DriveApp.getFileById(prop_('REGISTER_ID')).getUrl());
  console.log('The folder to share with the markers: ' + forMarkers.getUrl());
  CacheService.getScriptCache().removeAll(['settings', 'candidates']);
  var s = settings_(), c = candidates_();
  if (!s.password) console.log('Now open the register, and type a password on its Settings tab.');
  if (s.listedOnly && !Object.keys(c).some(function (n) { return !TEST.test(n); })) console.log('List the applicants on the Candidates tab of the register before the day: only they can start.');
  if (ready_()) console.log('Applicants can start (between the opening and closing times on the Settings tab), once the project is deployed as a web app (see README.md).');
}

function makeRegister_(folder) {
  var book = SpreadsheetApp.create(REGISTER);
  book.setSpreadsheetLocale('en_GB');
  book.setSpreadsheetTimeZone(ZONE);
  var sheet = book.getSheets()[0].setName('Register'), head = registerHeadings_();
  heading_(sheet, head);
  sheet.getRange(1, 6, sheet.getMaxRows(), 2).setNumberFormat('d mmm yyyy hh:mm:ss');
  sheet.setColumnWidth(head.indexOf('Worth a look') + 1, 420).setColumnWidth(head.indexOf('How the writing grew') + 1, 180);
  sheet.setFrozenColumns(3);

  var c = book.insertSheet('Candidates');
  heading_(c, ['Application number', 'Name', 'Extra time (%)', 'Own password', 'Notes']);
  c.getRange(1, 1, c.getMaxRows(), 1).setNumberFormat('@');
  c.getRange(1, 4, c.getMaxRows(), 1).setNumberFormat('@');
  c.getRange(2, 1, 1, 5).setValues([['TEST1', '', '', ownPassword_(), 'For you, to try the whole assessment at any time, as often as you like. Keep this number and its password to yourself.']]);
  c.getRange(1, 1).setNote('List every applicant here. Nobody else can start (unless you change that on the Settings tab).');
  c.getRange(1, 2).setNote('If there is a name here, the applicant has to type one that shares a word with it.');
  c.getRange(1, 3).setNote('25 gives a quarter more time.');
  c.getRange(1, 4).setNote('Leave this empty for the shared password. An applicant with a password here must use it, and not the shared one.');
  c.setColumnWidth(1, 160).setColumnWidth(2, 220).setColumnWidth(4, 200).setColumnWidth(5, 300);

  var s = book.insertSheet('Settings');
  heading_(s, ['Setting', 'Value', 'What it does']);
  s.getRange(2, 2).setNumberFormat('@');
  s.getRange(2, 1, 4, 3).setValues([
    ['Password', '', 'Applicants type this to open the assessment, and again to submit. Three or four unrelated words make a good one. Capitals and extra spaces do not matter. While this is empty, only applicants with a password of their own (on the Candidates tab) can start.'],
    ['Opens', '', 'Applicants can start from this date and time (London time), for example 18/01/2027 09:00. Empty: they can start now.'],
    ['Closes', '', 'Nobody can start after this date and time. Anyone who has started by then keeps all their time. Empty: there is no end.'],
    ['Only people on the Candidates tab', 'Yes', 'Yes: only the application numbers on the Candidates tab can start. No: anyone with the password can start, under any number, so an applicant could look at the questions under a made-up number first.']
  ]);
  s.getRange(3, 2, 2, 1).setNumberFormat('dd/mm/yyyy hh:mm').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText('A date and time, for example 18/01/2027 09:00.').build());
  s.getRange(5, 2).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['No', 'Yes'], true).setAllowInvalid(false).build());
  s.setColumnWidth(1, 240).setColumnWidth(2, 260).setColumnWidth(3, 620);

  var r = book.insertSheet('Results');
  heading_(r, resultsHeadings_());
  r.setColumnWidth(3, 200).setColumnWidth(resultsHeadings_().length, 420);
  DriveApp.getFileById(book.getId()).moveTo(folder);
  return book.getId();
}

function makeMarking_(folder) {
  var book = SpreadsheetApp.create(MARKING);
  book.setSpreadsheetLocale('en_GB');
  book.setSpreadsheetTimeZone(ZONE);
  var answers = book.getSheets()[0].setName('Answers');
  heading_(answers, answersHeadings_());
  for (var i = 3; i <= answersHeadings_().length; i++) answers.setColumnWidth(i, 520);
  answers.setFrozenColumns(1);
  for (var m = 1; m <= MARKERS; m++) {
    var sheet = book.insertSheet('Marker ' + m);
    heading_(sheet, markerHeadings_());
    sheet.setColumnWidth(markerHeadings_().length, 420);
    sheet.setFrozenColumns(1);
  }
  DriveApp.getFileById(book.getId()).moveTo(folder);
  return book.getId();
}

function answersHeadings_() {
  return ['Code', 'Script'].concat(questions_().filter(function (x) { return x.q.type !== 'choice'; }).map(function (x) { return x.q.id + '. ' + x.q.title; }));
}
function markerHeadings_() {
  var C = paper_().criteria || [], total = C.reduce(function (n, c) { return n + c.max; }, 0);
  return ['Code', 'Script'].concat(C.map(function (c) { return c.question + ': ' + c.label + ' (0 to ' + c.max + ')'; }), ['Total (out of ' + total + ')', 'Comments']);
}

/** are the sheets' headings those of the paper? If not, and nobody has started, they are written again. */
function headingsFit_() {
  var register = SpreadsheetApp.openById(prop_('REGISTER_ID')), marking = SpreadsheetApp.openById(prop_('MARKING_ID'));
  var sheets = [[register.getSheetByName('Register'), registerHeadings_()], [register.getSheetByName('Results'), resultsHeadings_()], [marking.getSheetByName('Answers'), answersHeadings_()]];
  for (var m = 1; m <= MARKERS; m++) sheets.push([marking.getSheetByName('Marker ' + m) || marking.insertSheet('Marker ' + m), markerHeadings_()]);
  var wrong = sheets.filter(function (x) {
    var n = x[0].getLastColumn();
    return n !== x[1].length || x[0].getRange(1, 1, 1, n).getValues()[0].join('|') !== x[1].join('|');
  });
  if (!wrong.length) return true;
  if (sheets[0][0].getLastRow() > 1) return false;
  wrong.forEach(function (x) {
    if (x[0].getLastRow()) x[0].getRange(1, 1, 1, Math.max(1, x[0].getLastColumn())).clearContent();
    heading_(x[0], x[1]);
  });
  return true;
}

function heading_(sheet, titles) {
  var more = titles.length - sheet.getMaxColumns(); // (a new sheet has 26 columns)
  if (more > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), more);
  sheet.getRange(1, 1, 1, titles.length).setValues([titles]).setFontWeight('bold').setWrap(true).setVerticalAlignment('top').setBackground('#dfe8e5');
  sheet.setFrozenRows(1);
}

/** every ten minutes: finishes what was left unfinished, takes in attempts that ran out of time without being submitted,
    and works out the results from the markers' marks */
function tidyUp() {
  if (!ready_()) return;
  var began = Date.now(), all = props_().getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('a:') !== 0 || Date.now() - began > 240000) return;
    var rec;
    try {
      rec = JSON.parse(all[k]);
    } catch (err) {
      return;
    }
    var over = rec.state === 'going' && Date.now() > rec.deadline + CLOSE_AFTER_MIN * 60000;
    if (!over && !rec.waiting && rec.listed !== false) return;
    try {
      tryLocked_(20000, function () {
        rec = record_(rec.code, true); // (it may have changed since: submitted just now, say)
        if (rec.state === 'going' && Date.now() <= rec.deadline + CLOSE_AFTER_MIN * 60000) {
          registerLine_(rec, null);
          rec.listed = true;
          return keep_(rec);
        }
        var data = readData_(rec.finalId || rec.fileId);
        if (!data) return;
        if (rec.state === 'going') {
          rec.state = 'closed';
          data.trail = trailOf_(rec);
        }
        deliver_(rec, data);
      });
    } catch (err) {
      console.error(rec.code + ': ' + (err && err.stack ? err.stack : err));
    }
  });
  try {
    updateResults_();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
  }
}

function resultsHeadings_() {
  var C = paper_().criteria || [], open = C.reduce(function (n, c) { return n + c.max; }, 0), choice = markChoices_({}).max;
  var h = ['Code', 'Application number', 'Name', 'Course', 'Multiple choice (out of ' + choice + ')'];
  for (var m = 1; m <= MARKERS; m++) h.push('Marker ' + m + ' (out of ' + open + ')');
  return h.concat(['Average (out of ' + open + ')', 'Total (out of ' + (open + choice) + ')', 'To settle']);
}

/** the markers' marks, put together with the names, in the register's Results tab */
function updateResults_() {
  var book = SpreadsheetApp.openById(prop_('REGISTER_ID'));
  var out = book.getSheetByName('Results'), C = paper_().criteria || [];
  var reg = values_(book.getSheetByName('Register'), COURSE_COLUMNS.length + 1);
  var marking = SpreadsheetApp.openById(prop_('MARKING_ID'));
  var tabs = [];
  for (var m = 1; m <= MARKERS; m++) {
    var by = {};
    values_(marking.getSheetByName('Marker ' + m), C.length + 2).forEach(function (r) {
      var marks = C.map(function (c, i) { var v = r[2 + i]; return v === '' || v === null || isNaN(Number(v)) ? null : Number(v); });
      by[String(r[0])] = { marks: marks, done: marks.every(function (v) { return v !== null; }), total: marks.reduce(function (n, v) { return n + (v || 0); }, 0) };
    });
    tabs.push(by);
  }
  var rows = reg.filter(function (r) { return r[0] && !/progress/i.test(String(r[4])); }).map(function (r) {
    var code = String(r[0]);
    var ms = tabs.map(function (by) { return by[code + ' (submitted later)'] || by[code] || { marks: [], done: false }; });
    var done = ms.filter(function (x) { return x.done; });
    var line = [code, cell_(r[1]), cell_(r[2]), cell_(r[3]), r[COURSE_COLUMNS.length]];
    ms.forEach(function (x) { line.push(x.done ? x.total : ''); });
    if (done.length < MARKERS) return line.concat(['', '', done.length || ms.some(function (x) { return x.marks.some(function (v) { return v !== null; }); }) ? 'Still being marked' : 'Not marked yet']);
    var mean = done.reduce(function (n, x) { return n + x.total; }, 0) / done.length;
    var apart = C.filter(function (c, i) {
      var v = done.map(function (x) { return x.marks[i]; });
      return Math.max.apply(null, v) - Math.min.apply(null, v) >= 2;
    }).map(function (c) { return c.question + ' ' + c.label; });
    return line.concat([mean, mean + Number(r[COURSE_COLUMNS.length] || 0), apart.length ? 'The markers are two or more marks apart on: ' + apart.join(', ') + '.' : '']);
  });
  var width = resultsHeadings_().length;
  if (out.getLastRow() > 1) out.getRange(2, 1, out.getLastRow() - 1, width).clearContent();
  if (rows.length) out.getRange(2, 1, rows.length, width).setValues(rows);
}

/** gives everyone on the Candidates tab who hasn't one a password of their own (you then put each in that applicant's
    invitation): the safest way, because a password that is passed on opens nobody else's assessment */
function makePasswords() {
  var sheet = SpreadsheetApp.openById(prop_('REGISTER_ID')).getSheetByName('Candidates'), n = 0;
  values_(sheet, 4).forEach(function (r, i) {
    if (!number_(r[0]) || String(r[3]).trim()) return;
    sheet.getRange(i + 2, 4).setValue(ownPassword_());
    n++;
  });
  CacheService.getScriptCache().remove('candidates');
  console.log(n + ' passwords were made. They are on the Candidates tab of the register.');
}

/** a password like abc-def-ghj */
function ownPassword_() {
  return random_(9).toLowerCase().replace(/(...)(?=.)/g, '$1-');
}

/** another year: forgets who has taken the assessment, and the folder and sheets of this round (which stay in your Drive) */
function startNewRound() {
  var p = props_(), n = 0;
  Object.keys(p.getProperties()).forEach(function (k) {
    if (!/^[an]:/.test(k)) return;
    p.deleteProperty(k);
    if (k.charAt(0) === 'a') n++;
  });
  ['FOLDER_ID', 'MARKERS_ID', 'ACTIVITY_ID', 'DATA_ID', 'REGISTER_ID', 'MARKING_ID'].forEach(function (k) { p.deleteProperty(k); });
  CacheService.getScriptCache().removeAll(['settings', 'candidates']);
  console.log('Ready for a new round. ' + n + ' attempts of the last round were forgotten here; their files are still in your Drive. Now change the paper, run setup(), type a new password on the new register’s Settings tab, and deploy a new version.');
}

/* =====================================================================================================================
   The settings and the list of candidates (tabs of the register)
   ===================================================================================================================== */
/** has setup() been run? (That's enough for a TEST number.) */
function made_() {
  return !!(prop_('REGISTER_ID') && prop_('DATA_ID') && paper_());
}

/** could an applicant start? There has to be a password (the shared one, or somebody's own) and somebody who may use it. */
function ready_() {
  if (!made_()) return false;
  var s = settings_(), c = candidates_();
  var listed = Object.keys(c).filter(function (n) { return !TEST.test(n); });
  if (s.listedOnly && !listed.length) return false;
  return !!s.password || listed.some(function (n) { return !!c[n].password; });
}

/** {password, opens, closes (milliseconds, or null), listedOnly}, kept for a minute */
function settings_() {
  return cached_('settings', function () {
    var v = {};
    values_(SpreadsheetApp.openById(prop_('REGISTER_ID')).getSheetByName('Settings'), 2).forEach(function (r) { v[String(r[0]).trim()] = r[1]; });
    var time = function (d) { return d && typeof d.getTime === 'function' && !isNaN(d.getTime()) ? d.getTime() : null; };
    return { password: String(v.Password == null ? '' : v.Password).trim(), opens: time(v.Opens), closes: time(v.Closes), listedOnly: /^y/i.test(String(v['Only people on the Candidates tab'] || '')) };
  });
}

/** the Candidates tab: {number: {name, extra, password}}, kept for a minute */
function candidates_() {
  return cached_('candidates', function () {
    var out = {};
    values_(SpreadsheetApp.openById(prop_('REGISTER_ID')).getSheetByName('Candidates'), 4).forEach(function (r) {
      var number = number_(r[0]);
      if (!number) return;
      var extra = Number(String(r[2]).replace('%', '')) || 0;
      if (extra > 0 && extra <= 3) extra *= 100; // (typed as 25%, which the sheet keeps as 0.25)
      out[number] = { name: line_(r[1], 80), extra: extra, password: String(r[3] == null ? '' : r[3]).trim() };
    });
    return out;
  });
}

function cached_(key, make) {
  var cache = CacheService.getScriptCache(), v = cache.get(key);
  if (v) return JSON.parse(v);
  var fresh = make(), s = JSON.stringify(fresh);
  if (s.length < 90000) cache.put(key, s, 60);
  return fresh;
}

/* =====================================================================================================================
   The record of each attempt, in the Script properties ('a:<code>' → the record, 'n:<application number>' → the code)
   ===================================================================================================================== */
function keep_(rec) {
  var s = JSON.stringify(rec);
  props_().setProperty('a:' + rec.code, s);
  CacheService.getScriptCache().put('a:' + rec.code, s, 21600);
}
function record_(code, fresh) {
  var s = fresh ? null : CacheService.getScriptCache().get('a:' + code);
  if (!s) {
    s = props_().getProperty('a:' + code);
    if (s) CacheService.getScriptCache().put('a:' + code, s, 21600);
  }
  return s ? JSON.parse(s) : null;
}
function recordByNumber_(number) {
  var code = props_().getProperty('n:' + number);
  return code ? record_(code) : null;
}
/** the attempt that a page's request belongs to: its code, and the token that only that page was given */
function recordOf_(req) {
  var code = String(req.code || '');
  if (!/^[A-Z0-9-]{4,20}$/.test(code)) return null;
  var rec = record_(code);
  return rec && rec.token && typeof req.token === 'string' && same_(req.token, rec.token) ? rec : null;
}
function newCode_(test) {
  for (var tries = 0; tries < 50; tries++) {
    var code = (test ? 'TEST-' : 'GM-') + random_(4);
    if (!props_().getProperty('a:' + code)) return code;
  }
  throw new Error('No free code was found.');
}

/* =====================================================================================================================
   A small writer of Word documents
   ===================================================================================================================== */
/** blocks: {style: 'Title' | 'Heading1' | 'Meta' | none, text}, or {table: [[…], …]} with a row of headings first */
function docx_(name, blocks) {
  var W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  var HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  var run = function (text, bold) {
    return '<w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') + '<w:t xml:space="preserve">' + xml_(text) + '</w:t></w:r>';
  };
  var body = blocks.map(function (b) {
    if (!b.table) return '<w:p>' + (b.style ? '<w:pPr><w:pStyle w:val="' + b.style + '"/></w:pPr>' : '') + run(b.text) + '</w:p>';
    var cols = b.table[0].length, width = Math.floor(9638 / cols);
    var line = function (side) { return '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="9AA9A4"/>'; };
    return '<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('') +
      '</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
      b.table[0].map(function () { return '<w:gridCol w:w="' + width + '"/>'; }).join('') + '</w:tblGrid>' +
      b.table.map(function (r, i) {
        return '<w:tr>' + (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') + r.map(function (c) {
          return '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="Cell"/></w:pPr>' + run(c, !i) + '</w:p></w:tc>';
        }).join('') + '</w:tr>';
      }).join('') + '</w:tbl><w:p/>';
  }).join('');
  var style = function (id, title, ppr, rpr) {
    return '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + title + '"/><w:basedOn w:val="Normal"/><w:pPr>' + ppr + '</w:pPr><w:rPr>' + rpr + '</w:rPr></w:style>';
  };
  var files = [
    ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['word/styles.xml', '<w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="23"/><w:szCs w:val="23"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      style('Title', 'Title', '<w:spacing w:after="60"/>', '<w:b/><w:sz w:val="40"/><w:szCs w:val="40"/>') +
      style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="320" w:after="100"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="27"/><w:szCs w:val="27"/>') +
      style('Meta', 'Meta', '<w:spacing w:after="80"/>', '<w:color w:val="51635D"/><w:sz w:val="20"/><w:szCs w:val="20"/>') +
      style('Cell', 'Cell', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="19"/><w:szCs w:val="19"/>') + '</w:styles>'],
    ['word/document.xml', '<w:document ' + W + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>']
  ].map(function (f) { return Utilities.newBlob(HEAD + f[1], 'application/xml', f[0]); });
  return Utilities.zip(files, name).setContentType(DOCX).setName(name);
}
function xml_(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* =====================================================================================================================
   Small things
   ===================================================================================================================== */
function fail_(error, message, more) {
  var o = { ok: false, error: error, message: message };
  Object.keys(more || {}).forEach(function (k) { o[k] = more[k]; });
  return o;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function props_() {
  return PropertiesService.getScriptProperties();
}
function prop_(key) {
  return props_().getProperty(key);
}
function set_(key, value) {
  props_().setProperty(key, value);
}
/** runs fn with the script's lock, if it can be had within ms → what fn returns, or null */
function tryLocked_(ms, fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(ms)) return null;
  try {
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}
/** an application number as it is compared: capital letters and digits only */
function number_(s) {
  return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
}
/** a password as it is compared: capitals, and spaces at the ends or doubled, don't matter */
function plain_(s) {
  return String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
/** n random capital letters and digits (no I, L, O, 0 or 1, which are easy to misread) */
function random_(n) {
  var letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = '';
  while (out.length < n) {
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8).forEach(function (b) {
      b = b & 255;
      if (out.length < n && b < 256 - (256 % letters.length)) out += letters.charAt(b % letters.length);
    });
  }
  return out;
}
function hash_(salt, password) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '\n' + plain_(password), Utilities.Charset.UTF_8));
}
/** compares two strings in the same time whatever they hold */
function same_(a, b) {
  a = String(a);
  b = String(b);
  var d = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
/** text of one line, not too long */
function line_(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
/** text with its line breaks */
function prose_(s, max) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max);
}
/** text for a cell of a sheet: never taken for a formula */
function cell_(s) {
  s = String(s == null ? '' : s);
  return /^[=+\-@\t']/.test(s) ? "'" + s : s;
}
function link_(url, label) {
  return url ? '=HYPERLINK("' + String(url).replace(/"/g, '%22') + '","' + label + '")' : '';
}
/** the letter of a sheet's column: 1 → A, 27 → AA */
function column_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** a sheet's lines below its headings (the first width columns) */
function values_(sheet, width) {
  var last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, width).getValues();
}
/** the first empty row (made, if the sheet is full) */
function newRow_(sheet) {
  var row = sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  return row;
}
/** the row of the line that starts with code, or 0 */
function rowOf_(sheet, code) {
  var codes = values_(sheet, 1);
  for (var i = 0; i < codes.length; i++) if (String(codes[i][0]) === code) return i + 2;
  return 0;
}
