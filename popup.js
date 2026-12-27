const store = chrome.storage.local;
const $ = (id) => document.getElementById(id);
const checked = (box) => [...box.querySelectorAll('input:checked')].map((c) => c.value);
const SHEET_PREFIX = 'https://script.google.com/macros/s/';
const problemUrl = (a) => `https://codeforces.com/problemset/problem/${a.contestId}/${a.index}`;

function addChecks(box, entries) {
  for (const [value, text] of entries) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = value;
    label.append(input, text);
    box.append(label);
  }
}
addChecks($('letters'), [...'ABCDEFGHI'].map((l) => [l, l]));
addChecks($('divisions'), Object.entries(CB.DIVISIONS));

function msg(text, ok) {
  $('msg').textContent = text || '';
  $('msg').className = ok ? 'ok' : '';
}

async function render() {
  const { settings: s = {}, detectedUser, active, history: h, records = {}, sheetStatus: ss, progress } =
    await store.get(['settings', 'detectedUser', 'active', 'history', 'records', 'sheetStatus', 'progress']);
  $('handle').value = s.handle || detectedUser || '';
  $('ratingMin').value = s.ratingMin ?? '';
  $('ratingMax').value = s.ratingMax ?? '';
  $('includeUnrated').checked = !!s.includeUnrated;
  $('timerMin').value = s.timerMin ?? 75;
  $('sheetUrl').value = s.sheetUrl || '';
  const waiting = CB.unsynced(records).length;
  $('sheet').textContent = !s.sheetUrl ? ''
    : ss?.error ? `Sheet upload failed (${ss.error}). ${waiting} waiting; it retries on the next AC or note edit, or when you re-save the URL.`
    : waiting ? `${waiting} solved problem(s) waiting to upload to the sheet.`
    : ss ? `Sheet up to date (${new Date(ss.at).toLocaleString()}).` : '';
  for (const c of $('letters').querySelectorAll('input')) c.checked = !!s.letters?.includes(c.value);
  for (const c of $('divisions').querySelectorAll('input')) c.checked = !!s.divisions?.includes(c.value);
  renderProgress(progress, records, s);
  $('idle').hidden = !!active;
  $('busy').hidden = !active;
  $('history').textContent = h
    ? `${h.user}: ${h.solved.length} solved, updated ${new Date(h.updatedAt).toLocaleString()}.`
    : 'History not loaded yet (loads on first "Next").';
}

// Progress is worked out when a problem is picked; solves since then are added from the records.
function renderProgress(p, records, s) {
  $('progress').hidden = !p;
  if (!p) return;
  const key = JSON.stringify([s.divisions ?? [], s.letters ?? [], s.ratingMin ?? null, s.ratingMax ?? null, !!s.includeUnrated]);
  const stale = p.filterKey !== key ? ' (filters changed; updates on the next problem)' : '';
  if (p.complete) {
    $('progressText').textContent = 'Every batch is done for these filters!' + stale;
    $('progressBar').max = 1;
    $('progressBar').value = 1;
    return;
  }
  const done = new Set(p.doneIds);
  for (const id of p.ids) if (records[id]?.outcome === 'solved') done.add(id);
  const givenUp = p.ids.filter((id) => !done.has(id) && records[id]?.outcome === 'gave up').length;
  const gave = givenUp ? `, ${givenUp} given up` : '';
  $('progressText').textContent = `Batch ${p.number} (contests ${p.oldest} to ${p.newest}): ${done.size}/${p.ids.length} solved${gave}${stale}`;
  $('progressBar').max = p.ids.length;
  $('progressBar').value = done.size;
}

function saveSettings() {
  const num = (id) => ($(id).value === '' ? null : Number($(id).value));
  let sheetUrl = $('sheetUrl').value.trim();
  if (sheetUrl && !sheetUrl.startsWith(SHEET_PREFIX)) {
    msg(`The sheet URL should start with ${SHEET_PREFIX}`);
    sheetUrl = '';
  }
  return store.set({
    settings: {
      handle: $('handle').value.trim(), letters: checked($('letters')), divisions: checked($('divisions')),
      ratingMin: num('ratingMin'), ratingMax: num('ratingMax'), includeUnrated: $('includeUnrated').checked,
      timerMin: Math.max(0, Math.floor(num('timerMin') ?? 75)), sheetUrl,
    },
  });
}
for (const el of document.querySelectorAll('fieldset input')) el.addEventListener('change', async () => {
  await saveSettings();
  if (el.id !== 'sheetUrl') return render();
  const { settings } = await store.get('settings');
  if (!settings.sheetUrl) return render();
  $('sheet').textContent = 'Uploading solved problems…';
  await chrome.runtime.sendMessage({ type: 'syncSheet' });
  render();
});

$('next').onclick = async () => {
  await saveSettings();
  const { settings: s } = await store.get('settings');
  if (s.ratingMin != null && s.ratingMax != null && s.ratingMin > s.ratingMax) return msg('Minimum rating is above the maximum.');
  msg('Loading. With letters or divisions picked, the first time can take about 30 seconds…', true);
  $('next').disabled = true;
  const res = await chrome.runtime.sendMessage({ type: 'next' });
  $('next').disabled = false;
  if (res?.error) msg(res.error);
  else window.close();
};

$('return').onclick = async () => {
  const { active } = await store.get('active');
  if (active) await chrome.tabs.create({ url: problemUrl(active) });
  window.close();
};

$('giveup').onclick = async () => {
  const { active } = await store.get('active');
  if (!active) return render();
  const res = await chrome.runtime.sendMessage({ type: 'reveal', id: active.id, outcome: 'gave up' });
  if (res?.error) return msg(res.error);
  await chrome.tabs.create({ url: problemUrl(active) });
  window.close();
};

$('export').onclick = async () => {
  const { records = {}, data } = await store.get(['records', 'data']);
  if (!Object.keys(records).length) return msg('No notes yet.');
  // Ratings often arrive long after the contest, so fill in any that have shown up since.
  const ratings = new Map(data?.problems.map((p) => [`${p.contestId}${p.index}`, p.rating]));
  for (const r of Object.values(records)) r.rating ??= ratings.get(r.id);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([CB.toMarkdown(records)], { type: 'text/markdown' }));
  a.download = `codeforces-blind-notes-${new Date().toISOString().slice(0, 10)}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

render();
