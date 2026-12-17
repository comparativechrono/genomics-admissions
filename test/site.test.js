/* The site in a real browser (Chromium, with Playwright), against the Google script run by test/serve.js: the first page,
   signing in, the rules, writing, what can and can't be pasted, saving, reloading, another computer, a lost connection,
   the time running out, submitting, the receipt, the practice version, the options, and narrow windows.
   Run:  node test/site.test.js        (needs: npm install playwright; CHROME=/path/to/chrome to use an installed one)
   Screenshots go to test/out/. */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { serve } = require('./serve');

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
let failed = 0, passed = 0;
const check = (ok, what) => {
  if (ok) passed++;
  else failed++;
  if (!ok || process.env.VERBOSE) console.log((ok ? 'PASS ' : 'FAIL ') + what);
};
const section = (t) => console.log('— ' + t);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const MIN = 60000;

(async () => {
  const S = await serve();
  const { g } = S;
  const browser = await chromium.launch({ executablePath: CHROME });
  const errors = [];
  /** a browser of its own (nothing shared with the others) */
  async function person(opts = {}) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1366, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true }, opts));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text()) && errors.push(m.text()));
    p.on('dialog', (d) => d.accept());
    p.open = async (url) => {
      await p.goto(S.url + url);
      await p.waitForFunction('window.GMA_READY');
    };
    p.text = (sel) => p.locator(sel).first().innerText();
    return p;
  }
  const PW = 'coral harbour';
  async function signIn(p, number, name = 'Ada Lovelace', password = PW) {
    await p.open('assessment.html');
    await p.fill('[name=number]', number);
    await p.fill('[name=name]', name);
    await p.selectOption('[name=course]', { index: 1 });
    await p.fill('[name=assessment-password]', password);
    await p.click('button[type=submit]');
  }
  async function start(p, number, name) {
    await signIn(p, number, name);
    await p.waitForSelector('.ticks');
    for (const t of await p.$$('.ticks input')) await t.check();
    await p.click('.btn.big');
    await p.waitForSelector('.player');
    await p.evaluate(() => { GMA.config.saveEvery = 1; GMA.app.link.waits = [20, 20, 20, 20]; });
  }
  const go = (p, id) => p.click(`.dot:text-is("${id}")`);
  /** is the logo on the page, with its picture? */
  const logo = (p) => p.evaluate(() => { const b = document.querySelector('.brand'), i = b.querySelector('img'); return b.getClientRects().length > 0 && i.complete && i.naturalWidth > 0 && b.textContent.trim() === 'Cambridge Genomic Medicine'; });
  const type = async (p, text, n = 0) => { await p.locator('.box-area').nth(n).click(); await p.keyboard.type(text); };
  const value = (p, n = 0) => p.locator('.box-area').nth(n).inputValue();
  const log = (p) => p.evaluate(() => JSON.parse(JSON.stringify(GMA.app.act.data())));
  const reg = (code) => { const r = g.rows('REGISTER_ID', 'Register'); return Object.fromEntries(r[0].map((h, i) => [h, (r.find((x) => x[0] === code) || [])[i]])); };

  /* ------------------------------------------------------------------ */
  section('the first page');
  {
    const p = await person();
    await p.open('index.html');
    check((await p.text('.cannot')).includes('AI of any kind') && (await p.text('.cannot')).includes('improve your English'), 'says that AI is not allowed, for anything');
    check(await logo(p), 'has the logo at the top');
    check((await p.locator('.parts .part').count()) === 4 && (await p.locator('#picture svg .band').count()) === 8, 'draws the 45 minutes, a band for each question');
    await p.click('#run');
    await p.waitForFunction(() => document.querySelector('#verdict').textContent);
    check((await p.text('#verdict')).startsWith('This computer is ready'), 'the check: ' + (await p.text('#verdict')));
    g.down = true;
    await p.click('#run');
    await p.waitForFunction(() => /is not ready/.test(document.querySelector('#verdict').textContent));
    check((await p.text('#checks')).includes('some countries block Google services'), 'when Google cannot be reached, it says so and why');
    g.down = false;
    g.sheet('REGISTER_ID', 'Settings').getRange(3, 2).setValue(new Date(g.now() + 600 * MIN));
    g.cache = {};
    await p.reload();
    await p.waitForFunction(() => /opens at/.test(document.querySelector('#when').textContent));
    check(/The assessment opens at \d\d:\d\d on \w+ \d+ \w+ \d{4} \(your local time\)/.test(await p.text('#when')), await p.text('#when'));
    await signIn(p, '1000');
    await p.waitForFunction(() => document.querySelector('.error').textContent);
    check(/opens at/.test(await p.text('.error')), 'nobody can sign in before it opens: ' + (await p.text('.error')));
    g.sheet('REGISTER_ID', 'Settings').getRange(3, 2).setValue('');
    g.cache = {};
    await p.context().close();
  }

  section('signing in and the rules');
  {
    const p = await person();
    await p.open('assessment.html');
    check(await logo(p), 'the logo is at the top');
    await p.click('button[type=submit]');
    check((await p.text('.error')) === 'Fill in your application number, your full name, your course and the password.', 'what’s missing: ' + (await p.text('.error')));
    await signIn(p, '2000', 'Grace Hopper', 'wrong');
    await p.waitForFunction(() => document.querySelector('.error').textContent);
    check(/do not go together/.test(await p.text('.error')), 'a wrong password: ' + (await p.text('.error')));
    const starts = g.seen.filter((x) => x.do === 'start').length;
    await signIn(p, '2000', 'Grace Hopper');
    await p.waitForSelector('.ticks');
    check((await p.text('.lede')).startsWith('You’ll have 12 minutes.') && g.seen.filter((x) => x.do === 'start').length === starts && !(await p.content()).includes('Free breakfasts'), 'signing in shows the time and the rules, and starts nothing');
    check((await p.text('.ticks')).includes('I’m Grace Hopper, and I’m doing this assessment myself.'), 'the statements are in the applicant’s name');
    await p.click('.btn.big');
    check((await p.text('.error >> nth=0')).startsWith('Tick each') && !(await p.$('.player')), 'nobody starts without ticking them all');
    for (const t of await p.$$('.ticks input')) await t.check();
    await p.click('.btn.big');
    await p.waitForSelector('.player');
    check((await p.text('.clock')) === '12 min left' && (await p.text('.q-title')).includes('A1'), 'then the clock starts, at question A1');
    check(!(await logo(p)), 'and the logo makes way for the questions');
    await p.context().close();
  }

  section('answering');
  const ada = await person();
  {
    const p = ada;
    await start(p, '3000');
    await p.click('.choice:has-text("Nothing else that changed")');
    check((await p.locator('.dot.done').count()) === 1, 'a choice marks the question as answered');
    await p.click('.flag');
    check((await p.locator('.dot.flagged').count()) === 1 && (await p.text('.flag')) === 'Marked to come back to', 'a question can be marked to come back to');
    await p.keyboard.press('Tab');
    await p.click('.step >> nth=1');
    check((await p.text('.q-title')).includes('A2') && (await p.evaluate(() => document.activeElement.className)) === 'q-title', 'Next goes on, and the keyboard goes to the question');
    await go(p, 'A1');
    check(await p.locator('.choice:has-text("Nothing else that changed") input').isChecked(), 'the choice is there when you come back');
    await go(p, 'B1');
    check((await p.locator('.box-area').count()) === 3 && (await p.text('.passage')).includes('wristbands'), 'the reading is beside the answer boxes');
    await type(p, 'Noise from the ambulances wakes people on Ward 2.');
    await type(p, 'The newer wristbands may count stillness as sleep.', 2);
    check((await p.text('.box-count')) === '9 of 35 words', 'words are counted: ' + (await p.text('.box-count')));
    // the limit
    await p.locator('.box-area').nth(1).click();
    await p.keyboard.type(Array.from({ length: 40 }, (_, i) => 'w' + (i + 1)).join(' '));
    const v = await value(p, 1);
    check(v.trim().split(/\s+/).length === 35 && v.trim().endsWith('w35'), `typing stops at 35 words: …${v.trim().slice(-8)}`);
    check((await p.locator('.box').nth(1).innerText()).includes('You’ve reached the limit of 35 words.'), 'and the box says why');
    await p.keyboard.press('Backspace');
    await p.keyboard.press('Backspace');
    check((await value(p, 1)).length < v.length, 'deleting still works at the limit');
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Delete');
    await p.keyboard.press('Control+z');
    check((await value(p, 1)).includes('w30'), 'undo works');
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Delete');
  }

  section('what can and cannot be pasted');
  {
    const p = ada;
    await go(p, 'C1');
    await type(p, 'I would wait. The wristbands differ. ');
    await p.evaluate(() => navigator.clipboard.writeText('An answer that was written by something else entirely.'));
    await p.keyboard.press('Control+v');
    check((await value(p)) === 'I would wait. The wristbands differ. ', 'text copied elsewhere cannot be pasted (Ctrl+V)');
    check(/cannot paste here/.test(await p.text('.box-note')), 'and the box says so: ' + (await p.text('.box-note')));
    let l = await log(p);
    check(l.paste.n === 1 && l.paste.longest === 54 && !JSON.stringify(l).includes('something else'), 'the record has that it happened and how long the text was, not what it said');
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Control+c');
    const board = await p.evaluate(() => navigator.clipboard.readText());
    check(!board.includes('wristbands') && /copied inside the admissions assessment/.test(board), 'copying an answer puts only a note on the computer’s clipboard');
    await p.keyboard.press('End');
    await p.keyboard.press('Control+End');
    await p.keyboard.press('Control+v');
    check((await value(p)) === 'I would wait. The wristbands differ. I would wait. The wristbands differ. ', 'text from the applicant’s own answers can be pasted');
    await p.keyboard.press('Control+z');
    check((await value(p)) === 'I would wait. The wristbands differ. ', '(and undone)');
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Control+x');
    check((await value(p)) === '', 'cut takes it out');
    await go(p, 'B1');
    await p.locator('.box-area').nth(1).click();
    await p.keyboard.press('Control+v');
    check((await value(p, 1)) === 'I would wait. The wristbands differ. ', 'and it can be pasted into another answer');
    await p.keyboard.press('Control+a');
    await p.keyboard.press('Control+x');
    await go(p, 'C1');
    await p.locator('.box-area').click();
    await p.keyboard.press('Control+v');
    // other ways in
    const drop = await p.evaluate(() => {
      const a = document.querySelector('.box-area'), d = new DataTransfer();
      d.setData('text/plain', 'Dropped in from another window');
      a.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
      return a.value;
    });
    check(!drop.includes('Dropped'), 'text cannot be dropped in');
    await p.evaluate(() => { document.querySelector('.box-area').focus(); document.execCommand('insertText', false, 'A whole paragraph that a writing assistant put in by itself, without anybody typing any of it at all.'); });
    check(!(await value(p)).includes('assistant'), 'a block of text that arrives at once is refused');
    await p.evaluate(() => { document.querySelector('.box-area').value = 'An extension wrote this straight into the box, behind the page’s back, and said nothing about it.'; });
    await sleep(1200);
    check((await value(p)) === 'I would wait. The wristbands differ. ', 'text put in behind the page’s back is taken out again: ' + (await value(p)));
    l = await log(p);
    check(l.block.n === 2 && l.paste.n === 2, `and all of it is in the record: ${l.block.n} blocks, ${l.paste.n} pastes and drops`);
    // copying the questions
    await p.click('.passage p >> nth=0', { clickCount: 3 });
    const sel = await p.evaluate(() => getSelection().toString());
    await p.evaluate(() => navigator.clipboard.writeText('before'));
    await p.evaluate(() => document.querySelector('.passage p').dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })));
    check(sel === '' && (await p.evaluate(() => navigator.clipboard.readText())) === 'before' && (await log(p)).copy === 1, 'the questions cannot be selected or copied');
    check((await p.text('.status')) === 'The questions cannot be copied', 'and the line at the top says so for a moment');
    const menu = await p.evaluate(() => ['.passage p', '.box-area'].map((s) => !document.querySelector(s).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));
    check(menu[0] === true && menu[1] === false, 'the right-click menu is off over the questions, and on in the answer box (for spelling)');
    await p.emulateMedia({ media: 'print' });
    check(!(await p.locator('.passage').isVisible()), 'nothing of it can be printed');
    await p.emulateMedia({ media: 'screen' });
  }

  section('saving, reloading, and another computer');
  let code;
  {
    const p = ada;
    await p.waitForFunction(() => /^Saved at \d\d:\d\d$/.test(document.querySelector('.status').textContent), null, { timeout: 8000 });
    check(true, 'the answers go to the script while you write: ' + (await p.text('.status')));
    code = await p.evaluate(() => GMA.app.s.code);
    const kept = () => JSON.parse(g.G.DriveApp.getFileById(JSON.parse(g.props['a:' + code]).fileId).getBlob().getDataAsString());
    check(kept().answers.C1.text.startsWith('I would wait.') && kept().answers.A1.choice === 'c' && kept().log.q.B1.typing > 0, 'and they are all there, with the record');
    const store = await p.evaluate(() => JSON.stringify(localStorage));
    check(!/"answer"|"why"|"after"|criteria/.test(store) && !store.toLowerCase().includes(PW), 'the browser never has the answers, the marking criteria or the password');
    check(!g.seen.some((x) => x.do === 'save' && x.password), 'the password is not sent with the answers');
    const left = await p.evaluate(() => GMA.app.s.deadline);
    await p.reload();
    await p.waitForSelector('.player');
    check((await p.text('.q-title')).includes('C1') && (await value(p)).startsWith('I would wait.') && (await p.evaluate(() => GMA.app.s.deadline)) === left, 'after a reload, everything is where it was, and the clock has not moved');
    check((await log(p)).resumed === 1, 'the record says that the page was opened again');
    await p.evaluate(() => { GMA.config.saveEvery = 1; });
    // another computer
    const q = await person();
    await signIn(q, '3000', 'Somebody Else');
    await q.waitForFunction(() => document.querySelector('.error').textContent);
    check(/name does not go with/.test(await q.text('.error')), 'somebody else’s name does not open it');
    await signIn(q, '3000', 'Ada Lovelace');
    await q.waitForSelector('.ticks');
    check((await q.text('h1')) === 'Welcome back' && /left\. The clock is still running/.test(await q.text('.lede')), 'on another computer: ' + (await q.text('.lede')));
    for (const t of await q.$$('.ticks input')) await t.check();
    await q.click('.btn.big');
    await q.waitForSelector('.player');
    await q.evaluate(() => { GMA.config.saveEvery = 1; });
    await go(q, 'C1');
    check((await value(q)).startsWith('I would wait.'), 'the answers are there too');
    await q.locator('.box-area').click();
    await q.keyboard.press('Control+End');
    await q.keyboard.type('Written on the second computer.');
    await sleep(2500);
    // (back at the first computer, which hasn't heard of any of this)
    await go(p, 'B1');
    await type(p, ' Stale.', 1);
    await p.waitForFunction(() => /on another computer/.test(document.querySelector('h1').textContent), null, { timeout: 60000 });
    check(true, 'the first computer’s page stops, so that it cannot overwrite anything: ' + (await p.text('h1')));
    await p.click('button:has-text("Use this computer instead")');
    await p.waitForSelector('.player');
    await go(p, 'C1');
    check((await value(p)).endsWith('Written on the second computer.'), 'and after a reload it picks up what was written on the second');
    await q.context().close();
    // a second tab
    const t2 = await p.context().newPage();
    await t2.goto(S.url + 'assessment.html');
    await t2.waitForSelector('.player');
    await sleep(300);
    check((await p.text('h1')) === 'You’ve opened the assessment in another tab', 'a second tab takes over, and the first says so');
    await t2.close();
    await p.click('button:has-text("Use this tab instead")');
    await p.waitForSelector('.player');
    await p.evaluate(() => { GMA.config.saveEvery = 1; GMA.app.link.waits = [20, 20, 20, 20]; });
  }

  section('leaving the page, and a lost connection');
  {
    const p = ada;
    await go(p, 'B1');
    await p.evaluate(() => { window.dispatchEvent(new Event('blur')); GMA.app.skew += 40000; window.dispatchEvent(new Event('focus')); });
    g.skew += 40000;
    let l = await log(p);
    check(l.away.n === 1 && l.away.longest >= 40 && l.away.longest < 41 && l.events.some((e) => e[1] === 'away' && e[2] === 'B1'), `leaving the page for 40 seconds is recorded: ${JSON.stringify(l.away)}`);
    await p.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
    check((await log(p)).away.n === 1, 'a moment away is not');
    g.down = true;
    await go(p, 'C1');
    await p.locator('.box-area').click();
    await p.keyboard.press('Control+End');
    await p.keyboard.type(' More.');
    await p.waitForFunction(() => /No connection/.test(document.querySelector('.status').textContent), null, { timeout: 8000 });
    check(/safe on this computer/.test(await p.text('.status')), 'without a connection: ' + (await p.text('.status')));
    g.down = false;
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.waitForFunction(() => /^Saved at/.test(document.querySelector('.status').textContent), null, { timeout: 8000 });
    l = await log(p);
    check(l.offline === 1 && l.events.some((e) => e[1] === 'online'), 'when it comes back, the answers go, and the record has both');
    g.html = true; // (Google answers with a page of its own when too many people ask at once)
    await p.keyboard.type(' Still here.');
    await p.waitForFunction(() => /No connection/.test(document.querySelector('.status').textContent), null, { timeout: 8000 });
    g.html = false;
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.waitForFunction(() => /^Saved at/.test(document.querySelector('.status').textContent), null, { timeout: 8000 });
    check(true, 'the same when Google is too busy to answer');
  }

  section('the time runs out, and submitting');
  {
    const p = ada;
    const left = await p.evaluate(() => GMA.app.s.deadline - GMA.app.now());
    const on = (ms) => { g.skew += ms; return p.evaluate((x) => { GMA.app.skew += x; GMA.app._tick(); }, ms); };
    await on(left - 4 * MIN);
    check(/^(3:5\d|4:00) left$/.test(await p.text('.clock')) && (await p.locator('.clock.soon').count()) === 1, 'in the last five minutes the clock shows seconds: ' + (await p.text('.clock')));
    await on(3 * MIN + 20000);
    check((await p.locator('.clock.last').count()) === 1, 'and turns red in the last one');
    await go(p, 'C1');
    await on(45000);
    await p.waitForFunction(() => /Your time is up/.test(document.querySelector('h1').textContent));
    check((await p.text('.clock')) === 'Time’s up', 'then the time is up, and the last page opens');
    await go(p, 'C1');
    await p.locator('.box-area').click();
    await p.keyboard.type('Too late');
    check(!(await value(p)).includes('Too late') && (await p.locator('.box.locked').count()) === 1, 'the answers are locked');
    await go(p, 'A2');
    check(await p.locator('.choice input').first().isDisabled(), '(the choices too)');
    await p.click('.step >> nth=1'); await p.click('.step >> nth=1'); await p.click('.step >> nth=1');
    await sleep(800);
    await p.screenshot({ path: path.join(OUT, 'time-up.png') });
    await p.click('button:has-text("Submit my answers")');
    check(/Tick the statement/.test(await p.text('.error')), 'submitting needs the statement');
    await p.check('.form .tick input');
    await p.click('button:has-text("Submit my answers")');
    check(/Type the password/.test(await p.text('.error')), 'and the password');
    await p.fill('[name=assessment-password]', 'not this');
    await p.click('button:has-text("Submit my answers")');
    await p.waitForFunction(() => /is not the password/.test(document.querySelector('.error').textContent));
    check(true, 'the right one: ' + (await p.text('.error')));
    // the connection fails just then
    g.down = true;
    await p.fill('[name=assessment-password]', 'Coral Harbour');
    await p.click('button:has-text("Submit my answers")');
    await p.waitForFunction(() => /have not gone through yet/.test(document.querySelector('.error').textContent), null, { timeout: 20000 });
    const [file] = await Promise.all([p.waitForEvent('download'), p.click('button:has-text("Download a copy of my answers")')]);
    const copy = fs.readFileSync(await file.path(), 'utf8');
    check(copy.includes('Noise from the ambulances') && copy.includes(code) && !copy.includes('Why might the wristbands'), 'if it will not go through, there’s a copy to send (the answers, not the questions)');
    g.down = false;
    await p.click('button:has-text("Submit my answers")');
    await p.waitForFunction(() => /Your answers are in/.test(document.querySelector('h1').textContent), null, { timeout: 20000 });
    check((await p.text('.code')) === code, 'then they’re in, with a receipt: ' + (await p.text('.code')));
    check(!/breakfast|wristband/.test(await p.evaluate(() => JSON.stringify(localStorage))), 'the questions and answers are gone from the browser');
    await p.reload();
    await p.waitForFunction('window.GMA_READY');
    check((await p.text('h1')) === 'Your answers are in', 'a reload shows the receipt again');
    await p.click('button:has-text("Sign in as somebody else")');
    await signIn(p, '3000');
    await p.waitForFunction(() => document.querySelector('.error').textContent);
    check(/already submitted/.test(await p.text('.error')), 'and the assessment cannot be taken again');
    const r = reg(code);
    check(r.Status === 'Submitted' && r['Multiple choice (out of 2)'] === 1 && r['Times away'] === 1 && r['Pastes refused'] === 2 && /arrived at once/.test(r['Worth a look']), `the register: ${r.Status}, ${r['Multiple choice (out of 2)']} right, away ${r['Times away']}, pastes ${r['Pastes refused']}`);
    check(g.rows('MARKING_ID', 'Answers').some((x) => x[0] === code && x[3].includes('second computer')), 'the markers have the answers');
    const act = g.folders[g.props.ACTIVITY_ID].files.find((f) => f.name.startsWith(code));
    fs.writeFileSync(path.join(OUT, 'activity.docx'), act.blob.bytes);
    await p.context().close();
  }

  section('finishing early');
  {
    const p = await person();
    await start(p, '4000', 'Alan Turing');
    await go(p, 'C1');
    check((await p.text('.step >> nth=1')) === 'Finish', 'after the last question comes Finish');
    await p.click('.step >> nth=1');
    check((await p.text('.q p')).startsWith('You have not answered A1, A2, B1 or C1.'), await p.text('.q p'));
    await p.click('.check button >> nth=1');
    check((await p.text('.q-title')).includes('A2'), 'the list goes back to a question');
    await p.click('.choice >> nth=0');
    await p.click('.step >> nth=1'); await p.click('.step >> nth=1'); await p.click('.step >> nth=1');
    await p.check('.form .tick input');
    await p.fill('[name=assessment-password]', PW);
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => /Your answers are in/.test(document.querySelector('h1').textContent), null, { timeout: 20000 });
    check(/We received your answers at \d\d:\d\d/.test(await p.text('.lede')), 'an early finish: ' + (await p.text('.lede')));
    await p.context().close();
  }

  section('the practice version');
  {
    const p = await person();
    const before = g.seen.length;
    await p.open('assessment.html?practice');
    check((await p.text('.practice-tag')).startsWith('Practice version'), 'it says what it is');
    await p.fill('[name=number]', '1');
    await p.fill('[name=name]', 'Ada Lovelace');
    await p.fill('[name=assessment-password]', 'x');
    await p.click('button[type=submit]');
    await p.waitForFunction(() => document.querySelector('.error').textContent);
    check(/the password is “practice”/.test(await p.text('.error')), 'it helps with the password');
    await p.fill('[name=assessment-password]', 'practice');
    await p.click('button[type=submit]');
    await p.waitForSelector('.ticks');
    for (const t of await p.$$('.ticks input')) await t.check();
    await p.click('.btn.big');
    await p.waitForSelector('.player');
    await p.click('.choice >> nth=0');
    await go(p, 'C1');
    await type(p, 'Swap the wristbands first.');
    await p.reload();
    await p.waitForSelector('.player');
    check((await value(p)) === 'Swap the wristbands first.', 'it survives a reload');
    await sleep(2500);
    await p.click('.step >> nth=1');
    await p.check('.form .tick input');
    await p.fill('[name=assessment-password]', 'practice');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => /That’s how it works/.test(document.querySelector('h1').textContent));
    const t = await p.text('.sheet');
    check(t.includes('You chose “The pupils had never eaten breakfast before”. The right answer is “Nothing else that changed this year explains the better results”.'), 'it explains the right answers');
    check(t.includes('What we would have recorded') && /C1 was on the screen for \d+ seconds\. You typed for about \d+ seconds?: you added 26 characters and deleted none\./.test(t), 'it shows applicants their own record');
    check(g.seen.length === before, 'and nothing was sent anywhere');
    await p.screenshot({ path: path.join(OUT, 'practice-end.png'), fullPage: true });
    await p.context().close();
  }

  section('the options, and narrow windows');
  {
    const p = await person();
    await start(p, '5000', 'Rosalind Franklin');
    await p.click('button:has-text("Options")');
    await p.click('.opt label:has-text("Large") >> nth=0');
    await p.click('.opt label:has-text("White on black")');
    await p.click('.opt label:has-text("Hidden until")');
    await p.keyboard.press('Escape');
    const look = await p.evaluate(() => { const e = document.querySelector('.player'); return [e.dataset.size, e.dataset.colours, getComputedStyle(e).fontSize, getComputedStyle(document.querySelector('.one .q')).backgroundColor, document.querySelector('.clock').textContent]; });
    check(look.join() === 'large,inverted,20px,rgb(0, 0, 0),Time hidden', 'text size, colours and hiding the time: ' + look.join(', '));
    await go(p, 'C1');
    await p.click('button:has-text("Options")');
    await p.click('.opt label span:text-is("On")');
    await p.keyboard.press('Escape');
    check((await p.locator('.box-area').getAttribute('spellcheck')) === 'true', 'the spelling checker can be switched on');
    await p.screenshot({ path: path.join(OUT, 'inverted.png') });
    await p.evaluate(() => { GMA.app.prefs = { size: 'regular', colours: 'default' }; GMA.app._look(); });
    for (const [w, hh] of [[390, 844], [820, 1100], [1920, 1080]]) {
      await p.setViewportSize({ width: w, height: hh });
      for (const id of ['A1', 'B1', 'C1']) {
        await go(p, id);
        const over = await p.evaluate(() => [...document.querySelectorAll('.player *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.trail-parts')).map((e) => e.className || e.tagName).slice(0, 3));
        check(!over.length, `${w} pixels wide, ${id}: nothing sticks out ${over.join()}`);
      }
      await p.screenshot({ path: path.join(OUT, `b1-${w}.png`) });
    }
    await p.context().close();
    const q = await person({ viewport: { width: 390, height: 844 } });
    await q.open('index.html');
    check((await q.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'the first page fits a phone');
    await q.waitForTimeout(1600);
    await q.screenshot({ path: path.join(OUT, 'home-390.png'), fullPage: true });
    await q.context().close();
  }

  check(errors.length === 0, 'no errors on any page: ' + errors.join(' | '));
  check(g.errors.length === 0, 'no errors in the script: ' + g.errors.join(' | '));
  await browser.close();
  S.server.close();
  console.log(`\n${passed} checks passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
