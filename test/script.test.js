/* The Google script (google-script/Code.gs), run in Node with stand-ins for Google's services (test/google.js): setting it
   up, who may come in, the clock, saving, submitting, what reaches the markers and the register, attempts that are never
   submitted, the results, and everything the script must never send to an applicant.
   Run:  node test/script.test.js            (with the practice paper)
         node test/script.test.js Paper.gs   (also checks a real paper: keep it outside the repository) */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { google } = require('./google');

const PRACTICE = path.join(__dirname, '..', 'practice', 'paper.json');
const REAL = process.argv[2] ? path.resolve(process.argv[2]) : null;
let failed = 0, passed = 0;
const check = (ok, what) => {
  if (ok) passed++;
  else failed++;
  if (!ok || process.env.VERBOSE) console.log((ok ? 'PASS ' : 'FAIL ') + what);
};
const section = (t) => console.log('— ' + t);
const MIN = 60000;

/** a Google account with the script set up */
function ready(paper = PRACTICE, password = 'Coral Harbour 27') {
  const g = google({ paper });
  g.G.setup();
  g.password(password);
  g.anyone();
  return g;
}
const PW = 'Coral Harbour 27';
const signIn = (over) => Object.assign({ do: 'check', number: '9001 2345', name: 'Ada Lovelace', password: PW }, over);
const begin = (over) => Object.assign({ do: 'start', number: '9001 2345', name: 'Ada Lovelace', course: 'MPhil', password: PW, agreed: true }, over);
const answers = (over) => Object.assign({
  A1: { choice: 'c', at: 20 }, A2: { choice: 'a', at: 50 },
  B1: { items: ['Noise from the ambulances wakes people.', '', 'The newer wristbands measure sleep differently.'], at: 200 },
  C1: { text: '=I would wait.\n\nFirst swap the wristbands <b>for a week</b> & see.', at: 400 }
}, over);
const log = (over) => Object.assign({
  q: { A1: { view: 30 }, A2: { view: 35 }, B1: { view: 200, typing: 90, added: 95, removed: 12, inside: 4, pauses: 3, first: 70, last: 260 }, C1: { view: 150, typing: 60, added: 70, removed: 5, inside: 0, pauses: 1, first: 270, last: 400 } },
  away: { n: 1, s: 4, longest: 4 }, events: [[10, 'nav', 'A1', 'A2'], [60, 'away', 'A2', 4]], words: [[80, 'B1', 6], [200, 'B1', 12], [300, 'C1', 8], [400, 'C1', 14]], agent: 'Test browser'
}, over);

/* ------------------------------------------------------------------ */
section('setting it up');
{
  const g = google({});
  g.G.setup();
  check(/no paper/i.test(g.log.join(' ')), 'setup without a paper says so, and makes nothing');
  check(!g.props.FOLDER_ID, '(nothing was made)');
  check(g.get().ready === false, 'before setup, the address says that it is not ready');
  check(g.post(signIn()).error === 'setup', 'and nobody can sign in');
  g.setPaper(PRACTICE);
  g.G.setup();
  check(g.props.FOLDER_ID && g.props.REGISTER_ID && g.props.MARKING_ID, 'setup makes the folder, the register and the marking sheet');
  check(/type a password on its Settings tab/i.test(g.log.join(' ')), 'and asks for the password');
  check(/List the applicants on the Candidates tab/.test(g.log.join(' ')), 'and for the applicants');
  check(g.get().ready === false && g.post(signIn({ password: '' })).error === 'setup', 'without a password it still is not ready');
  g.password(PW);
  check(g.get().ready === false && g.post(signIn()).error === 'setup', 'nor without anybody on the list');
  // trying it out: TEST1 has a password of its own
  const list = g.rows('REGISTER_ID', 'Candidates'), own = list[1][3];
  check(list[1][0] === 'TEST1' && /^[a-z2-9]{3}-[a-z2-9]{3}-[a-z2-9]{3}$/.test(own), 'the list starts with TEST1, and a password for it: ' + own);
  check(g.post(signIn({ number: 'TEST1', password: own })).ok, 'which works as soon as setup has been run');
  check(g.post(signIn({ number: 'TEST1' })).error === 'password' && g.post(signIn({ number: 'TEST2', password: own })).error === 'password' && g.post(signIn({ number: 'TEST2' })).error === 'password' && g.post(signIn({ number: 'test-1', password: '' })).error === 'password', 'the applicants’ password never opens a TEST number, so nobody can look at the questions that way');
  g.sheet('REGISTER_ID', 'Candidates').getRange(3, 1, 1, 2).setValues([['9001 2345', 'Ada Lovelace']]);
  g.cache = {};
  check(g.post(signIn()).ok && g.post(signIn({ number: '9001 2346' })).error === 'list' && g.post(begin({ number: '1', name: 'A' })).error === 'number', 'an applicant on the list can come in, and a made-up number cannot');
  check(g.get().ready === true && g.get().open === true && !JSON.stringify(g.get()).includes(PW), 'with one, it is ready and open (and does not say what it is)');
  const files = Object.keys(g.files).length;
  g.G.setup();
  check(Object.keys(g.files).length === files && g.triggers.length === 1, 'running setup again makes nothing twice');
  const root = g.folders[g.props.FOLDER_ID];
  check(root.folders.map((f) => f.name).join('|') === 'For markers (no names)|Activity reports (not for markers)|Data (leave as it is)', 'three folders: ' + root.folders.map((f) => f.name).join(', '));
  check(g.folders[g.props.MARKERS_ID].files.some((f) => f.name === 'Marking sheet') && root.files.some((f) => /^Register/.test(f.name)), 'the marking sheet is with the markers, the register is not');
  check(g.book('REGISTER_ID').sheets.map((s) => s.name).join() === 'Register,Candidates,Settings,Results', 'the register has its four tabs');
  check(g.book('MARKING_ID').sheets.map((s) => s.name).join() === 'Answers,Marker 1,Marker 2', 'the marking sheet has a tab for each marker');
}

section('who may come in');
{
  const g = ready();
  let r = g.post(signIn());
  check(r.ok && r.minutes === 12 && r.going === false && !r.paper, 'the right password: the minutes, and no questions yet');
  check(!JSON.stringify(r).includes('Free breakfasts'), 'the sign-in reply holds nothing of the questions');
  check(g.post(signIn({ password: '  coral   harbour 27 ' })).ok, 'capitals and spaces in the password do not matter');
  check(g.post(signIn({ password: 'coral harbour 28' })).error === 'password', 'a wrong password is refused');
  check(g.post(signIn({ password: '' })).error === 'password' && g.post(signIn({ password: undefined })).error === 'password', 'so is none');
  check(g.post(signIn({ number: '' })).error === 'number' && g.post(signIn({ name: ' ' })).error === 'name', 'the number and the name are needed');
  for (let i = 0; i < 10; i++) g.post(signIn({ number: '5555', password: 'guess' + i }));
  check(g.post(signIn({ number: '5555' })).error === 'wait', 'after ten wrong passwords that number has to wait');
  check(g.post(signIn()).ok, 'and nobody else does');
  g.skew += 11 * MIN;
  check(g.post(signIn({ number: '5555' })).ok, 'ten minutes later it can try again');
  check(g.post({ do: 'nonsense' }).error === 'request' && g.post('not json').error === 'request' && g.post({ do: 'constructor' }).error === 'request' && g.post('null').error === 'request', 'anything else is refused politely');
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}
{
  const g = ready();
  const set = g.sheet('REGISTER_ID', 'Settings'), c = g.sheet('REGISTER_ID', 'Candidates');
  set.getRange(3, 2).setValue(new Date(g.now() + 60 * MIN));
  set.getRange(4, 2).setValue(new Date(g.now() + 180 * MIN));
  g.cache = {};
  let r = g.post(signIn());
  check(r.error === 'early' && r.opens > g.now(), 'before the opening time: not yet, and when');
  check(g.get().open === false && g.get().opens === r.opens, 'the address says when it opens');
  const own = g.rows('REGISTER_ID', 'Candidates')[1][3];
  check(g.post(signIn({ number: 'TEST1', password: own })).ok && g.post(signIn({ number: 'TEST1' })).error === 'password', 'a TEST number can go in at any time, with its own password');
  g.skew += 61 * MIN;
  check(g.post(signIn()).ok, 'after it, yes');
  const s = g.post(begin());
  check(s.ok, '(started)');
  g.skew += 121 * MIN;
  check(g.post(signIn({ number: '777' })).error === 'closed', 'after the closing time, nobody new');
  // (Ada's time is long over, but she can still come back and submit)
  r = g.post(signIn());
  check(r.ok && r.going && r.left === 0, 'somebody who had started can still come back to submit');

  c.getRange(3, 1, 3, 4).setValues([['ABC-1', 'Grace Hopper', '25', ''], ['ABC2', 'Alan Turing', 0.5, 'own-secret'], ['0042', 'José Núñez', '', '']]);
  set.getRange(3, 2, 2, 1).setValues([[''], ['']]);
  set.getRange(5, 2).setValue('Yes');
  g.cache = {};
  r = g.post(signIn({ number: 'abc1', name: 'Grace Hopper' }));
  check(r.ok && r.minutes === 15 && r.extra === true, '25% more time: 15 minutes for 12');
  r = g.post(signIn({ number: 'ABC 2', name: 'Alan Turing', password: 'own-secret' }));
  check(r.ok && r.minutes === 18, '50% typed as a percentage: 18 minutes');
  check(g.post(signIn({ number: 'ABC2', name: 'Alan Turing' })).error === 'password', 'somebody with a password of their own cannot use the shared one');
  check(g.post(signIn({ number: 'ABC1', name: 'Grace Hopper', password: 'own-secret' })).error === 'password', 'and nobody else can use theirs');
  check(g.post(signIn({ number: '123' })).error === 'list', 'with “Only people on the Candidates tab”, others cannot start');
  r = g.post(signIn({ number: 'ABC1', name: 'Somebody Else' }));
  check(r.error === 'name' && !JSON.stringify(r).includes('Hopper'), 'a name that does not go with the number is refused, and the right one is not given away');
  check(g.post(signIn({ number: '0042', name: 'jose nunez' })).ok, 'accents and capitals in a name do not matter, and a number keeps its zeros');
  g.G.makePasswords();
  const rows = g.rows('REGISTER_ID', 'Candidates').slice(2).map((x) => x[3]);
  check(g.rows('REGISTER_ID', 'Candidates')[1][3] === own, '(TEST1 keeps its password)');
  check(/^[a-z2-9]{3}-[a-z2-9]{3}-[a-z2-9]{3}$/.test(rows[0]) && rows[1] === 'own-secret' && rows[2] !== rows[0], 'makePasswords fills in the missing ones: ' + rows.join(', '));
  check(g.post(signIn({ number: 'ABC1', name: 'Grace Hopper', password: rows[0] })).ok, 'and they work');
  g.anyone();
  g.password('');
  check(g.get().ready === true && g.post(signIn({ number: 'ABC1', name: 'Grace Hopper', password: rows[0] })).ok, 'when everyone has their own, there need be no shared one');
  check(g.post(signIn({ number: '123', password: '' })).error === 'password' && g.post(signIn({ number: '123', password: 'undefined' })).error === 'password', 'and then nobody else gets in, with an empty one either');
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

section('the questions');
{
  const g = ready();
  check(g.post(begin({ agreed: false })).error === 'agree', 'nobody starts without agreeing to the rules');
  const r = g.post(begin());
  const flat = JSON.stringify(r);
  check(r.ok && r.token.length === 64 && /^GM-[A-Z2-9]{4}$/.test(r.code), 'starting gives a code and a token');
  check(r.paper.parts.length === 3 && r.paper.parts[1].passage.includes('wristbands'), 'and the questions');
  check(!/"answer"|"why"|"after"|"criteria"|taking for granted only|must be the cause/.test(flat), 'without the answers, the reasons or the marking criteria');
  const P = JSON.parse(fs.readFileSync(PRACTICE, 'utf8'));
  P.parts.forEach((p) => p.questions.forEach((q) => ['why', 'after'].forEach((k) => q[k] && check(!flat.includes(q[k].slice(0, 40)), `${q.id}: its ${k} is not sent`))));
  check(Math.abs(r.deadline - r.started - 12 * MIN) < 5 && r.started > g.now() && r.started < g.now() + 10000, 'the clock starts a few seconds after the questions are sent');
  const orders = new Set();
  for (let i = 0; i < 30; i++) {
    const x = g.post(begin({ number: 'N' + i + '00' }));
    orders.add(x.paper.parts[0].questions[0].options.map((o) => o.id).join(''));
    check(x.paper.parts[0].questions[0].options.map((o) => o.id).sort().join('') === 'abcd', '(all four options)');
  }
  check(orders.size >= 12, `each applicant gets the options in an order of their own (${orders.size} orders for 30 people)`);
  const again = g.post({ do: 'resume', code: r.code, token: r.token });
  check(JSON.stringify(again.paper) === JSON.stringify(r.paper), 'and the same order when they come back');
  check(g.rows('REGISTER_ID', 'Register').length === 32 && g.rows('REGISTER_ID', 'Register')[1][4] === 'In progress', 'the register has a line for each, in progress');
}

section('the clock, saving and coming back');
{
  const g = ready();
  const a = g.post(begin());
  const b = g.post(begin({ name: 'Ada King Lovelace' }));
  check(b.ok && b.code === a.code && b.started === a.started && b.again === true, 'starting twice gives the same attempt, with the same clock');
  check(g.post(begin({ name: 'Charles Babbage' })).error === 'name', 'somebody else cannot open it with their own name');
  g.skew += 3 * MIN;
  let r = g.post({ do: 'save', code: a.code, token: a.token, answers: answers(), log: log() });
  check(r.ok && r.deadline === a.deadline, 'a copy is saved');
  check(g.post({ do: 'save', code: a.code, token: 'x'.repeat(64), answers: {} }).error === 'session' && g.post({ do: 'save', code: 'GM-ZZZZ', token: a.token }).error === 'session' && g.post({ do: 'save' }).error === 'session', 'but not without the right token');
  r = g.post({ do: 'resume', code: a.code, token: a.token });
  check(r.answers.A1.choice === 'c' && r.answers.B1.items[2].startsWith('The newer') && r.log.away.n === 1, 'the page gets the answers back');
  r = g.post(begin());
  check(r.again && r.answers.C1.text.includes('swap the wristbands') && r.deadline === a.deadline, 'so does another computer, after signing in, and the clock has kept running');
  g.cache = {};
  check(g.post({ do: 'save', code: a.code, token: a.token, answers: answers({ A2: { choice: 'c', at: 60 } }), log: log() }).ok, 'it all works with Google’s cache emptied');
  g.skew += 9 * MIN + 60000;
  check(g.post({ do: 'save', code: a.code, token: a.token, answers: answers({ A2: { choice: 'c', at: 60 } }), log: log() }).ok, 'a copy that arrives just after the time is up still counts');
  g.skew += 3 * MIN;
  check(g.post({ do: 'save', code: a.code, token: a.token, answers: answers({ C1: { text: 'Written much later', at: 900 } }) }).error === 'time', 'one that arrives minutes later does not');
  const kept = g.post({ do: 'resume', code: a.code, token: a.token });
  check(kept.answers.A2.choice === 'c' && kept.answers.C1.text.includes('wristbands'), '(and the last good copy is untouched)');
  // the password is changed in the middle of a round
  const m = g.post(begin({ number: 'M100', name: 'Middle Change' }));
  g.password('a new one');
  const finish = (password) => g.post({ do: 'submit', code: m.code, token: m.token, password, declared: true, answers: answers(), log: log() });
  check(g.post(begin({ number: 'M100', name: 'Middle Change' })).error === 'password' && finish('a new one').error === 'password', 'somebody who started with the old password still submits with it');
  check(g.post(begin({ number: 'M100', name: 'Middle Change', password: 'A new one' })).again === true && finish(PW).error === 'password' && finish('a new one').ok, 'and, if they sign in again with the new one, with that');
  g.password(PW);
  // two computers: the newest is the one in use
  const t = g.post(begin({ number: 'T2T2', name: 'Two Computers', page: 'first' }));
  const save = (page, text, at) => g.post({ do: 'save', code: t.code, token: t.token, page, answers: answers({ C1: { text, at } }) });
  check(save('first', 'One', 5).ok, '(the first computer saves)');
  check(g.post(begin({ number: 'T2T2', name: 'Two Computers', page: 'second' })).answers.C1.text === 'One' && save('second', 'One, two', 9).ok, 'a second computer takes over');
  check(save('first', 'One', 5).error === 'moved' && g.post({ do: 'submit', code: t.code, token: t.token, page: 'first', password: PW, declared: true, answers: answers() }).error === 'moved', 'and the first cannot overwrite or submit any more');
  check(g.post({ do: 'resume', code: t.code, token: t.token, page: 'first again' }).answers.C1.text === 'One, two' && save('second', 'x', 1).error === 'moved', 'until it is opened again there');
  // rubbish in the answers
  const j = g.post(begin({ number: 'J100', name: 'Junk Sender' }));
  r = g.post({ do: 'save', code: j.code, token: j.token, answers: { A1: { choice: 'zzz' }, A2: 7, B1: { items: 'no' }, C1: { text: 'x'.repeat(50000), at: 'soon' }, HACK: { text: 'extra' }, __proto__: { x: 1 } }, log: { events: Array(20000).fill([1, 'away', 'A1', 2]) } });
  const saved = g.post({ do: 'resume', code: j.code, token: j.token });
  check(r.ok && saved.answers.A1.choice === null && saved.answers.C1.text.length === 20000 && saved.answers.C1.at === 0 && !('HACK' in saved.answers) && saved.log.events.length === 200, 'only answers to the paper’s questions are kept, each of its own kind and not too long');
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

section('submitting');
let docs;
{
  const g = ready();
  const a = g.post(begin());
  g.skew += 8 * MIN;
  g.post({ do: 'save', code: a.code, token: a.token, answers: answers({ C1: { text: 'First I would', at: 300 } }), log: log() });
  const send = (over) => Object.assign({ do: 'submit', code: a.code, token: a.token, password: PW, declared: true, answers: answers(), log: log() }, over);
  check(g.post(send({ password: 'wrong' })).error === 'password', 'a wrong password does not submit');
  check(g.post(send({ declared: false })).error === 'declare', 'nor does submitting without the declaration');
  const r = g.post(send());
  check(r.ok && r.receipt === a.code && r.submitted > 0, 'the right one does, with a receipt');
  const before = Object.keys(g.files).length;
  check(g.post(send({ answers: {} })).receipt === a.code && Object.keys(g.files).length === before, 'submitting twice (a reply that was lost) gives the same receipt and changes nothing');
  check(g.post({ do: 'save', code: a.code, token: a.token, answers: {} }).error === 'done', 'nothing can be saved afterwards');
  check(g.post(signIn()).error === 'done' && g.post(begin()).error === 'done', 'and the assessment cannot be opened again');
  check(g.post({ do: 'resume', code: a.code, token: a.token }).receipt === a.code && !g.post({ do: 'resume', code: a.code, token: a.token }).paper, 'the page gets its receipt, not the questions');

  const marks = g.folders[g.props.MARKERS_ID].files.find((f) => f.name === a.code + '.docx');
  const act = g.folders[g.props.ACTIVITY_ID].files.find((f) => f.name === a.code + ' activity.docx');
  check(marks && act, 'a script for the markers, and an activity report');
  docs = { script: marks.blob.bytes, activity: act.blob.bytes };
  const row = g.rows('REGISTER_ID', 'Register')[1], head = g.rows('REGISTER_ID', 'Register')[0], col = (t) => row[head.indexOf(t)];
  check(col('Code') === a.code && col('Application number') === 90012345 && col('Name') === 'Ada Lovelace' && col('Course') === 'MPhil' && col('Status') === 'Submitted', 'the register knows who it was');
  check(col('Multiple choice (out of 2)') === 1 && Math.abs(col('Minutes used') - 8) < 0.2 && col('Minutes allowed') === 12, `one of two right, in 8 minutes: ${col('Multiple choice (out of 2)')}, ${col('Minutes used')}`);
  check(col('B1 words') === 12 && col('C1 words') === 11 && col('Part A minutes') === 1.1 && col('B1 minutes') === 3.3, `the words and the minutes of each question: ${col('B1 words')}, ${col('C1 words')}, ${col('Part A minutes')}, ${col('B1 minutes')}`);
  check(/^=SPARKLINE\(\{0,0,6,6,12,/.test(g.formula('REGISTER_ID', 'Register', 2, head.indexOf('How the writing grew') + 1)), 'and draws how the writing grew: ' + g.formula('REGISTER_ID', 'Register', 2, head.indexOf('How the writing grew') + 1));
  check(col('Worth a look') === '', 'nothing stands out');
  const ans = g.rows('MARKING_ID', 'Answers');
  check(ans.length === 2 && ans[1][0] === a.code && ans[1][2] === '1. Noise from the ambulances wakes people.\n3. The newer wristbands measure sleep differently.' && ans[1][3].startsWith('=I would wait.'), 'the marking sheet has the answers (text that looks like a formula stays text)');
  const markers = JSON.stringify([ans, g.rows('MARKING_ID', 'Marker 1'), g.rows('MARKING_ID', 'Marker 2'), g.folders[g.props.MARKERS_ID].files.map((f) => f.name)]);
  check(!/Lovelace|90012345|MPhil/.test(markers), 'and no name, number or course anywhere the markers look');
  check(/^=IF\(COUNT\(C2:H2\)=6,SUM\(C2:H2\),""\)$/.test(g.formula('MARKING_ID', 'Marker 2', 2, 9)), 'each marker’s total adds itself up: ' + g.formula('MARKING_ID', 'Marker 2', 2, 9));
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

section('when Google is slow or fails');
{
  const g = ready();
  const a = g.post(begin());
  g.skew += 5 * MIN;
  g.failSheets = true;
  const r = g.post({ do: 'submit', code: a.code, token: a.token, password: PW, declared: true, answers: answers(), log: log() });
  check(r.ok && r.receipt === a.code, 'if the sheets fail, the answers are in all the same, with a receipt');
  check(g.rows.length >= 0 && g.errors.length > 0, '(the failure is logged)');
  g.failSheets = false;
  g.G.tidyUp();
  check(g.rows('REGISTER_ID', 'Register')[1][4] === 'Submitted' && g.rows('MARKING_ID', 'Answers').length === 2, 'and the ten-minute tidy-up finishes the job');
  const n = g.folders[g.props.MARKERS_ID].files.length;
  g.G.tidyUp();
  check(g.folders[g.props.MARKERS_ID].files.length === n && g.rows('MARKING_ID', 'Answers').length === 2, 'once only');

  const b = g.post(begin({ number: 'B200', name: 'Busy Lock' }));
  g.skew += 5 * MIN;
  g.locked = true;
  const s = g.post({ do: 'submit', code: b.code, token: b.token, password: PW, declared: true, answers: answers(), log: log() });
  check(s.ok, 'if somebody else has the sheets just then, the receipt comes at once');
  g.locked = false;
  g.G.tidyUp();
  check(g.rows('MARKING_ID', 'Answers').length === 3, 'and the lines follow');
  g.locked = true;
  check(g.post(begin({ number: 'C300', name: 'Nobody' })).error === 'busy', 'starting while the script is locked: try again');
  g.locked = false;
  check(g.post(begin({ number: 'C300', name: 'Nobody' })).ok, '(and it works)');
}

section('attempts that are never submitted');
{
  const g = ready();
  const a = g.post(begin()), b = g.post(begin({ number: 'L1L1', name: 'Late Comer' })), c = g.post(begin({ number: 'G1G1', name: 'Gone Away' }));
  g.skew += 10 * MIN;
  [a, b].forEach((x) => g.post({ do: 'save', code: x.code, token: x.token, answers: answers(), log: log() }));
  g.G.tidyUp();
  check(g.rows('REGISTER_ID', 'Register').slice(1).every((r) => r[4] === 'In progress'), 'while the clock runs, the tidy-up leaves them alone');
  g.skew += 15 * MIN;
  g.G.tidyUp();
  check(g.rows('REGISTER_ID', 'Register').slice(1).every((r) => r[4] === 'In progress'), 'and for twenty minutes afterwards');
  g.skew += 10 * MIN;
  g.G.tidyUp();
  let rows = g.rows('REGISTER_ID', 'Register').slice(1);
  check(rows.every((r) => r[4] === 'Not submitted: the last saved copy was used') && rows[0][9] === 1, 'then the last saved copy goes to the markers, and the register says so');
  const names = () => g.folders[g.props.MARKERS_ID].files.map((f) => f.name);
  check(names().filter((n) => /docx/.test(n)).length === 3 && g.rows('MARKING_ID', 'Answers').length === 4 && g.rows('MARKING_ID', 'Answers')[3][2] === '(no answer)', '(even when it is empty)');
  // one of them comes back and submits after all: the same answers, then changed ones
  let r = g.post({ do: 'submit', code: a.code, token: a.token, password: PW, declared: true, answers: answers(), log: log() });
  rows = g.rows('REGISTER_ID', 'Register').slice(1);
  check(r.ok && rows[0][4] === 'Submitted late' && g.rows('MARKING_ID', 'Answers').length === 4, 'submitting late with the same answers only changes the register');
  r = g.post({ do: 'submit', code: b.code, token: b.token, password: PW, declared: true, answers: answers({ C1: { text: 'Quite different, and a good deal longer than it was before the time ran out, because I went on writing for another twenty minutes after the clock had stopped, which is not allowed, and so the register ought to say that there is a good deal more here than there was.', at: 1900 } }), log: log() });
  rows = g.rows('REGISTER_ID', 'Register');
  const look = rows[2][rows[0].indexOf('Worth a look')];
  check(r.ok && names().includes(b.code + ' (submitted later).docx') && names().includes(b.code + '.docx') && /more words than the last copy saved in time/.test(look) && /Both copies/.test(look), 'with changed answers, both copies are kept, and the register says what happened: ' + look.replace(/\n/g, ' '));
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

section('things worth a look');
{
  const g = ready();
  const go = (number, l, ans, wait = 6) => {
    const a = g.post(begin({ number, name: 'Person ' + number }));
    g.skew += wait * MIN;
    g.post({ do: 'submit', code: a.code, token: a.token, password: PW, declared: true, answers: ans || answers(), log: l });
    const rows = g.rows('REGISTER_ID', 'Register'), row = rows.find((r) => r[0] === a.code);
    return String(row[rows[0].indexOf('Worth a look')]);
  };
  const long = Array(70).fill('word').join(' ');
  let t = go('W100', log({ away: { n: 6, s: 200, longest: 95 }, paste: { n: 2, longest: 812 }, block: { n: 1, longest: 300 } }));
  check(/Left the page 6 times, for 3\.3 min in all \(longest 1\.6 min\)/.test(t) && /paste text from outside 2 times \(longest 812/.test(t) && /arrived at once, not typed, 1 time /.test(t), 'leaving the page, pasting, text that was not typed: ' + t.replace(/\n/g, ' '));
  t = go('W200', log({ q: { A1: { view: 5 }, A2: { view: 6 }, C1: { view: 90, typing: 80, added: 355, removed: 2, inside: 0 } } }), answers({ A2: { choice: 'c' }, C1: { text: long } }));
  check(/Multiple choice: 2 of 2 right in 11 s/.test(t) && /C1: 70 words typed straight through at 53 words a minute/.test(t), 'answers that came very fast: ' + t.replace(/\n/g, ' '));
  t = go('W300', log({ q: { C1: { view: 90, typing: 80, added: 355, removed: 60, inside: 40 } } }), answers({ C1: { text: long } }));
  check(t === '', 'ordinary writing, with corrections, is left alone');
  t = go('W400', log({ q: { C1: { view: 90, typing: 10, added: 30, removed: 0, inside: 0 } } }), answers({ C1: { text: long } }));
  check(/more words than the typing recorded/.test(t), 'words that nobody typed: ' + t);
  t = go('W500', { q: null, events: [[1, 'constructor', 'A1', 5], ['x', 'away', null, 'y'], 'no'], words: [['a', 'b', 'c'], 5], away: 'none' });
  check(t === '' || typeof t === 'string', 'a damaged record does no harm');
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

section('the results');
{
  const g = ready();
  const codes = ['R100', 'R200', 'R300'].map((number) => {
    const a = g.post(begin({ number, name: 'Person ' + number }));
    g.post({ do: 'submit', code: a.code, token: a.token, password: PW, declared: true, answers: answers(), log: log() });
    return a.code;
  });
  const mark = (m, code, v) => {
    const s = g.sheet('MARKING_ID', 'Marker ' + m), row = g.rows('MARKING_ID', 'Marker ' + m).findIndex((r) => r[0] === code) + 1;
    s.getRange(row, 3, 1, v.length).setValues([v]);
  };
  mark(1, codes[0], [3, 2, 4, 3, 2, 2]);
  mark(2, codes[0], [3, 4, 4, 3, 1, 2]);
  mark(1, codes[1], [2, 2, 2, 2, 2, 1]);
  g.G.tidyUp();
  const rows = g.rows('REGISTER_ID', 'Results');
  check(rows[1][5] === 16 && rows[1][6] === 17 && rows[1][7] === 16.5 && rows[1][8] === 17.5, `two markers’ totals, their average, and the total with the multiple choice: ${rows[1].slice(4, 9).join(', ')}`);
  check(/two or more marks apart on: B1 Originality\.$/.test(rows[1][9]), 'where they disagree: ' + rows[1][9]);
  check(rows[2][5] === 11 && rows[2][7] === '' && rows[2][9] === 'Still being marked' && rows[3][9] === 'Not marked yet', 'and what is still to do');
  mark(2, codes[1], [2, 2, 2, 2, 2, 1]);
  g.G.tidyUp();
  check(g.rows('REGISTER_ID', 'Results')[2][7] === 11 && g.rows('REGISTER_ID', 'Results')[2][9] === '', 'it keeps up as the marks come in');
}

section('trying it out, and another year');
{
  const g = ready();
  const own = g.rows('REGISTER_ID', 'Candidates')[1][3];
  const one = g.post(begin({ number: 'TEST1', name: 'Tim', password: own }));
  check(/^TEST-/.test(one.code), 'a TEST number gets a TEST code');
  g.post({ do: 'submit', code: one.code, token: one.token, password: own, declared: true, answers: answers(), log: log() });
  const two = g.post(begin({ number: 'TEST1', name: 'Tim', password: own }));
  check(two.ok && two.code !== one.code, 'and can go again');
  check(g.rows('REGISTER_ID', 'Register')[1][4] === 'Test: submitted', 'the register marks it as a test');
  const old = Object.assign({}, g.props);
  g.G.startNewRound();
  check(Object.keys(g.props).length === 0, 'a new round forgets the attempts and the folder');
  check(g.files[old.REGISTER_ID], '(the files stay)');
  g.G.setup();
  check(g.props.REGISTER_ID && g.props.REGISTER_ID !== old.REGISTER_ID && g.rows('REGISTER_ID', 'Register').length === 1 && !g.get().ready, 'and setup makes new ones, which need a new password');
  // the paper changes before anyone has started: the headings follow
  g.G.PAPER.parts[2].questions[0].id = 'C9';
  g.G.PAPER.criteria.pop();
  g.G.setup();
  check(g.rows('REGISTER_ID', 'Register')[0].includes('C9 words') && g.rows('MARKING_ID', 'Marker 1')[0].length === 9, 'a changed paper changes the headings, as long as nobody has started');
  // a longer paper, with more headings than the 26 columns of a new sheet
  const C = g.G.PAPER.parts[2];
  for (let i = 10; i < 18; i++) C.questions.push(Object.assign({}, C.questions[0], { id: 'C' + i }));
  g.G.setup();
  const wide = g.rows('REGISTER_ID', 'Register')[0];
  check(wide.length > 26 && wide.includes('C17 words') && wide[wide.length - 1] === 'Activity report', `a longer paper gets a wider register (${wide.length} columns)`);
  g.password(PW);
  g.anyone();
  const lone = g.post(begin({ number: 'L0NG', name: 'Long Paper' }));
  g.post({ do: 'submit', code: lone.code, token: lone.token, password: PW, declared: true, answers: answers(), log: log() });
  check(g.rows('REGISTER_ID', 'Register')[1][4] === 'Submitted' && g.errors.length === 0, 'and a line as wide: ' + g.errors.join());
  g.G.PAPER.parts[0].questions[0].answer = 'z';
  g.log.length = 0;
  g.G.setup();
  check(/A1: the answer \(z\) is not one of its options/.test(g.log.join()), 'setup finds a mistake in the paper');
}

if (REAL) {
  section('the real paper: ' + path.basename(REAL));
  const g = ready(REAL);
  check(/^The paper is /.test(g.log[0] || ''), g.log[0]);
  const P = g.G.PAPER, r = g.post(begin()), flat = JSON.stringify(r);
  check(r.ok && r.minutes === P.minutes, `it opens, with ${r.minutes} minutes`);
  let secrets = 0;
  P.parts.forEach((p) => p.questions.forEach((q) => {
    if (q.why) { secrets++; check(!flat.includes(q.why.slice(0, 30)), `${q.id}: the reason is not sent`); }
    if (q.type === 'choice') check(q.options.filter((o) => o.id === q.answer).length === 1, `${q.id}: one right answer`);
  }));
  check(secrets > 0 && !/"answer"|"why"|"criteria"|"max"/.test(flat), 'no answers, reasons or criteria are sent');
  const right = {};
  P.parts.forEach((p) => p.questions.forEach((q) => { if (q.type === 'choice') right[q.id] = { choice: q.answer }; else if (q.type === 'list') right[q.id] = { items: ['One idea.', 'Another.'] }; else right[q.id] = { text: 'A short answer.' }; }));
  const s = g.post({ do: 'submit', code: r.code, token: r.token, password: PW, declared: true, answers: right, log: {} });
  const rows = g.rows('REGISTER_ID', 'Register');
  check(s.ok && rows[1][9] === P.parts[0].questions.length, `all the right answers score ${rows[1][9]}`);
  check(g.errors.length === 0, 'without an error: ' + g.errors.join());
}

if (process.env.DOCS && docs) {
  const dir = process.env.DOCS;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'script.docx'), docs.script);
  fs.writeFileSync(path.join(dir, 'activity.docx'), docs.activity);
  console.log('(the two Word documents are in ' + dir + ')');
}
console.log(`\n${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
