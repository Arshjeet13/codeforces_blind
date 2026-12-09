// Content script for codeforces.com, runs at document_start. lib/core.js is loaded first.
(() => {
  if (window !== window.top) return;
  const store = chrome.storage.local;
  const html = document.documentElement;
  const onReady = (fn) =>
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn();
  const here = CB.parseProblemPath(location.pathname);
  // Real pages that redirect to the blind problem / its submit page while one is active.
  const NEUTRAL = '/problemset?blind=1';
  const NEUTRAL_SUBMIT = '/problemset/submit?blind=1';

  // Keep the page invisible until we know whether a blind problem is active.
  const veil = document.createElement('style');
  veil.textContent = 'html{visibility:hidden!important}';
  html.appendChild(veil);
  const unveil = () => veil.remove();

  // Problem pages: blank the tab title ("Problem - 2279A") as soon as it appears; undone if not needed.
  let origTitle = null;
  const titleObs = (here || /^\/problemset\/submit\/\d/.test(location.pathname)) && new MutationObserver(() => {
    const t = document.querySelector('title');
    if (t && origTitle === null && t.textContent) {
      origTitle = t.textContent;
      t.textContent = 'Codeforces';
    }
  });
  if (titleObs) titleObs.observe(html, { childList: true, subtree: true });

  onReady(detectUser);
  store.get(['active', 'lastReveal', 'records', 'materials']).then((st) => {
    try {
      run(st);
    } catch (e) {
      console.error('[codeforces-blind]', e);
      unveil();
    }
  }, unveil);

  let widget = null;
  let checking = false;

  function run({ active: a, lastReveal, records, materials }) {
    const rec = lastReveal && records?.[lastReveal];
    const isBlind = (p) => !!a && !!p && a.places.some((x) => x.contestId === p.contestId && x.index === p.index);
    const isProblem = isBlind(here);
    const isSubmit = !!a && location.pathname === `/problemset/submit/${a.contestId}/${a.index}`;
    if (titleObs) titleObs.disconnect();
    if (!isProblem && !isSubmit) {
      if (origTitle !== null) document.title = origTitle;
    }
    if (!a) {
      unveil();
      const showHere = rec && ((here?.contestId === rec.contestId && here.index === rec.index) || location.pathname === '/problemset/status');
      if (showHere) onReady(() => showBanner(rec));
      return;
    }

    const realUrl = `/problemset/problem/${a.contestId}/${a.index}`;
    const params = new URLSearchParams(location.search);
    const locale = params.get('locale') ? `?locale=${encodeURIComponent(params.get('locale'))}` : '';
    const blind = params.get('blind') === '1';
    if (blind && location.pathname === '/problemset/submit') {
      location.replace(`/problemset/submit/${a.contestId}/${a.index}`);
      return;
    }
    if (a.places.some((x) => location.pathname === `/contest/${x.contestId}/my`)) {
      location.replace('/problemset/status?my=on'); // same submissions, without the contest around them
      return;
    }
    if ((blind && /^\/problemset\/?$/.test(location.pathname)) || (isProblem && location.pathname !== realUrl)) {
      location.replace(realUrl + locale); // contest-style URLs show the contest all over the page
      return; // stay veiled while redirecting
    }

    // Announcement and tutorial of this contest: links hidden and pages covered until the timer ends.
    const isLocked = () => !(a.timerMin > 0) || Date.now() < a.openedAt + a.timerMin * 60000;
    a.materials = materials || [];
    const isMaterial = (path) => a.materials.some((m) => m.path === path);
    const lockStyle = document.createElement('style');
    lockStyle.textContent = a.materials.map((m) => `html.cb-lock a[href*="${m.path}"]`).join(',') + '{display:none!important}';
    if (a.materials.length) html.appendChild(lockStyle);
    if (isLocked()) html.classList.add('cb-lock');
    if (isLocked() && isMaterial(location.pathname)) html.classList.add('cb-edlock');

    // Leave the blind view once the problem is revealed (from any tab or the popup).
    store.onChanged.addListener((ch) => {
      if (!ch.active || ch.active.newValue) return;
      if (isProblem || isSubmit) location.replace(realUrl);
      else if (location.pathname === '/problemset/status') location.reload();
    });

    onReady(() => {
      try {
        if (isMaterial(location.pathname)) insertLockMessage(a);
        cleanLinks(document, isBlind);
        cleanPopup(a);
        if (isProblem) cleanProblemPage(a);
        if (isSubmit) cleanSubmitPage(a);
      } finally {
        unveil();
      }
      new MutationObserver((list) => {
        for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) cleanLinks(n, isBlind);
        cleanPopup(a);
      }).observe(document.body, { childList: true, subtree: true });
      if (isProblem) showWidget(a);
      if (location.pathname === '/problemset/status') checkNow();
      setInterval(() => {
        if (!isLocked()) html.classList.remove('cb-lock', 'cb-edlock');
        updateWidget(a);
      }, 1000);
    });
  }

  // Any link to the blind problem, on any page: "2279A - Name" becomes "Name" with a neutral URL.
  function cleanLinks(root, isBlind) {
    for (const el of root.querySelectorAll('a[href]')) cleanLink(el, isBlind);
    if (root.matches?.('a[href]')) cleanLink(root, isBlind);
  }

  function cleanLink(el, isBlind) {
    if (el.host !== location.host || !isBlind(CB.parseProblemPath(el.pathname))) return;
    const locale = new URL(el.href).searchParams.get('locale');
    el.setAttribute('href', NEUTRAL + (locale ? `&locale=${encodeURIComponent(locale)}` : ''));
    el.removeAttribute('title');
    const text = el.textContent.trim();
    if (/^\d*[A-Z]\d*$/.test(text)) el.textContent = 'blind problem';
    else if (CB.stripLabel(text) !== text) el.textContent = CB.stripLabel(text);
  }

  // Source pop-up header: "By me, contest: Codeforces Round ..., problem: (C) Name, Accepted".
  function cleanPopup(a) {
    for (const head of document.querySelectorAll('.source-popup-header')) {
      if (!CB.norm(head.textContent).includes(CB.norm(a.name))) continue;
      for (const n of head.childNodes) if (n.nodeType === 3 && /contest:|соревнование:/i.test(n.data)) n.data = ', ';
    }
  }

  function cleanProblemPage(a) {
    document.title = `${a.name} - Codeforces`;
    const title = document.querySelector('.problem-statement .header .title');
    if (title) title.textContent = CB.stripLabel(title.textContent);
    // Remember the announcement and tutorial, then hide the sidebar: contest, rating, tags, materials.
    const materials = [...document.querySelectorAll('#sidebar a[href*="/blog/entry/"]')]
      .map((x) => ({ path: x.pathname, tutorial: /tutorial|editorial|разбор/i.test(x.textContent) }));
    if (materials.length && !a.materials.length) {
      a.materials = materials;
      store.set({ materials });
    }
    for (const box of document.querySelectorAll('#sidebar > *')) {
      if (!box.querySelector('form.submitForm')) box.classList.add('cb-hidden');
    }
    for (const link of document.querySelectorAll('.second-level-menu a')) {
      if (link.pathname === '/problemset/submit') link.href = NEUTRAL_SUBMIT;
    }
    neutralUrl(NEUTRAL);
  }

  function cleanSubmitPage(a) {
    document.title = `Submit - ${a.name} - Codeforces`;
    const form = document.querySelector('form.submit-form');
    if (!form) return;
    // The contest name is a plain <div> between the heading and the form.
    if (form.previousElementSibling?.textContent.trim() !== 'Submit solution') form.previousElementSibling?.classList.add('cb-hidden');
    const cell = form.querySelector('input[name=submittedProblemIndex]')?.closest('td');
    for (const n of cell?.childNodes || []) if (n.nodeType === 3 && n.data.trim()) n.data = ` ${a.name} `;
    neutralUrl(NEUTRAL_SUBMIT);
  }

  // Shows a neutral URL once Codeforces' own DOMContentLoaded handlers have run. Codeforces' submit
  // forms post to the current URL, so the real one is pinned on the form and put back on submit.
  function neutralUrl(url) {
    const real = location.pathname;
    for (const f of document.querySelectorAll('form.submitFrameForm')) {
      if (!f.getAttribute('action')) f.setAttribute('action', real);
    }
    const restore = (ev) => {
      const form = ev.target.closest?.('form.submitFrameForm');
      if (form && (ev.type === 'submit' || ev.target.type === 'submit')) history.replaceState(history.state, '', real);
    };
    window.addEventListener('click', restore, true);
    window.addEventListener('submit', restore, true);
    setTimeout(() => history.replaceState(history.state, '', url), 0);
  }

  function insertLockMessage(a) {
    const div = document.createElement('div');
    div.className = 'cb-lockmsg';
    div.textContent = a.timerMin > 0
      ? `Locked until the thinking timer ends (${new Date(a.openedAt + a.timerMin * 60000).toLocaleTimeString()}) or you reveal the problem.`
      : 'Locked until you reveal the problem.';
    document.body.prepend(div);
  }

  // ---- timer widget ----
  function showWidget(a) {
    widget = document.createElement('div');
    widget.className = 'cb-widget';
    widget.innerHTML =
      '<span class="cb-time"></span> <button class="cb-check">Check now</button> ' +
      '<button class="cb-giveup">Give up and reveal</button> <a class="cb-editorial" target="_blank">Editorial</a> ' +
      '<span class="cb-status"></span>';
    widget.querySelector('.cb-check').onclick = checkNow;
    const giveUp = widget.querySelector('.cb-giveup');
    giveUp.onclick = () => {
      if (giveUp.dataset.armed) {
        chrome.runtime.sendMessage({ type: 'reveal', id: a.id, outcome: 'gave up' });
        return;
      }
      giveUp.dataset.armed = '1';
      giveUp.textContent = 'Click again to give up';
      setTimeout(() => {
        delete giveUp.dataset.armed;
        giveUp.textContent = 'Give up and reveal';
      }, 4000);
    };
    const tutorial = a.materials.find((m) => m.tutorial);
    if (tutorial) widget.querySelector('.cb-editorial').href = tutorial.path;
    document.body.appendChild(widget);
    updateWidget(a);
  }

  function updateWidget(a) {
    if (!widget) return;
    const now = Date.now();
    const end = a.timerMin > 0 ? a.openedAt + a.timerMin * 60000 : null;
    const elapsed = CB.formatDuration(now - a.openedAt);
    widget.querySelector('.cb-time').textContent =
      end === null ? `⏱ ${elapsed}` : now < end ? `⏱ ${CB.formatDuration(end - now)} left` : `⏱ time's up · ${elapsed}`;
    const link = widget.querySelector('.cb-editorial');
    link.hidden = end === null || now < end || !link.hasAttribute('href');
  }

  function setStatus(text) {
    if (widget) widget.querySelector('.cb-status').textContent = text;
  }

  // Asks the API once, then every 3 seconds while a submission is still being judged.
  // On AC the service worker reveals the problem, which reloads this page with the banner.
  async function checkNow() {
    if (checking) return;
    checking = true;
    setStatus('checking…');
    for (;;) {
      const r = await chrome.runtime.sendMessage({ type: 'check' });
      setStatus(r.error ? `check failed: ${r.error}` : r.acAt !== null ? 'AC!'
        : r.judging ? 'judging…' : r.count ? 'no AC yet' : 'no submissions yet');
      if (r.error || r.acAt !== null || !r.judging) break;
      await new Promise((done) => setTimeout(done, 3000));
    }
    checking = false;
  }

  // ---- reveal banner ----
  function showBanner(rec) {
    const box = document.createElement('div');
    box.className = 'cb-banner';
    const head = document.createElement('div');
    head.textContent = [
      rec.outcome === 'solved' ? 'Solved (AC)' : 'Gave up',
      rec.name,
      CB.placesText(rec.places),
      rec.rating ? `rating ${rec.rating}` : 'not rated yet',
      `time ${CB.formatDuration(rec.endedAt - rec.openedAt)}`,
    ].join(' · ') + ' · ';
    const link = document.createElement('a');
    link.href = `/contest/${rec.contestId}`;
    link.textContent = rec.contestName;
    const close = document.createElement('button');
    close.className = 'cb-close';
    close.textContent = '×';
    close.title = 'Dismiss';
    close.onclick = () => {
      store.set({ lastReveal: null });
      box.remove();
    };
    head.append(link, close);
    let syncTimer = null;
    const note = document.createElement('textarea');
    note.placeholder = 'One sentence: why you started where you did, what structure you noticed.';
    note.value = rec.note || '';
    note.oninput = async () => {
      const { records = {} } = await store.get('records');
      if (!records[rec.id]) return;
      records[rec.id].note = note.value;
      await store.set({ records });
      // Upload once typing pauses; the background only sends solved records.
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => chrome.runtime.sendMessage({ type: 'syncSheet' }).catch(() => {}), 2000);
    };
    box.append(head, note);
    (document.querySelector('#pageContent') || document.body).prepend(box);
  }

  function detectUser() {
    const m = /^\/profile\/([^/]+)$/.exec(document.querySelector('.lang-chooser a[href^="/profile/"]')?.pathname);
    if (m) store.set({ detectedUser: m[1] });
  }
})();
