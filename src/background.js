/* Internship Tracker — background service worker.
 * Owns writes to storage, deadline alarms and notifications. */
'use strict';

const STORAGE_KEY = 'applications';
const SETTINGS_KEY = 'settings';
const REMIND_DAYS = [3, 1];
const REMIND_HOUR = 9; // 9:00 local time
const DASHBOARD = 'src/dashboard/dashboard.html';

async function getApps() {
  const r = await chrome.storage.local.get(STORAGE_KEY);
  return Array.isArray(r[STORAGE_KEY]) ? r[STORAGE_KEY] : [];
}
const setApps = (apps) => chrome.storage.local.set({ [STORAGE_KEY]: apps });

async function getSettings() {
  const r = await chrome.storage.local.get(SETTINGS_KEY);
  return { reminders: true, ...(r[SETTINGS_KEY] || {}) };
}

function normUrl(u) {
  try { const x = new URL(u); x.hash = ''; return x.toString().replace(/\/$/, ''); } catch (_) { return u || ''; }
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

async function saveApp(data) {
  const apps = await getApps();
  const fields = ['title', 'company', 'location', 'salary', 'deadline', 'url', 'status', 'notes', 'source', 'description'];
  const clean = {};
  for (const f of fields) clean[f] = String(data[f] ?? '').trim();
  clean.description = clean.description.slice(0, 20000);
  clean.status = clean.status || 'Saved';
  if (clean.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(clean.deadline)) clean.deadline = '';

  const existing = clean.url && apps.find((a) => normUrl(a.url) === normUrl(clean.url));
  if (existing) {
    if (!clean.description && existing.description) clean.description = existing.description;
    Object.assign(existing, clean, { updatedAt: new Date().toISOString() });
    await setApps(apps);
    return { ok: true, app: existing, updated: true };
  }
  const app = { id: newId(), ...clean, dateSaved: new Date().toISOString() };
  apps.unshift(app);
  await setApps(apps);
  return { ok: true, app, updated: false };
}

// ---------- Reminders ----------
function reminderTime(deadline, daysBefore) {
  const [y, m, d] = deadline.split('-').map(Number);
  return new Date(y, m - 1, d - daysBefore, REMIND_HOUR, 0, 0).getTime();
}

async function rescheduleAlarms() {
  const all = await chrome.alarms.getAll();
  await Promise.all(all.filter((a) => a.name.startsWith('remind|')).map((a) => chrome.alarms.clear(a.name)));
  const { reminders } = await getSettings();
  if (!reminders) return;
  const now = Date.now();
  for (const app of await getApps()) {
    if (!app.deadline || ['Applied', 'OA', 'Interview', 'Offer', 'Rejected'].includes(app.status)) continue;
    for (const days of REMIND_DAYS) {
      const when = reminderTime(app.deadline, days);
      if (when > now) chrome.alarms.create(`remind|${app.id}|${days}`, { when });
    }
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm.name.startsWith('remind|')) return;
  const [, id, days] = alarm.name.split('|');
  const app = (await getApps()).find((a) => a.id === id);
  if (!app) return;
  const when = days === '1' ? 'tomorrow' : `in ${days} days`;
  chrome.notifications.create(`app|${id}|${days}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: `Deadline ${when}: ${app.company || 'Application'}`,
    message: `${app.title || 'Your saved posting'} is due ${app.deadline}. Status: ${app.status}.`,
    priority: 2,
  });
});

chrome.notifications.onClicked.addListener((nid) => {
  const id = nid.split('|')[1];
  chrome.tabs.create({ url: chrome.runtime.getURL(`${DASHBOARD}#${id}`) });
  chrome.notifications.clear(nid);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes[STORAGE_KEY] || changes[SETTINGS_KEY])) rescheduleAlarms();
});
chrome.runtime.onInstalled.addListener(rescheduleAlarms);
chrome.runtime.onStartup.addListener(rescheduleAlarms);

// ---------- Toolbar button: toggle the save panel on the current page ----------
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https?:/.test(tab.url || '')) {
    chrome.tabs.create({ url: chrome.runtime.getURL(DASHBOARD) });
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'IT_OPEN_PANEL' });
  } catch (_) {
    // Not a pre-registered job site: inject on demand (activeTab grants access).
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/parsers.js', 'src/content/content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'IT_OPEN_PANEL' });
  }
});

// ---------- Messages from content script / dashboard ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'IT_SAVE': return saveApp(msg.data || {});
      case 'IT_FIND_BY_URL': {
        const app = (await getApps()).find((a) => normUrl(a.url) === normUrl(msg.url));
        return { app: app || null };
      }
      case 'IT_OPEN_DASHBOARD':
        await chrome.tabs.create({ url: chrome.runtime.getURL(DASHBOARD + (msg.id ? '#' + msg.id : '')) });
        return { ok: true };
      case 'IT_TEST_REMINDER': { // used by the dashboard "Send test notification" button
        chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'),
          title: 'Internship Tracker', message: 'Reminders are working! You\'ll be notified 3 days and 1 day before deadlines.' });
        return { ok: true };
      }
      default: return { ok: false, error: 'unknown message' };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
