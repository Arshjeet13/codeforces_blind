// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const CB = require('../lib/core.js');
const { contests, problems } = require('./fixtures/api_2026-12-08.json'); // latest 90 contests

const rounds = CB.buildRounds(contests, problems, Date.parse('2026-12-08T20:00:00Z'));
const idOf = (p) => `${p.contestId}${p.index}`;
// Pretend Div. 2 C, D, E... are Div. 1 A, B, C...
const fakeDiv2 = async (id) => {
  const round = rounds.find((r) => r.contests.some((c) => c.id === id));
  const div1 = round.contests.find((c) => c.div === '1').id;
  const shared = round.problems.filter((p) => p.contestId === div1).sort((a, b) => (a.index < b.index ? -1 : 1)).slice(0, 4);
  return Object.fromEntries(shared.map((p, i) => [CB.norm(p.name), 'CDEF'[i]]));
};
const pick = (filter = {}, opts = {}) => CB.pickProblem({
  rounds, filter: { divisions: [], letters: [], ratingMin: null, ratingMax: null, includeUnrated: false, ...filter },
  isSolved: () => false, isGivenUp: () => false, div2Letters: {}, loadDiv2: fakeDiv2, rand: Math.random, ...opts,
});

test('contest names are classified', () => {
  const cases = {
    'Codeforces Round 1133 (Div. 1)': '1', 'Codeforces Round 1139 (Div. 2)': '2', 'Codeforces Round 1138 (Div. 3)': '3',
    'Codeforces Round 1134 (Div. 4)': '4', 'WorldQuant Round 1 (Codeforces Round 1128, Div. 1 + Div. 2)': '1+2',
    'Educational Codeforces Round 196 (Rated for Div. 2)': 'edu', 'Codeforces Global Round 28': '1+2',
    'Good Bye 2025': '1+2', 'Hello 2026': '1+2', 'Kotlin Heroes: Episode 15': null, 'April Fools Day Contest 2026': null,
    '2026 ICPC Asia Pacific Championship - Online Mirror (Unrated, Online Mirror, ICPC Rules, Teams Preferred)': null,
  };
  for (const [name, div] of Object.entries(cases)) assert.equal(CB.divisionOf(name), div, name);
});

test('a Div. 1 / Div. 2 pair is one round, newest round first', () => {
  assert.deepEqual(rounds[0].contests.map((c) => c.id), [2294]);
  const pair = rounds.find((r) => r.contests.some((c) => c.id === 2279));
  assert.deepEqual(pair.contests.map((c) => c.id).sort(), [2279, 2280]);
  assert.equal(CB.div2Of(pair).id, 2280);
});

test('contests that ended less than a day ago are left out', () => {
  const c = [{ id: 1, name: 'Codeforces Round 1 (Div. 2)', start: 1000, duration: 100 }];
  const p = [{ contestId: 1, index: 'A', name: 'x' }];
  assert.equal(CB.buildRounds(c, p, 1100e3 + CB.DAY_MS - 1).length, 0);
  assert.equal(CB.buildRounds(c, p, 1100e3 + CB.DAY_MS).length, 1);
});

test('the newest 30 rounds are finished before the next 30; given-up problems come last', async () => {
  const solved = new Set();
  const first30 = rounds.slice(0, 30).flatMap((r) => r.problems.map(idOf));
  const gaveUp = first30[5];
  const opts = { isSolved: (p) => solved.has(idOf(p)), isGivenUp: (p) => idOf(p) === gaveUp };
  const order = [];
  for (let i = 0; i < first30.length; i++) {
    const id = idOf((await pick({}, opts)).problem);
    order.push(id);
    solved.add(id);
  }
  assert.deepEqual([...order].sort(), [...first30].sort());
  assert.equal(order.at(-1), gaveUp);
  assert.ok(!first30.includes(idOf((await pick({}, opts)).problem)));
});

test('rating filter skips unrated problems, and unrated rounds do not use up the 30', async () => {
  const solved = new Set();
  const seen = new Set();
  const opts = { isSolved: (p) => solved.has(idOf(p)) };
  const rated = rounds.filter((r) => r.problems.some((p) => p.rating)).slice(0, 30);
  const want = rated.flatMap((r) => r.problems).filter((p) => p.rating >= 1600 && p.rating <= 1900).length;
  for (let i = 0; i < want; i++) {
    const m = await pick({ ratingMin: 1600, ratingMax: 1900 }, opts);
    assert.ok(m.problem.rating >= 1600 && m.problem.rating <= 1900);
    solved.add(idOf(m.problem));
    seen.add(m.round);
  }
  for (const r of seen) assert.ok(rated.includes(r));
});

test('unrated problems can be included on request', async () => {
  const m = await pick({ ratingMin: 3400, includeUnrated: true }, { isSolved: (p) => p.contestId !== 2294 });
  assert.equal(m.problem.contestId, 2294);
  assert.equal(await pick({ ratingMin: 3400 }, { isSolved: (p) => p.contestId !== 2294 }), null);
});

test('letter and division filters see a shared problem under both of its letters', async () => {
  const only = (id) => ({ isSolved: (p) => idOf(p) !== id });
  const asDiv2C = await pick({ divisions: ['2'], letters: ['C'] }, only('2279A'));
  assert.equal(CB.placesText(asDiv2C.places), 'Div. 1 A = Div. 2 C');
  assert.ok(await pick({ divisions: ['1'], letters: ['A'] }, only('2279A')));
  assert.equal(await pick({ divisions: ['1'], letters: ['C'] }, only('2279A')), null);
  assert.equal(await pick({ divisions: ['2'] }, only('2279F')), null); // Div. 1 only
  assert.ok(await pick({ letters: ['D'] }, only('2277D2'))); // D covers D1 and D2
});

test('Div. 2 pages are only loaded when letters or divisions matter', async () => {
  const loadDiv2 = () => assert.fail('should not load');
  await pick({}, { loadDiv2 });
  await pick({ ratingMin: 1500 }, { loadDiv2 });
});

test('parseContestPage reads names and letters', () => {
  const html = `<a href="/contest/5/problem/B1"> B1 </a> <a href="/contest/5/problem/B1"><!-- -->Cats &amp; Dogs (Easy Version)<!-- --></a>
    <a href="/contest/6/problem/A">Other</a>`;
  assert.deepEqual(CB.parseContestPage(html, 5), { [CB.norm('Cats & Dogs (Easy Version)')]: 'B1' });
});

test('judgeRows ignores old submissions and sees judging and AC', () => {
  const row = (creationTimeSeconds, verdict) => ({ creationTimeSeconds, verdict });
  assert.deepEqual(CB.judgeRows([row(9, 'OK'), row(8, 'WRONG_ANSWER'), row(1, 'OK')], 5000), { count: 2, acAt: 9000, judging: false });
  assert.deepEqual(CB.judgeRows([row(9, 'TESTING'), row(1, 'OK')], 5000), { count: 1, acAt: null, judging: true });
  assert.equal(CB.judgeRows([row(9)], 5000).judging, true);
});

test('labels are stripped from headings and links, names are kept', () => {
  assert.equal(CB.stripLabel('A. Reverse and Double'), 'Reverse and Double');
  assert.equal(CB.stripLabel('D2. Hard One'), 'Hard One');
  assert.equal(CB.stripLabel('2279A - Reverse and Double'), 'Reverse and Double');
  assert.equal(CB.stripLabel('B1 - X'), 'X');
  assert.equal(CB.stripLabel('A-B Palindromes'), 'A-B Palindromes');
  assert.equal(CB.stripLabel('Reverse and Double'), 'Reverse and Double');
});

test('both kinds of problem URL are parsed', () => {
  assert.deepEqual(CB.parseProblemPath('/problemset/problem/2279/A'), { contestId: 2279, index: 'A' });
  assert.deepEqual(CB.parseProblemPath('/contest/2277/problem/D2'), { contestId: 2277, index: 'D2' });
  assert.equal(CB.parseProblemPath('/contest/2277'), null);
});

test('throttle spaces calls apart', async () => {
  let t = 0;
  const starts = [];
  const throttle = CB.makeThrottle(2100, () => t, async (ms) => { t += ms; });
  await Promise.all([1, 2, 3].map(() => throttle(async () => starts.push(t))));
  assert.deepEqual(starts, [0, 2100, 4200]);
});

test('export has every field', () => {
  const r = {
    id: '2279A', name: 'Reverse and Double', contestName: 'Codeforces Round 1133 (Div. 1)', rating: null, outcome: 'solved',
    places: [{ contestId: 2279, index: 'A', div: '1' }, { contestId: 2280, index: 'C', div: '2' }],
    openedAt: 0, endedAt: 3133000, note: 'one\ntwo',
  };
  assert.equal(CB.toMarkdown({ '2279A': r }), [
    '# Codeforces blind practice notes', '', '## 2279A - Reverse and Double', '- Contest: Codeforces Round 1133 (Div. 1)',
    '- Problem: Div. 1 A = Div. 2 C', '- Rating: not rated yet', '- Time taken: 52:13', '- Result: solved', '- Note: one two', '',
  ].join('\n'));
});

test('sheetRow formats a solved record for the sheet', () => {
  const r = { id: '2144D', contestId: 2144, index: 'D', rating: 1700, openedAt: 0, endedAt: 5000, outcome: 'solved', note: ' harmonic sum \n' };
  assert.deepEqual(CB.sheetRow(r), {
    site: 'codeforces', id: '2144D', rating: 1700, endedAt: 5000, note: 'harmonic sum',
    link: 'https://codeforces.com/contest/2144/problem/D',
  });
});

test('unsynced picks solved records whose note changed since upload', () => {
  const recs = {
    a: { id: 'a', outcome: 'solved', note: '' },
    b: { id: 'b', outcome: 'solved', note: 'x', sheetNote: 'x' },
    c: { id: 'c', outcome: 'solved', note: 'y', sheetNote: 'x' },
    d: { id: 'd', outcome: 'gave up', note: 'z' },
  };
  assert.deepEqual(CB.unsynced(recs).map((r) => r.id), ['a', 'c']);
});

test('pickProblem reports progress for the batch it picks from', async () => {
  const firstBatch = rounds.slice(0, 30);
  const solvedRound = firstBatch[0];
  const res = await pick({}, { isSolved: (p, r) => r === solvedRound });
  const total = firstBatch.reduce((n, r) => n + r.problems.length, 0);
  assert.equal(res.progress.number, 1);
  assert.equal(res.progress.ids.length, total);
  assert.equal(res.progress.doneIds.length, solvedRound.problems.length);
  const ids = firstBatch.flatMap((r) => r.contests.map((c) => c.id));
  assert.equal(res.progress.newest, Math.max(...ids));
  assert.equal(res.progress.oldest, Math.min(...ids));
  // Once the first batch is all solved, progress moves to batch 2.
  const next = await pick({}, { isSolved: (p, r) => firstBatch.includes(r) });
  assert.equal(next.progress.number, 2);
  assert.equal(next.progress.doneIds.length, 0);
});
