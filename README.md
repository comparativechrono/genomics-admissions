# Genomic Medicine admissions assessment

A 45-minute online assessment for applicants to the MPhil and the MRes in Genomic Medicine. Applicants sign in with a password, work through the questions in their browser, and type the password again to submit. Their answers go to a folder in the course's Google Drive: without names for the markers, and with names, times and marks in a register for the admissions team.

It grew out of the *Supervision work* tab and the hand-in script of the [BMS supervisions](https://github.com/comparativechrono/BMS-supervisions).

> **This repository is public, and so is the site.** The questions, the answers, the marking criteria and the password are never in it. They live in a private Google Apps Script project, which gives an applicant the questions only once the password is right and the clock has started. `.gitignore` keeps `Paper.gs`, the file that holds them, from being committed by accident.

## Contents

1. [Setting it up](#setting-it-up)
2. [What applicants see](#what-applicants-see)
3. [What you get](#what-you-get)
4. [AI, pasting and the record of activity](#ai-pasting-and-the-record-of-activity)
5. [Changing the wording, and the paper](#changing-the-wording-and-the-paper)
6. [Trying it on your own computer, and the tests](#trying-it-on-your-own-computer-and-the-tests)
7. [Limits worth knowing](#limits-worth-knowing)
8. [Files](#files)
9. [Credits](#credits)

## Setting it up

[google-script/README.md](google-script/README.md) goes through it step by step, in about 20 minutes: the Google script, its address in `assets/js/config.js`, GitHub Pages, and a trial run. The practice version works without any of this.

## What applicants see

| Page | What it's for |
| --- | --- |
| `index.html` | What the assessment is, what they can and can't use, what the markers look for, what is recorded, and a check of their computer (including whether it can reach Google) |
| `assessment.html?practice` | The practice version: 12 minutes, four questions, the password *practice*. It works exactly like the real thing but sends nothing. At the end it explains the answers, and shows applicants the record that the page would have kept of them |
| `assessment.html` | The assessment: sign in, the rules and an agreement to tick, the questions, the password again, and a receipt |

The picture of a chromosome is the clock. Each band is a question, as wide as the minutes suggested for it, and the amber marker shows the time now.

- **The clock is the script's, not the computer's.** Closing the page, reloading it or changing the computer's time gains nothing.
- **Work isn't lost.** Answers are kept in the browser within a second and sent to the script every 45 seconds. After a crash, an applicant signs in again, on any computer, and carries on with the time that's left.
- **When the time is up,** the answers lock. The applicant can still type the password and submit. If they never do, the last saved copy goes to the markers after 20 minutes, and the register says so.
- **Only listed applicants can start.** The register has the list, with any extra time as a percentage.
- **Access.** Text size, five colour schemes, hiding the clock and the spelling checker are in *Options*. It works with the keyboard alone and with screen readers, and the answer boxes are plain text boxes, which assistive software handles best.

## What you get

In the Google Drive folder *Genomic Medicine admissions assessment*:

- ***For markers (no names)*** is the only folder to share with the markers. It has a Word document for each applicant, named by a code, and the **Marking sheet**: one tab with all the answers side by side (so that a marker can mark one question at a time), and a tab for each marker, with a column for each criterion.
- ***Register (names, times and marks)*** is for you. Each applicant has a line with their name, status, the time spent on each question, words, times away from the page, pastes refused, the multiple-choice score, anything worth a look, and a small chart of how their writing grew. Its *Results* tab puts the markers' marks together with the names, and says where two markers disagree by two marks or more. *Candidates* is the list of applicants, with extra time and individual passwords. *Settings* has the shared password, and the opening and closing times.
- ***Activity reports (not for markers)*** has a fuller account for each applicant of how they worked.

## AI, pasting and the record of activity

The rules are on the first page, again just before the clock starts, and under *Rules* during the assessment. Applicants agree to them before they start, and confirm when they submit that the work is their own.

The answer boxes refuse text that is pasted or dropped in from anywhere else, and blocks of text that arrive without being typed. The questions can't be selected, copied or printed. Applicants can cut, copy and paste within their own answers, but only a note goes on the computer's clipboard.

The page also keeps a record of how each applicant works, and tells them so. The record is a reason to ask a question, never proof of anything. No web page can watch what happens away from it. The private marking guide says how to read the record, and what helps most.

## Changing the wording, and the paper

`assets/js/config.js` has all the wording that you're likely to change: the rules, the statements that applicants agree to, what is recorded, where to get help, and the courses. Everything in it is public.

The paper is the file `Paper` in the Apps Script project. [google-script/README.md](google-script/README.md#changing-the-paper) describes its format. The practice version's, [practice/paper.json](practice/paper.json), has the same format and can be used as a model. If you change the parts or their minutes, change `plan` in `config.js` too, which draws the picture on the first page.

## Trying it on your own computer, and the tests

With [Node](https://nodejs.org) 22 or later:

```bash
node test/serve.js                            # the whole assessment on http://localhost:8080, with stand-ins for Google
node test/serve.js --paper ../private/Paper.gs    # the same with the real paper, kept outside the repository
```

Sign in with any application number, any name and the password *coral harbour*. The "Google Drive" is in memory, and goes when the server stops.

```bash
node test/script.test.js                      # the Google script
node test/script.test.js ../private/Paper.gs  # and a real paper
npm install playwright                        # (once)
node test/site.test.js                        # the site in Chromium, as applicants would use it
```

The tests run the real `Code.gs` against stand-ins for Google's services (`test/google.js`). They can't show how Google itself behaves, so do the trial run in the set-up guide before you invite anyone. The site was tested in Chromium. Please also try the practice version in Safari and Firefox.

## Limits worth knowing

- **Applicants have to be able to reach Google.** Google's services are blocked in mainland China, and on some networks at work. The check on the first page tells applicants in advance. Anyone who can't reach it needs another arrangement, or the script's address has to be replaced by one on a server of your own that passes requests on.
- **Numbers.** Google runs up to 30 of one account's scripts at the same time. A save takes a second or two, so 200 people writing at once use about seven of them. If a great many start or submit in the same minute, the page waits and tries again by itself. One round can have about 600 applicants, because Google limits what a script may keep. `startNewRound` makes room again.
- **Personal data.** The folder holds applicants' names, answers and activity. Keep it in an account that your institution approves for applicants' data, and delete it when you would delete the rest of their applications.
- **The multiple-choice options** are in a different order for each applicant, but the questions are the same for everyone.

## Files

| | |
| --- | --- |
| `index.html`, `assessment.html` | The two pages |
| `assets/js/config.js` | The settings and the wording |
| `assets/js/assessment.js` | The assessment, from signing in to the receipt |
| `assets/js/answer.js` | The answer boxes: the word limit, and what can be pasted |
| `assets/js/activity.js` | The record of how an applicant works |
| `assets/js/link.js` | The line to the Google script, and the practice version's stand-in for it |
| `assets/js/ideogram.js`, `home.js`, `core.js` | The picture of the time, the first page, and shared helpers |
| `assets/cambridge-shield.svg` | The shield in the logo, from [genomics.cam](https://github.com/camgenomicmedicine/genomics.cam). The words beside it are at the top of `index.html` and `assessment.html` |
| `google-script/` | `Code.gs` and its settings, with the set-up guide |
| `practice/paper.json` | The practice questions |
| `test/` | The tests, the stand-ins for Google, and the local server |

There is no build step and nothing is loaded from other sites.

## Credits

Built on Tim Hearn's BMS supervisions platform. The typeface is [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next), under the SIL Open Font License (`assets/fonts/LICENSE.txt`).
