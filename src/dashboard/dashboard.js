/* Internship Tracker — dashboard */
'use strict';

const STORAGE_KEY = 'applications';
const SETTINGS_KEY = 'settings';
const STATUSES = ['Saved', 'Applied', 'OA', 'Interview', 'Offer', 'Rejected'];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { apps: [], sort: { key: 'dateSaved', dir: 'desc' }, filter: 'All', q: '', editingId: null, hideExpired: false };

async function load() {
  const r = await chrome.storage.local.get([STORAGE_KEY, SETTINGS_KEY]);
  state.apps = Array.isArray(r[STORAGE_KEY]) ? r[STORAGE_KEY] : [];
  const settings = r[SETTINGS_KEY] || {};
  $('#reminders').checked = settings.reminders !== false;
  state.hideExpired = !!settings.hideExpired;
  $('#hideExpired').checked = state.hideExpired;
  render();
}
const persist = () => chrome.storage.local.set({ [STORAGE_KEY]: state.apps });

// ---------- Rendering ----------
function daysUntil(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}
/** Deadline urgency. Only applications not yet submitted (status "Saved") get
 * colored; once you've applied, the row goes back to normal even if the posting
 * closes. Returns '' | 'u3' (yellow) | 'u2' (orange) | 'u1' (red) | 'expired'. */
function urgency(a) {
  if (a.status !== 'Saved') return '';
  const n = daysUntil(a.deadline);
  if (n === null) return '';
  if (n < 0) return 'expired';
  if (n <= 1) return 'u1';
  if (n === 2) return 'u2';
  if (n === 3) return 'u3';
  return '';
}
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function visibleApps() {
  const q = state.q.toLowerCase();
  const { key, dir } = state.sort;
  const mul = dir === 'asc' ? 1 : -1;
  return state.apps
    .filter((a) => state.filter === 'All' || a.status === state.filter)
    .filter((a) => !state.hideExpired || urgency(a) !== 'expired')
    .filter((a) => !q || ['company', 'title', 'location', 'notes', 'salary', 'description'].some((f) => (a[f] || '').toLowerCase().includes(q)))
    .sort((a, b) => {
      let x = a[key] || '', y = b[key] || '';
      if (key === 'status') { x = STATUSES.indexOf(x); y = STATUSES.indexOf(y); }
      if (x === '' && y !== '') return 1; // empties always last
      if (y === '' && x !== '') return -1;
      return ((x < y ? -1 : x > y ? 1 : 0) * mul) || String(b.dateSaved || '').localeCompare(String(a.dateSaved || ''));
    });
}

function renderStats() {
  const count = (s) => state.apps.filter((a) => a.status === s).length;
  const upcoming = state.apps.filter((a) => ['u1', 'u2', 'u3'].includes(urgency(a))).length;
  const expired = state.apps.filter((a) => urgency(a) === 'expired').length;
  const items = [['Total', state.apps.length], ...STATUSES.map((s) => [s, count(s)]), ['Due in ≤ 3 days', upcoming], ['Expired, not applied', expired]];
  $('#stats').innerHTML = items.map(([l, n]) => `<div class="stat"><b>${n}</b><span>${esc(l)}</span></div>`).join('');
  $('#chips').innerHTML = ['All', ...STATUSES].map((s) =>
    `<button class="chip ${state.filter === s ? 'on' : ''}" data-filter="${s}">${s}${s === 'All' ? '' : ' · ' + count(s)}</button>`).join('');
}

function render() {
  renderStats();
  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('asc', th.dataset.sort === state.sort.key && state.sort.dir === 'asc');
    th.classList.toggle('desc', th.dataset.sort === state.sort.key && state.sort.dir === 'desc');
  });
  const apps = visibleApps();
  $('#empty').hidden = state.apps.length > 0;
  $('#table').hidden = state.apps.length === 0;
  $('#rows').innerHTML = apps.map((a) => {
    const n = daysUntil(a.deadline);
    const u = urgency(a);
    const badge = u === 'expired' ? '<span class="due expired">expired</span>'
      : u ? `<span class="due ${u}">${n === 0 ? 'due today' : n === 1 ? 'tomorrow' : n + ' days'}</span>` : '';
    return `<tr data-id="${esc(a.id)}" class="${u ? 'row-' + u : ''}">
      <td class="company">${esc(a.company) || '<span class="muted">—</span>'}</td>
      <td class="role">${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : esc(a.title)}</td>
      <td class="muted">${esc(a.location)}</td>
      <td class="muted nowrap">${esc(a.salary)}</td>
      <td class="nowrap">${fmtDate(a.deadline)}${badge}</td>
      <td class="muted nowrap">${fmtDate(a.dateSaved)}</td>
      <td><select class="status st-${esc(a.status)}" aria-label="Status">${STATUSES.map((s) => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
      <td class="notes" title="${esc(a.notes)}"><div>${a.notes ? esc(a.notes) : '<span class="add">Add notes…</span>'}</div></td>
      <td class="nowrap">${a.description ? '<button class="icon-btn desc" title="View saved job description">📄</button>' : ''}<button class="icon-btn edit" title="Edit">✎</button><button class="icon-btn delete" title="Delete">🗑</button></td>
    </tr>`;
  }).join('') || (state.apps.length ? '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">No matches.</td></tr>' : '');
}

// ---------- Editor ----------
const dlg = $('#editor'), form = $('#editForm');
form.elements.status.innerHTML = STATUSES.map((s) => `<option>${s}</option>`).join('');

function openEditor(id, focus) {
  const app = id ? state.apps.find((a) => a.id === id) : { status: 'Saved' };
  if (!app) return;
  state.editingId = id || null;
  $('#editTitle').textContent = id ? 'Edit application' : 'Add application';
  $('#del').hidden = !id;
  for (const el of form.elements) if (el.name) el.value = app[el.name] || '';
  dlg.showModal();
  const d = form.elements.description.value;
  $('#descCount').textContent = d ? `${d.split(/\s+/).filter(Boolean).length} words saved` : '';
  const el = form.elements[focus] || form.elements.title;
  el.focus();
  if (focus === 'description') { el.scrollTop = 0; el.setSelectionRange(0, 0); }
}

dlg.addEventListener('close', async () => {
  if (dlg.returnValue !== 'save') return;
  const data = Object.fromEntries(new FormData(form));
  if (state.editingId) {
    Object.assign(state.apps.find((a) => a.id === state.editingId), data, { updatedAt: new Date().toISOString() });
  } else {
    state.apps.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), ...data, source: 'manual', dateSaved: new Date().toISOString() });
  }
  await persist();
});
$('#del').addEventListener('click', async () => {
  if (!confirm('Delete this application?')) return;
  state.apps = state.apps.filter((a) => a.id !== state.editingId);
  dlg.close('cancel');
  await persist();
});

// ---------- CSV ----------
function toCSV(apps) {
  const cols = [['company', 'Company'], ['title', 'Role'], ['location', 'Location'], ['salary', 'Pay'], ['status', 'Status'],
    ['deadline', 'Deadline'], ['dateSaved', 'Date Saved'], ['url', 'URL'], ['notes', 'Notes'], ['description', 'Job Description']];
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // prevent spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = apps.map((a) => cols.map(([k]) => cell(k === 'dateSaved' ? (a[k] || '').slice(0, 10) : a[k])).join(','));
  return [cols.map(([, h]) => h).join(','), ...rows].join('\r\n');
}

$('#export').addEventListener('click', () => {
  const blob = new Blob(['﻿' + toCSV(visibleApps())], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `internship-tracker-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Events ----------
$('#add').addEventListener('click', () => openEditor(null));
$('#search').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('#chips').addEventListener('click', (e) => { const f = e.target.dataset.filter; if (f) { state.filter = f; render(); } });
document.querySelector('thead').addEventListener('click', (e) => {
  const key = e.target.closest('th')?.dataset.sort;
  if (!key) return;
  state.sort = { key, dir: state.sort.key === key && state.sort.dir === 'asc' ? 'desc' : 'asc' };
  render();
});
$('#rows').addEventListener('change', async (e) => {
  if (!e.target.matches('select.status')) return;
  const app = state.apps.find((a) => a.id === e.target.closest('tr').dataset.id);
  app.status = e.target.value;
  app.updatedAt = new Date().toISOString();
  await persist();
});
$('#rows').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  if (e.target.closest('.edit')) openEditor(tr.dataset.id);
  else if (e.target.closest('td.notes')) openEditor(tr.dataset.id, 'notes');
  else if (e.target.closest('.desc')) openEditor(tr.dataset.id, 'description');
  else if (e.target.closest('.delete') && confirm('Delete this application?')) {
    state.apps = state.apps.filter((a) => a.id !== tr.dataset.id);
    await persist();
  }
});
$('#reminders').addEventListener('change', (e) =>
  chrome.storage.local.get(SETTINGS_KEY).then((r) => chrome.storage.local.set({ [SETTINGS_KEY]: { ...(r[SETTINGS_KEY] || {}), reminders: e.target.checked } })));
$('#hideExpired').addEventListener('change', (e) => {
  state.hideExpired = e.target.checked;
  render();
  chrome.storage.local.get(SETTINGS_KEY).then((r) => chrome.storage.local.set({ [SETTINGS_KEY]: { ...(r[SETTINGS_KEY] || {}), hideExpired: state.hideExpired } }));
});
// Recolor at midnight / when the tab comes back so "days left" stays accurate
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
$('#testNotif').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'IT_TEST_REMINDER' }));

// Live updates when a job is saved from another tab
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[STORAGE_KEY]) load(); });

load().then(() => {
  const id = location.hash.slice(1);
  const tr = id && document.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
  if (tr) { tr.classList.add('flash'); tr.scrollIntoView({ block: 'center' }); }
});

if (typeof window !== 'undefined') window.__IT_toCSV = toCSV; // exposed for tests
