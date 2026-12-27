/** @OnlyCurrentDoc */  // asks Google for access to this spreadsheet only
// Paste this into your Google Sheet: Extensions > Apps Script, replace everything, save,
// then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
//
// Writes to the first tab, in this layout (the header is added only if the tab is empty):
//   A Date | B Problem (site) | C Problem Link | D Rating | E Solved on your own | F Learnings | G General ideas
// A new AC adds a row: date, site ("atcoder" or "codeforces"), link (filled green), the rating coloured
// like that rank, "Yes" and your note. G is left for you. Both the AtCoder and Codeforces blind
// extensions can use the same deployment.
// If the link is already in column C, only Learnings (and a missing rating) is updated, so anything
// else you edit by hand stays.
//
// fillRatings() colours every rating already in column D, and fills empty ones from the Codeforces API
// and AtCoder Problems.
// Run it from the editor (pick it in the function list, click Run). Codeforces ratings often appear
// days after a contest, so run it again later, or add a daily trigger for it (Triggers, the clock icon).

const HEADERS = ['Date', 'Problem', 'Problem Link', 'Rating', 'Solved on your own', 'Learnings', 'General ideas'];
const LINK_COL = 3;
const RATING_COL = 4;
const NOTE_COL = 6;
const SOLVED_GREEN = '#00ff00';

function doPost(e) {
  const r = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sheet.getLastRow() === 0) sheet.appendRow(HEADERS);
    const links = sheet.getRange(1, LINK_COL, sheet.getLastRow(), 1).getValues().map((v) => String(v[0]).trim());
    const i = links.indexOf(r.link);
    let row;
    if (i >= 0) {
      row = i + 1;
      sheet.getRange(row, NOTE_COL).setValue(r.note);
    } else {
      sheet.appendRow([new Date(r.endedAt), r.site || 'atcoder', r.link, '', 'Yes', r.note]);
      row = sheet.getLastRow();
      sheet.getRange(row, 1).setNumberFormat('dd-mm-yy');
      sheet.getRange(row, LINK_COL).setBackground(SOLVED_GREEN);
      sheet.getRange(row, NOTE_COL).setWrap(true);
    }
    const cell = sheet.getRange(row, RATING_COL);
    if (typeof r.rating === 'number' && asRating(cell.getValue()) === '') writeRating(cell, r.rating, r.site || 'atcoder');
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}

function fillRatings() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const last = sheet.getLastRow();
  const links = sheet.getRange(1, LINK_COL, last, 1).getValues().map((v) => String(v[0]).trim());
  const ratings = sheet.getRange(1, RATING_COL, last, 1).getValues().map((v) => asRating(v[0]));
  let cf = null;
  let ac = null;
  let filled = 0;
  for (let i = 1; i < last; i++) {
    const p = parseLink(links[i]);
    if (!p) continue;
    if (typeof ratings[i] === 'number') {
      writeRating(sheet.getRange(i + 1, RATING_COL), ratings[i], p.site); // just colour it
      continue;
    }
    if (ratings[i] !== '') continue;
    let rating;
    if (p.site === 'codeforces') {
      cf = cf || codeforcesRatings();
      rating = cf[p.key];
    } else {
      ac = ac || atcoderDifficulties();
      rating = ac[p.key];
    }
    if (typeof rating !== 'number') continue;
    writeRating(sheet.getRange(i + 1, RATING_COL), rating, p.site);
    filled++;
  }
  Logger.log(`Filled ${filled} rating(s).`);
}

// A rating cell as a number, '' if it only holds spaces, or the text itself otherwise (then left alone).
function asRating(v) {
  const t = String(v).trim();
  if (t === '') return '';
  return /^\d+$/.test(t) ? Number(t) : t;
}

function parseLink(link) {
  let m = /codeforces\.com\/(?:contest|gym)\/(\d+)\/problem\/(\w+)/.exec(link) ||
    /codeforces\.com\/problemset\/problem\/(\d+)\/(\w+)/.exec(link);
  if (m) return { site: 'codeforces', key: m[1] + m[2].toUpperCase() };
  m = /atcoder\.jp\/contests\/[^/]+\/tasks\/(\w+)/.exec(link);
  if (m) return { site: 'atcoder', key: m[1] };
  return null;
}

function codeforcesRatings() {
  const body = JSON.parse(UrlFetchApp.fetch('https://codeforces.com/api/problemset.problems').getContentText());
  const out = {};
  for (const p of body.result.problems) if (p.rating) out[p.contestId + p.index] = p.rating;
  return out;
}

// AtCoder Problems difficulties, clipped the same way the site shows them.
function atcoderDifficulties() {
  const models = JSON.parse(UrlFetchApp.fetch('https://kenkoooo.com/atcoder/resources/problem-models.json').getContentText());
  const out = {};
  for (const id in models) {
    const d = models[id].difficulty;
    if (typeof d === 'number') out[id] = Math.round(d >= 400 ? d : 400 / Math.exp(1 - d / 400));
  }
  return out;
}

// Rank colours: [lowest rating, fill, text].
const CF_COLORS = [
  [2400, '#ff0000', '#ffffff'], // grandmaster and up
  [2100, '#ff8c00', '#000000'], // master, international master
  [1900, '#aa00aa', '#ffffff'], // candidate master
  [1600, '#0000ff', '#ffffff'], // expert
  [1400, '#03a89e', '#000000'], // specialist
  [1200, '#008000', '#ffffff'], // pupil
  [0, '#808080', '#ffffff'],    // newbie
];
const AC_COLORS = [
  [2800, '#ff0000', '#ffffff'],
  [2400, '#ff8000', '#000000'],
  [2000, '#c0c000', '#000000'],
  [1600, '#0000ff', '#ffffff'],
  [1200, '#00c0c0', '#000000'],
  [800, '#008000', '#ffffff'],
  [400, '#804000', '#ffffff'],
  [0, '#808080', '#ffffff'],
];

function writeRating(cell, rating, site) {
  const [, fill, text] = (site === 'codeforces' ? CF_COLORS : AC_COLORS).find(([min]) => rating >= min);
  cell.setValue(rating).setBackground(fill).setFontColor(text).setFontWeight('bold').setHorizontalAlignment('center');
}
