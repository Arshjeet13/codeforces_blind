# Codeforces Blind Practice

Codeforces is where I do a lot of my practice. There is a huge archive of problems, and new rounds come out all the time.

While practicing, I don't want the contest or the problem letter to affect my mindset. So I used claude to build this chrome
extension that opens a random problem I haven't solved, on the normal Codeforces site, with the letter
and the contest hidden. When I get AC, it shows me what the problem was.

I also made one for AtCoder: [AtCoder Blind Practice](https://github.com/Arshjeet13/atcoder_blind).

## Screenshots

**The popup:** every filter is optional.

![The extension popup with the Next blind problem button, filters and settings](screenshots/popup.png)

## What it does

- Opens a random unsolved Codeforces problem with its letter, contest, rating, tags and URL hidden.
- Lets you filter by rating, letter (A to I) and division. Leave a filter empty for "any".
- Starts a thinking timer (75 minutes by default) and locks the announcement and editorial until it ends.
- Notices when you get AC, then shows the contest, letter, rating and time taken.
- Gives you a box for a short note on each problem, and exports all your notes as a markdown file.

It never submits code for you. Use the **Submit** tab at the top of the blind problem's page, or the
Submit box in its sidebar. Both already know which problem it is.

## Install

You need Google Chrome and a Codeforces account. There is nothing to build.

1. Download this project. On GitHub, click **Code > Download ZIP** and unzip it, or clone it with git.
   Put the folder somewhere permanent, because Chrome loads the extension from it.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.
5. Click the puzzle icon in the toolbar and pin **Codeforces Blind Practice**.
6. Log in to [codeforces.com](https://codeforces.com) and open or refresh any page there.
7. Open the extension. Your handle should be filled in; if not, type it.
8. Pick any filters you want and click **Next blind problem**. The first click loads your submission
   history, which can take a few seconds. With a letter or division filter it can take about 30 seconds.

**To update:** replace the files in the same folder, click the reload icon on the extension's card in
`chrome://extensions`, and refresh your Codeforces tabs. Don't click **Remove**: that deletes your notes.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Rating | any | Minimum, maximum or both |
| Include problems with no rating yet | off | Only matters with a rating set. New problems can be any difficulty |
| Letters | any | Any mix of A to I. "D" also covers D1 and D2 |
| Division | any | Div. 1, Div. 2, Div. 3, Div. 4, Div. 1 + Div. 2, Educational |
| Codeforces handle | detected | Used to look up which problems you have solved |
| Thinking timer | 75 minutes | Locks the announcement and editorial until it ends. With 0 they stay locked until you reveal |
| Google Sheet web app URL | empty | Optional. Logs every AC and its note to a Google Sheet (see below) |

Changing the timer affects the next problem, not the current one. The narrower your filters, the less
blind it is: if you only allow 1800-rated Ds, you already know what you are getting.

## Logging solves to a Google Sheet (optional)

After each AC the extension adds a row to the first tab of your sheet, in these columns:

| Date | Problem | Problem Link | Rating | Solved on your own | Learnings | General ideas |
| --- | --- | --- | --- | --- | --- | --- |
| date of the AC | `codeforces` | link (filled green) | rating, coloured by rank | `Yes` | your note | left for you |

When you edit the note, only that problem's Learnings cell is updated, so anything you change by hand
stays. AtCoder rows use the AtCoder Problems difficulty and AtCoder colours; Codeforces rows use the
problem rating and Codeforces rank colours.

To colour the ratings already in the sheet and fill in missing ones (older rows, or Codeforces problems
rated after you solved them), open the Apps Script editor, pick `fillRatings` in the function list and click **Run**. You can
also add a daily trigger for it under **Triggers** (the clock icon). Problems you gave up on are not logged. Solves from before you set this up are uploaded the first
time. The [AtCoder version](https://github.com/Arshjeet13/atcoder_blind) can log to the same sheet
with the same web app URL. If your sheet uses different columns, change the `appendRow` line in `sheets/Code.gs`.

1. Open (or create) the Google Sheet. A header row is added if its first tab is empty.
2. Click **Extensions → Apps Script**. Delete what is there, paste in [`sheets/Code.gs`](sheets/Code.gs) and save.
3. Click **Deploy → New deployment**. Under **Select type** (the gear) choose **Web app**. Set
   **Execute as** to **Me** and **Who has access** to **Anyone**, then click **Deploy**.
4. Google asks you to authorize the script. It says the app is unverified, because you wrote it:
   click **Advanced → Go to (project name)** and allow it. The script can only edit this spreadsheet.
5. Copy the **Web app URL** (it ends in `/exec`) and paste it into the extension popup.

Keep that URL private: anyone who has it can add rows to your sheet. If it leaks, archive the deployment
(**Deploy → Manage deployments**) and make a new one. If an upload fails, the popup says why and it
retries the next time you solve a problem or edit a note.

## How problems are chosen

- They are served 30 contests at a time, newest first. Once you have solved every problem that matches
  your filters in the newest 30, you move on to the next 30. New contests join the first batch.
- With a division selected, it is the last 30 contests of that division.
- A Div. 1 / Div. 2 pair counts as one contest. A problem shared by both matches under either letter,
  and the reveal shows both, like "Div. 1 A = Div. 2 C".
- Within a batch the pick is random.
- The popup shows a progress bar for the batch you are on: which contests it spans and how many of its
  problems that match your filters you have solved. It is worked out each time you click **Next blind
  problem**, so after changing filters it updates on the next problem.
- Problems you give up on come back once nothing else is left in their batch.
- Problems you solved outside the extension are skipped too. Your submissions are checked every time
  you click **Next blind problem**.
- Codeforces can take weeks to rate new problems. With a rating filter, unrated problems are skipped
  until they get a rating, and unrated rounds don't use up the 30.
- Only regular rounds that ended at least a day ago are used. Kotlin Heroes, ICPC mirrors, April Fools
  and some sponsor rounds with no division in their name are left out.

## Good to know

- The contest's own pages, like its dashboard and standings, are not changed and can give it away.
  Hovering over a submission ID also shows the contest number in the link.
- This hides things from accidental glances. It does not try to stop you from looking them up.
- Settings, notes and results stay in your browser, unless you set up the Google Sheet. Apart from that sheet, the extension only talks to codeforces.com.

## Development

Plain JavaScript, Manifest V3, no dependencies. With Node.js installed, run the tests with:

```
node --test
```

## Credits

Problem, rating and submission data come from the [Codeforces API](https://codeforces.com/apiHelp).
This is an unofficial project and is not affiliated with Codeforces.
