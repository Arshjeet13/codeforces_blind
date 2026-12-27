// Pure helpers shared by the service worker, content script, popup and Node tests.
// Classic script: defines globalThis.CB, and module.exports when loaded by Node.
(function () {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const BATCH_ROUNDS = 30;
  const DIVISIONS = { 1: 'Div. 1', 2: 'Div. 2', '1+2': 'Div. 1 + Div. 2', 3: 'Div. 3', 4: 'Div. 4', edu: 'Educational' };

  // Contest name -> key of DIVISIONS, or null for anything that is not a regular round
  // (Kotlin Heroes, ICPC mirrors, April Fools, ...).
  function divisionOf(name) {
    if (/Educational/.test(name)) return 'edu';
    if (/Div\.? ?1\s*\+\s*Div\.? ?2/.test(name)) return '1+2';
    const m = /Div\.? ?([1-4])/.exec(name);
    if (m) return m[1];
    if (/Global Round|CodeTON Round|^Good Bye|^Hello \d|Codeforces (Beta )?Round/.test(name)) return '1+2';
    return null;
  }

  // Compares problem names across the API and HTML pages (entities, punctuation, spacing).
  function norm(name) {
    return name.replace(/&#?\w+;/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  }

  // Newest first. Contests starting at the same moment (a Div. 1 / Div. 2 pair) are one round.
  // Codeforces lists a problem shared by such a pair only once, under Div. 1.
  function buildRounds(contests, problems, nowMs) {
    const byContest = new Map();
    for (const p of problems) {
      if (!byContest.has(p.contestId)) byContest.set(p.contestId, []);
      byContest.get(p.contestId).push(p);
    }
    const rounds = new Map();
    for (const c of contests) {
      const div = divisionOf(c.name);
      if (!div || !byContest.has(c.id) || (c.start + c.duration) * 1000 > nowMs - DAY_MS) continue;
      if (!rounds.has(c.start)) rounds.set(c.start, { start: c.start, contests: [], problems: [] });
      const r = rounds.get(c.start);
      r.contests.push({ id: c.id, name: c.name, div });
      r.problems.push(...byContest.get(c.id));
    }
    return [...rounds.values()].sort((a, b) => b.start - a.start);
  }

  // The Div. 2 contest of a Div. 1 / Div. 2 pair, whose page lists the shared problems' letters.
  function div2Of(round) {
    return round.contests.some((c) => c.div === '1') ? round.contests.find((c) => c.div === '2') : undefined;
  }

  // Contest page HTML -> { normalized name: index }.
  function parseContestPage(html, contestId) {
    const out = {};
    const re = new RegExp(`<a[^>]*href="/contest/${contestId}/problem/(\\w+)[^"]*"[^>]*>([\\s\\S]*?)</a>`, 'g');
    for (const m of html.matchAll(re)) {
      const text = m[2].replace(/<!--[\s\S]*?-->|<[^>]*>/g, '').trim();
      if (text && text !== m[1]) out[norm(text)] = m[1];
    }
    return out;
  }

  // Every place a problem appears: its own contest, plus Div. 2 when it is shared.
  function appearances(problem, round, div2Letters) {
    const own = round.contests.find((c) => c.id === problem.contestId);
    const list = [{ contestId: own.id, index: problem.index, div: own.div }];
    const d2 = div2Of(round);
    const index = d2 && d2.id !== own.id && div2Letters[d2.id]?.[norm(problem.name)];
    if (index) list.push({ contestId: d2.id, index, div: '2' });
    return list;
  }

  // Works through the rounds 30 at a time, newest first, and picks uniformly from the first batch
  // that still has an unsolved match. Given-up problems return once nothing else is left there.
  // filter: { divisions, letters, ratingMin, ratingMax, includeUnrated }; empty or null = no limit.
  // loadDiv2(contestId) -> { normalized name: index }, only called when letters or divisions matter.
  // The pick carries progress for its batch: every matching problem id and the ones solved so far.
  async function pickProblem({ rounds, filter, isSolved, isGivenUp, div2Letters, loadDiv2, rand }) {
    const { divisions, letters, ratingMin, ratingMax, includeUnrated } = filter;
    const byRating = ratingMin != null || ratingMax != null;
    const ratingOk = (p) =>
      !byRating || (p.rating ? p.rating >= (ratingMin ?? 0) && p.rating <= (ratingMax ?? Infinity) : includeUnrated);
    const eligible = rounds.filter((r) =>
      (!divisions.length || r.contests.some((c) => divisions.includes(c.div))) &&
      // Rounds Codeforces has not rated yet should not use up the 30.
      (!byRating || includeUnrated || r.problems.some((p) => p.rating)));
    for (let i = 0; i < eligible.length; i += BATCH_ROUNDS) {
      const batch = eligible.slice(i, i + BATCH_ROUNDS);
      // Whole batches that are already solved are skipped without loading any pages.
      if (!batch.some((round) => round.problems.some((p) => ratingOk(p) && !isSolved(p, round)))) continue;
      const matches = [];
      const ids = [];
      const doneIds = [];
      for (const round of batch) {
        const all = round.problems.filter(ratingOk);
        if (!all.length) continue;
        const d2 = div2Of(round);
        if (d2 && !div2Letters[d2.id] && (letters.length || divisions.length)) div2Letters[d2.id] = await loadDiv2(d2.id);
        for (const problem of all) {
          const places = appearances(problem, round, div2Letters);
          if (!places.some((a) => (!divisions.length || divisions.includes(a.div)) &&
              (!letters.length || letters.includes(a.index[0])))) continue;
          const id = `${problem.contestId}${problem.index}`;
          ids.push(id);
          if (isSolved(problem, round)) doneIds.push(id);
          else matches.push({ problem, round, places });
        }
      }
      const fresh = matches.filter((m) => !isGivenUp(m.problem));
      const from = fresh.length ? fresh : matches;
      if (from.length) {
        const contestIds = batch.flatMap((r) => r.contests.map((c) => c.id));
        const progress = {
          number: i / BATCH_ROUNDS + 1, newest: Math.max(...contestIds), oldest: Math.min(...contestIds), ids, doneIds,
        };
        return { ...from[Math.floor(rand() * from.length)], progress };
      }
    }
    return null;
  }

  // Serializes calls so consecutive ones start at least gapMs apart.
  function makeThrottle(gapMs, now, sleep) {
    let chain = Promise.resolve();
    let lastStart = -Infinity;
    return function (fn) {
      const run = chain.then(async () => {
        const wait = lastStart + gapMs - now();
        if (wait > 0) await sleep(wait);
        lastStart = now();
        return fn();
      });
      chain = run.catch(() => {});
      return run;
    };
  }

  // rows: user.status submissions for one problem. Anything before openedAt is ignored.
  function judgeRows(rows, openedAt) {
    const mine = rows.filter((r) => r.creationTimeSeconds * 1000 >= openedAt);
    const acs = mine.filter((r) => r.verdict === 'OK').map((r) => r.creationTimeSeconds * 1000);
    return {
      count: mine.length,
      acAt: acs.length ? Math.min(...acs) : null,
      judging: mine.some((r) => !r.verdict || r.verdict === 'TESTING' || r.verdict === 'SUBMITTED'),
    };
  }

  // "/problemset/problem/2279/A" or "/contest/2279/problem/A" -> { contestId, index }.
  function parseProblemPath(path) {
    const m = /^\/problemset\/problem\/(\d+)\/(\w+)\/?$/.exec(path) || /^\/contest\/(\d+)\/problem\/(\w+)\/?$/.exec(path);
    return m ? { contestId: Number(m[1]), index: m[2].toUpperCase() } : null;
  }

  // "A. Reverse and Double", "2279A - Reverse and Double", "A - Reverse and Double" -> name only.
  function stripLabel(text) {
    return text.replace(/^\s*(?:\d+\s*)?[A-Z]\d*\s*(?:\.|\s-)\s+/, '');
  }

  function placesText(places) {
    return places.map((a) => `${DIVISIONS[a.div]} ${a.index}`).join(' = ');
  }

  function formatDuration(ms) {
    if (!(ms >= 0)) return '?';
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function toMarkdown(records) {
    const lines = ['# Codeforces blind practice notes', ''];
    for (const r of Object.values(records).sort((a, b) => a.endedAt - b.endedAt)) {
      lines.push(`## ${r.id} - ${r.name}`);
      lines.push(`- Contest: ${r.contestName}`);
      lines.push(`- Problem: ${placesText(r.places)}`);
      lines.push(`- Rating: ${r.rating ?? 'not rated yet'}`);
      lines.push(`- Time taken: ${formatDuration(r.endedAt - r.openedAt)}`);
      lines.push(`- Result: ${r.outcome}`);
      lines.push(`- Note: ${(r.note || '').replace(/\s*\n\s*/g, ' ').trim()}`);
      lines.push('');
    }
    return lines.join('\n');
  }

  // One sheet row per solved problem; sheets/Code.gs writes these fields.
  function sheetRow(r) {
    return {
      site: 'codeforces', id: r.id, rating: r.rating ?? null, endedAt: r.endedAt, note: (r.note || '').trim(),
      link: `https://codeforces.com/contest/${r.contestId}/problem/${r.index}`,
    };
  }

  // Solved records whose current note has not reached the sheet yet.
  const unsynced = (records) => Object.values(records).filter((r) => r.outcome === 'solved' && r.sheetNote !== (r.note || ''));

  const CB = {
    DAY_MS, DIVISIONS, divisionOf, norm, buildRounds, div2Of, parseContestPage, appearances, pickProblem, makeThrottle,
    judgeRows, parseProblemPath, stripLabel, placesText, formatDuration, toMarkdown,
    sheetRow, unsynced,
  };
  globalThis.CB = CB;
  if (typeof module !== 'undefined') module.exports = CB;
})();
