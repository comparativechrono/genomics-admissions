# Setting up the assessment

You need the Google account whose Drive should receive the applicants' work, the two files [Code.gs](Code.gs) (in this folder) and `Paper.gs` (private: it was sent to you separately), and about 20 minutes.

Keep `Paper.gs` out of this repository. It has the questions and the answers, and the repository is public.

## 1. The Google script

1. Go to [script.google.com](https://script.google.com), signed in to that account. Press **New project**, and name it (click *Untitled project*), for example *Genomic Medicine admissions*.
2. Delete what is in `Code.gs` in the editor, and paste in the whole of [Code.gs](Code.gs).
3. Press **+** beside *Files*, choose **Script**, and name the new file `Paper`. Delete what is in it, and paste in the whole of your private `Paper.gs`. Press **Save** (the disk).
4. Choose `setup` in the list of functions at the top, and press **Run**. The first time, Google asks for your permission:
   - Press **Review permissions** and choose your account.
   - If Google says that it *hasn't verified this app*, press **Advanced**, then **Go to … (unsafe)**. It's your own script, so this is expected.
   - Press **Allow**. The script needs your Drive and Sheets, and to run when you aren't there (it tidies up every ten minutes).

   The *Execution log* then gives the links to the folder, the register, and the folder to share with the markers.
5. Open the register, go to its *Settings* tab, and type the password beside *Password*. Three or four unrelated words make a good one. Capitals and extra spaces don't matter when applicants type it.
6. Press **Deploy**, then **New deployment**. Under *Select type* (the cog), choose **Web app**. Set *Execute as* to **Me** and *Who has access* to **Anyone**, and press **Deploy**. Copy the **Web app URL**, which ends in `/exec`.
7. Open that address in a private window, where you aren't signed in to Google. It should show `"ok":true`. (`"ready"` is true once there is a password and somebody on the *Candidates* tab.) If Google asks you to sign in, *Who has access* isn't *Anyone*: change it under **Deploy → Manage deployments**.

If *Anyone* isn't offered, the account's administrator has switched it off. Ask them. Applicants' work is personal data, so check with your institution before you use a personal account instead.

## 2. The site

1. Put the address into `script: ''` in [assets/js/config.js](../assets/js/config.js), between the quotation marks, and commit the change. (On GitHub, open the file and press the pencil.)
2. On GitHub, open **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then **main** and **/ (root)**, and press **Save**. In a minute or two the site is at `https://comparativechrono.github.io/genomics-admissions/`.

## 3. A trial run

1. On the site, run **Check this computer**. Until you have listed some applicants, it says that the assessment has not been set up yet. Every other line should have a tick.
2. Sign in with the application number `TEST1` and its own password, which is on the *Candidates* tab of the register. Take the whole assessment, and submit it. `TEST1` works at any time, as often as you like. If colleagues want to try it too, add lines for `TEST2` and so on, each with a password of its own.
3. Look at the register, the marking sheet and the two Word documents in the folder. Put a few marks in *Marker 1* and *Marker 2*, run `tidyUp` in the script's editor (or wait ten minutes), and look at the *Results* tab.
4. When you've finished, delete the test lines from the register and the marking sheet, and the test documents.

Ask a colleague in another country, or on another network, to run the check too.

## 4. Before each round

In the register:

- ***Candidates*** is the list of applicants. Paste in their application numbers and, if you like, their names. Nobody else can start. If there is a name, the applicant has to type one that shares a word with it. *Extra time* is a percentage: 25 gives 57 minutes for 45.
- ***Settings*** has the password, and the opening and closing times (London time). Nobody can start outside them. Anyone who starts before the closing time keeps all their time. The first page of the site shows these times in the reader's own time zone, so look there to check them. Keep the list switched on (*Only people on the Candidates tab: Yes*). Without it, an applicant could look at the questions under a made-up number first.
- **A password for each applicant** is safer than a shared one, because a shared one can be passed on. When everyone is on *Candidates*, run `makePasswords` in the script's editor. It fills in the *Own password* column, and each applicant then needs their own.

Changes in the register take effect within a minute. You don't need to deploy again. The register shows the passwords, so share it only with people who may know them.

Share the folder *For markers (no names)* with the markers, and nothing else.

**If somebody has trouble on the day,** they can sign in again on any computer, and carry on with the time that is left. To let them start afresh with all their time, add a line to *Candidates* with their number and a letter (`12345B` for `12345`), and ask them to sign in with that.

## 5. Afterwards

- The register's *Status* column says who has submitted, who was late, and whose last saved copy was used because they never submitted.
- Markers fill in their own tab of the marking sheet, without looking at each other's. The *Results* tab of the register follows within ten minutes.
- Look at *Worth a look* only after the marking is finished, so that it can't influence the marks.
- **Another year:** run `startNewRound`, change the paper, and run `setup`, which makes a new folder and a new register. Put a new password and the new applicants in it, and publish a new version of the script as below.

## Changing the paper

Edit the file `Paper` in the Apps Script project, run `setup` (it checks the paper, and says if something is wrong), then publish it: **Deploy → Manage deployments**, the pencil, *Version:* **New version**, **Deploy**. The address stays the same. (A **New deployment** would have a new address.) Changes to `Code.gs` are published in the same way.

A paper has a title, the minutes, `checkMinutes` (for checking at the end) and its `parts`, whose minutes must add up. Each part has its `questions`, and may have a `passage` that stays on the screen beside them. A question has an `id`, a `title`, its `text` (HTML, which can include a table), its `marks`, and one of three types:

| `type` | What the applicant does | What it needs |
| --- | --- | --- |
| `choice` | Chooses one option | `options` (each with an `id` and its text, `t`), the `answer` (the id of the right one) and `why`. The options are shuffled for each applicant, unless `keepOrder` is true |
| `list` | Fills in several short boxes | `boxes` (how many), `words` (the most in each), `boxLabel` |
| `text` | Writes one answer | `words` (the most), `lines` (the height of the box) |

`criteria` are the columns of the marking sheet, and `look` says from what point the register mentions something as worth a look. Neither these nor the answers are ever sent to applicants. If you change the questions or the criteria after somebody has started, run `startNewRound` and `setup` to have sheets that match.

## What the script can do

It runs as you. Anyone with its address can ask it whether the assessment is open. Only somebody on the list, with the right password, can start an attempt, and a page can save or submit only its own attempt, with a key that the script gave it. After ten wrong passwords for one application number, that number waits ten minutes. What an applicant types as the password isn't kept. The script keeps a scrambled form of it, to check it again when they submit.

`node test/script.test.js` runs it with stand-ins for Google's services.
