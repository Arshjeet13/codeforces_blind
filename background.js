// Service worker: all Codeforces API calls, problem selection, verdict checks, reveal.
importScripts('lib/core.js');

const SITE = 'https://codeforces.com';
const DEFAULTS = {
  handle: '', divisions: [], letters: [], ratingMin: null, ratingMax: null, includeUnrated: false, timerMin: 75,
};
const RECENT = 500;

const get = (keys) => chrome.storage.local.get(keys);
const set = (obj) => chrome.storage.local.set(obj);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The API allows one request every 2 seconds.
const throttle = CB.makeThrottle(2100, () => Date.now(), sleep);

const request = (path) => throttle(() => fetch(SITE + path, { signal: AbortSignal.timeout(60000) }));

async function api(path) {
  const res = await request(`/api/${path}`);
  const body = await res.json().catch(() => null);
  if (body?.status !== 'OK') throw new Error(body?.comment || `Codeforces returned HTTP ${res.status}`);
  return body.result;
}

async function getUser() {
  const { settings, detectedUser } = await get(['settings', 'detectedUser']);
  const user = settings?.handle || detectedUser;
  if (!user) throw new Error('Set your Codeforces handle first (or open codeforces.com while logged in).');
  return user;
}

// Contest and problem lists, refreshed daily so late ratings get picked up.
async function getData() {
  const { data } = await get('data');
  if (data && Date.now() - data.fetchedAt < CB.DAY_MS) return data;
  try {
    const contests = (await api('contest.list?gym=false&lang=en'))
      .filter((c) => c.phase === 'FINISHED')
      .map((c) => ({ id: c.id, name: c.name, start: c.startTimeSeconds, duration: c.durationSeconds }));
    const problems = (await api('problemset.problems?lang=en')).problems
      .map((p) => ({ contestId: p.contestId, index: p.index, name: p.name, rating: p.rating }));
    const fresh = { fetchedAt: Date.now(), contests, problems };
    await set({ data: fresh });
    return fresh;
  } catch (e) {
    if (data) return data;
    throw new Error(`Could not load the problem list: ${e.message}`);
  }
}

// Solved problems as "contestId|normalized name". Full history once, then only recent submissions.
async function getSolved(user) {
  let { history } = await get('history');
  if (history?.user !== user) history = null;
  const status = (count) => api(`user.status?handle=${encodeURIComponent(user)}&from=1&count=${count}&lang=en`);
  try {
    let rows = await status(history ? RECENT : 1000000);
    if (history && rows.length === RECENT && rows.at(-1).id > history.lastId) rows = await status(1000000);
    const solved = new Set(history?.solved);
    for (const r of rows) if (r.verdict === 'OK') solved.add(`${r.problem.contestId}|${CB.norm(r.problem.name)}`);
    history = { user, solved: [...solved], lastId: rows[0]?.id ?? history?.lastId ?? 0, updatedAt: Date.now() };
    await set({ history });
  } catch (e) {
    if (!history) {
      throw new Error(`Could not load your submissions (${e.message}). Not serving a problem you may already have solved.`);
    }
  }
  return history.solved;
}

// Letters of a Div. 2 round's problems, including those shared with Div. 1. Cached for good.
async function loadDiv2(contestId) {
  const { div2Letters = {} } = await get('div2Letters');
  if (div2Letters[contestId]) return div2Letters[contestId];
  const res = await request(`/contest/${contestId}`);
  const letters = res.ok ? CB.parseContestPage(await res.text(), contestId) : {};
  if (!Object.keys(letters).length) {
    throw new Error('Could not read the Div. 2 letters. Open codeforces.com in a tab, then try again.');
  }
  await set({ div2Letters: { ...div2Letters, [contestId]: letters } });
  return letters;
}

let nextInFlight = null;

// The popup uses this to tell when the stored progress was made with other filters.
const filterKey = (s) => JSON.stringify([s.divisions ?? [], s.letters ?? [], s.ratingMin ?? null, s.ratingMax ?? null, !!s.includeUnrated]);

async function nextProblem() {
  const { active, settings, records = {}, div2Letters = {} } = await get(['active', 'settings', 'records', 'div2Letters']);
  if (active) return { error: 'A blind problem is already active.' };
  const s = { ...DEFAULTS, ...settings };
  const user = await getUser();
  const data = await getData();
  const solvedKeys = await getSolved(user);

  // A shared problem may have been solved under either contest; both start at the same time.
  const start = new Map(data.contests.map((c) => [c.id, c.start]));
  const solved = new Set(solvedKeys.map((k) => {
    const [cid, name] = k.split('|');
    return `${start.get(Number(cid))}|${name}`;
  }));
  const idOf = (p) => `${p.contestId}${p.index}`;
  const pick = await CB.pickProblem({
    rounds: CB.buildRounds(data.contests, data.problems, Date.now()),
    filter: s,
    isSolved: (p, round) => records[idOf(p)]?.outcome === 'solved' || solved.has(`${round.start}|${CB.norm(p.name)}`),
    isGivenUp: (p) => records[idOf(p)]?.outcome === 'gave up',
    div2Letters, loadDiv2, rand: Math.random,
  });
  if (!pick) {
    await set({ progress: { complete: true, filterKey: filterKey(s) } });
    return { error: 'No unsolved problems match your filters.' };
  }

  const p = pick.problem;
  await set({
    active: {
      id: idOf(p), contestId: p.contestId, index: p.index, name: p.name, rating: p.rating ?? null,
      contestName: pick.round.contests.find((c) => c.id === p.contestId).name, places: pick.places,
      div2Id: CB.div2Of(pick.round)?.id ?? null, openedAt: Date.now(), timerMin: s.timerMin,
    },
    materials: null, lastReveal: null, progress: { ...pick.progress, filterKey: filterKey(s) },
  });
  await chrome.tabs.create({ url: `${SITE}/problemset/problem/${p.contestId}/${p.index}` });
  return { ok: true };
}

// One look at my latest submissions for the active problem.
async function check() {
  const { active } = await get('active');
  if (!active) return { error: 'No active problem.' };
  const rows = await api(`user.status?handle=${encodeURIComponent(await getUser())}&from=1&count=50&lang=en`);
  const contests = [active.contestId, active.div2Id];
  const mine = rows.filter((r) => contests.includes(r.problem.contestId) && CB.norm(r.problem.name) === CB.norm(active.name));
  const result = CB.judgeRows(mine, active.openedAt);
  if (result.acAt !== null) await reveal({ id: active.id, outcome: 'solved', endedAt: result.acAt });
  return result;
}

async function reveal({ id, outcome, endedAt = Date.now() }) {
  const { active, records = {}, data } = await get(['active', 'records', 'data']);
  if (active?.id !== id) return { error: 'That problem is not active.' };
  const rating = active.rating ?? data?.problems.find((p) => `${p.contestId}${p.index}` === id)?.rating ?? null;
  const { name, contestId, index, contestName, places, openedAt } = active;
  records[id] = { id, name, contestId, index, contestName, places, rating, openedAt, endedAt, outcome, note: records[id]?.note || '' };
  await set({ records, active: null, lastReveal: id });
  if (outcome === 'solved') syncSheet();
  return { ok: true };
}

// ---- Google Sheet ----
// Sends every solved record whose note changed since its last upload. One sync at a time;
// a request that arrives mid-sync makes it run once more afterwards.
let syncing = null;
let syncAgain = false;
function syncSheet() {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      syncAgain = false;
      await syncOnce();
    } while (syncAgain);
  })().finally(() => (syncing = null));
  return syncing;
}

async function syncOnce() {
  const { settings } = await get('settings');
  const sheetUrl = settings?.sheetUrl;
  if (!sheetUrl) return;
  const { records = {}, data } = await get(['records', 'data']);
  for (const r of CB.unsynced(records)) {
    // Ratings often show up after the reveal, so take the latest one we have.
    r.rating ??= data?.problems.find((p) => `${p.contestId}${p.index}` === r.id)?.rating ?? null;
    try {
      const res = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(CB.sheetRow(r)),
        signal: AbortSignal.timeout(30000),
      });
      const text = await res.text();
      if (!res.ok || text.trim() !== 'ok') throw new Error(res.ok ? 'unexpected reply (check the deployment access is "Anyone")' : `HTTP ${res.status}`);
    } catch (e) {
      await set({ sheetStatus: { error: e.message, at: Date.now() } });
      return;
    }
    const fresh = (await get('records')).records || {};
    if (fresh[r.id]) {
      fresh[r.id].sheetNote = r.note || '';
      await set({ records: fresh });
    }
  }
  await set({ sheetStatus: { at: Date.now() } });
}

// Without filters the Div. 2 letter of a shared problem is not known yet. Look it up after opening,
// so links to the Div. 2 copy get cleaned too and the reveal can show both letters.
async function addDiv2Place() {
  const { active: a } = await get('active');
  if (!a?.div2Id || a.div2Id === a.contestId || a.places.length > 1) return;
  const index = (await loadDiv2(a.div2Id))[CB.norm(a.name)];
  const { active } = await get('active');
  if (!index || active?.id !== a.id) return;
  await set({ active: { ...active, places: [...active.places, { contestId: a.div2Id, index, div: '2' }] } });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    next: () => (nextInFlight ||= nextProblem().finally(() => {
      nextInFlight = null;
      addDiv2Place().catch(() => {});
    })),
    check,
    reveal: () => reveal(msg),
    syncSheet: () => syncSheet().then(() => ({ ok: true })),
  };
  const h = handlers[msg.type];
  if (!h) return false;
  h().then(sendResponse, (e) => sendResponse({ error: e.message }));
  return true;
});
