/* Internship Tracker — floating "Save" button and edit panel.
 * Lives in a shadow root so the host page's CSS can't break it. */
(function () {
  'use strict';
  if (window.__internshipTrackerLoaded) return;
  window.__internshipTrackerLoaded = true;

  // Sites where the extension only runs when you click its toolbar icon: no
  // floating button, no watching the page, no automatic "See more" clicks, and
  // it removes itself when the form is closed.
  const CLICK_ONLY = new Set(['linkedin']);
  const clickOnly = CLICK_ONLY.has(window.ITParsers.siteKey(location.hostname));

  const STATUSES = ['Saved', 'Applied', 'OA', 'Interview', 'Offer', 'Rejected'];
  const FIELDS = [
    ['title', 'Role title', 'text'],
    ['company', 'Company', 'text'],
    ['location', 'Location', 'text'],
    ['salary', 'Salary / pay', 'text'],
    ['deadline', 'Deadline', 'date'],
    ['url', 'Posting URL', 'url'],
  ];

  const host = document.createElement('div');
  host.id = 'internship-tracker-root';
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;bottom:0;right:0;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .fab { position: fixed; right: 20px; bottom: 20px; display: flex; align-items: center; gap: 6px;
      padding: 10px 16px; border: 0; border-radius: 999px; background: #4f46e5; color: #fff; font-size: 14px;
      font-weight: 600; cursor: pointer; box-shadow: 0 6px 20px rgba(79,70,229,.35); transition: transform .15s, background .15s; }
    .fab:hover { transform: translateY(-2px); background: #4338ca; }
    .fab.saved { background: #059669; box-shadow: 0 6px 20px rgba(5,150,105,.3); }
    .fab .x { margin-left: 4px; opacity: .7; font-size: 12px; padding: 0 2px; }
    .fab .x:hover { opacity: 1; }
    .panel { position: fixed; right: 20px; bottom: 20px; width: 360px; max-height: calc(100vh - 40px); overflow: auto;
      background: #fff; color: #111827; border-radius: 14px; box-shadow: 0 20px 50px rgba(17,24,39,.25);
      border: 1px solid #e5e7eb; padding: 18px; font-size: 13px; }
    .hd { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
    .hd h2 { margin: 0; font-size: 16px; font-weight: 700; }
    .hd small { color: #6b7280; font-size: 11px; display: block; margin-top: 2px; }
    .close { border: 0; background: transparent; font-size: 20px; line-height: 1; color: #6b7280; cursor: pointer; }
    label { display: block; margin: 0 0 10px; color: #374151; font-weight: 600; font-size: 12px; }
    input, select, textarea { width: 100%; margin-top: 4px; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 8px;
      font-size: 13px; color: #111827; background: #fff; font-weight: 400; }
    input:focus, select:focus, textarea:focus { outline: 2px solid #c7d2fe; border-color: #6366f1; }
    textarea { resize: vertical; min-height: 56px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .actions { display: flex; gap: 8px; margin-top: 6px; }
    .btn { flex: 1; padding: 9px 12px; border-radius: 8px; border: 1px solid #d1d5db; background: #fff; cursor: pointer;
      font-size: 13px; font-weight: 600; color: #374151; }
    .btn.primary { background: #4f46e5; border-color: #4f46e5; color: #fff; }
    .btn.primary:hover { background: #4338ca; }
    .msg { margin-top: 10px; padding: 8px 10px; border-radius: 8px; font-size: 12px; display: none; }
    .msg.ok { display: block; background: #ecfdf5; color: #065f46; }
    .msg.err { display: block; background: #fef2f2; color: #991b1b; }
    .msg a { color: inherit; font-weight: 700; cursor: pointer; text-decoration: underline; }
    details.desc { margin: 0 0 10px; }
    details.desc summary { cursor: pointer; font-weight: 600; font-size: 12px; color: #374151; }
    details.desc .dlen { font-weight: 400; color: #059669; }
    details.desc small { color: #6b7280; font-size: 11px; }
    details.desc textarea { font-size: 12px; line-height: 1.4; }
    .report { display: block; margin: 10px auto 0; border: 0; background: none; color: #6b7280; font-size: 11px; text-decoration: underline; cursor: pointer; }
    .report:hover { color: #4f46e5; }
    [hidden] { display: none !important; }
  </style>
  <button class="fab" part="fab"><span class="lbl">＋ Save job</span><span class="x" title="Hide on this page">✕</span></button>
  <form class="panel" hidden>
    <div class="hd"><div><h2>Save to Internship Tracker</h2><small>Check the details, then save.</small></div>
      <button type="button" class="close" aria-label="Close">×</button></div>
    ${FIELDS.map(([k, l, t]) => `<label>${l}<input name="${k}" type="${t}" ${k === 'title' ? 'required' : ''}></label>`).join('')}
    <label>Status<select name="status">${STATUSES.map((s) => `<option>${s}</option>`).join('')}</select></label>
    <label>Notes<textarea name="notes" placeholder="Referral, recruiter name, next steps…"></textarea></label>
    <details class="desc"><summary>Job description <span class="dlen"></span></summary>
      <textarea name="description" rows="8" placeholder="Paste the job description here if it wasn't captured."></textarea>
      <small>Saved with the job so you still have it if the posting is taken down.</small></details>
    <div class="actions"><button type="button" class="btn dash">Dashboard</button><button class="btn primary" type="submit">Save</button></div>
    <div class="msg"></div>
    <button type="button" class="report">Fields wrong? Copy page info</button>
  </form>`;

  const $ = (s) => shadow.querySelector(s);
  const fab = $('.fab'), form = $('.panel'), msg = $('.msg');
  let lastUrl = location.href;

  const send = (m) => new Promise((res) => {
    try { chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)); }
    catch (e) { res({ ok: false, error: 'Extension was updated — reload this page.' }); }
  });

  async function refreshFab() {
    const parsed = await freshParse();
    const r = await send({ type: 'IT_FIND_BY_URL', url: parsed.url });
    const saved = r && r.app;
    fab.classList.toggle('saved', !!saved);
    $('.lbl').textContent = saved ? `✓ Saved · ${saved.status}` : '＋ Save job';
  }

  // After clicking another job, single-page sites change the URL before the new
  // job is on screen. Wait (up to ~2.5s) until the heading differs from the
  // job last read on a different URL.
  let lastRead = { url: '', title: '' };
  async function freshParse() {
    let parsed = window.ITParsers.parseJob(document, location);
    for (let i = 0; i < 10 && lastRead.url && lastRead.url !== location.href && parsed.title && parsed.title === lastRead.title; i++) {
      await new Promise((r) => setTimeout(r, 250));
      parsed = window.ITParsers.parseJob(document, location);
    }
    lastRead = { url: location.href, title: parsed.title };
    return parsed;
  }

  // Sites like Handshake only put the rest of a long description on the page
  // after "More" is clicked. Expand those toggles before reading the job.
  // Only exact "More"/"Show more"/... labels, never menus like "More options".
  const MORE_RE = /^(?:…|\.\.\.)?\s*(?:more|show more|see more|read more|view more|show full description|expand)$/i;
  async function expandCollapsed() {
    let clicked = 0;
    for (const b of document.querySelectorAll('button, [role="button"], a[href="#"], a:not([href])')) {
      if (clicked >= 5 || host.contains(b)) break;
      const label = (b.textContent || '').replace(/\s+/g, ' ').trim() || (b.getAttribute('aria-label') || '').trim();
      if (!MORE_RE.test(label) || b.getAttribute('aria-expanded') === 'true') continue;
      if (b.closest('nav, header[role="banner"], [role="navigation"], [role="dialog"], [role="menu"], li, [role="listitem"]')) continue;
      if (!b.getClientRects().length) continue;
      try { b.click(); clicked++; } catch (_) { /* ignore */ }
    }
    if (clicked) await new Promise((r) => setTimeout(r, 700));
    return clicked;
  }

  let dirty = false;
  async function openPanel() {
    if (!clickOnly) await expandCollapsed();
    const parsed = await freshParse();
    dirty = false;
    const existing = (await send({ type: 'IT_FIND_BY_URL', url: parsed.url }))?.app;
    const data = existing ? { ...parsed, ...existing } : { ...parsed, status: 'Saved', notes: '' };
    for (const el of form.elements) if (el.name) el.value = data[el.name] || '';
    form.dataset.source = parsed.source;
    // Keep the newly captured description unless only the old one exists
    form.elements.description.value = parsed.description || (existing && existing.description) || '';
    const words = form.elements.description.value.split(/\s+/).filter(Boolean).length;
    $('.dlen').textContent = words ? `· ✓ captured (${words} words)` : '· not found';
    $('.hd small').textContent = existing ? 'Already saved — edit and update.' : 'Check the details, then save.';
    form.querySelector('[type=submit]').textContent = existing ? 'Update' : 'Save';
    msg.className = 'msg';
    fab.hidden = true;
    form.hidden = false;
    form.elements.title.focus();
  }

  function closePanel() {
    form.hidden = true;
    if (clickOnly) { host.remove(); return; } // leave nothing behind on click-only sites
    fab.hidden = false; refreshFab();
  }

  fab.addEventListener('click', (e) => {
    if (e.target.classList.contains('x')) { host.remove(); window.__internshipTrackerLoaded = false; return; }
    openPanel();
  });
  $('.close').addEventListener('click', closePanel);
  $('.dash').addEventListener('click', () => send({ type: 'IT_OPEN_DASHBOARD' }));
  $('.report').addEventListener('click', async () => {
    const info = window.ITParsers.debugSnapshot(document, location);
    let ok = false;
    try { await navigator.clipboard.writeText(info); ok = true; } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = info; ta.style.cssText = 'position:fixed;opacity:0';
      shadow.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
    }
    msg.className = ok ? 'msg ok' : 'msg err';
    msg.textContent = ok
      ? `Copied page info (${Math.round(info.length / 1000)} KB). Paste it into your bug report or chat.`
      : 'Could not copy automatically. Please allow clipboard access and try again.';
  });
  form.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); e.stopPropagation(); });
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.source = form.dataset.source || '';
    const r = await send({ type: 'IT_SAVE', data });
    if (r && r.ok) {
      msg.className = 'msg ok';
      msg.innerHTML = `${r.updated ? 'Updated' : 'Saved'}! <a class="open">Open dashboard →</a>`;
      msg.querySelector('.open').onclick = () => send({ type: 'IT_OPEN_DASHBOARD', id: r.app.id });
      setTimeout(() => { if (!form.hidden) closePanel(); }, 1800);
    } else {
      msg.className = 'msg err';
      msg.textContent = (r && r.error) || 'Could not save.';
    }
  });

  chrome.runtime.onMessage.addListener((m, _s, respond) => {
    if (m && m.type === 'IT_OPEN_PANEL') {
      if (!host.isConnected) document.documentElement.appendChild(host);
      openPanel(); respond({ ok: true });
    }
  });

  // The floating button shows automatically on job pages of supported sites.
  // On any other page the script is injected by the toolbar button and opens
  // the panel directly.
  const supported = window.ITParsers.siteKey(location.hostname) !== 'generic' && !clickOnly;
  function syncToPage() {
    const onJob = window.ITParsers.isJobPage(location);
    if (supported && onJob && !host.isConnected) document.documentElement.appendChild(host);
    if (!form.hidden) return; // panel open: leave it alone
    fab.hidden = !onJob;
    if (onJob) refreshFab();
  }
  if (!supported) fab.hidden = true; else syncToPage();

  // In-app navigation (LinkedIn, Handshake, Indeed split views): the page never
  // reloads, so watch the URL and update the button / open form.
  let navTimer;
  function onNavigate() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    clearTimeout(navTimer);
    navTimer = setTimeout(() => {
      if (!form.hidden && !dirty && window.ITParsers.isJobPage(location)) openPanel(); // refill with the new job
      else syncToPage();
    }, 400);
  }
  if (supported) { // only watch navigation on sites where the button shows by itself
    window.addEventListener('popstate', onNavigate);
    setInterval(onNavigate, 500);
  }
})();
