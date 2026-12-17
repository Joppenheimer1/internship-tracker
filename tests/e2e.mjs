// End-to-end: loads the unpacked extension in Chromium and drives real pages.
// Job-site requests are intercepted and served from tests/fixtures.
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SRC = path.resolve(new URL('..', import.meta.url).pathname);
// Test copy of the extension. A real toolbar click grants activeTab; headless tests
// can't click the toolbar, so the copy gets host access instead (test-only).
const { cpSync, writeFileSync } = await import('node:fs');
const EXT = mkdtempSync(path.join(tmpdir(), 'it-ext-'));
for (const f of ['manifest.json', 'icons', 'src']) cpSync(path.join(SRC, f), path.join(EXT, f), { recursive: true });
const mf = JSON.parse(readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(mf));
const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const shots = process.env.SHOTS_DIR;
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log('✓', name); };

// Chromium 137+ ignores --load-extension, so launch it ourselves with a debug port
// and load the unpacked extension through the DevTools protocol.
const { spawn } = require('node:child_process');
const PORT = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(chromium.executablePath(), ['--headless=new', '--no-sandbox', '--no-first-run',
  '--enable-unsafe-extension-debugging', `--remote-debugging-port=${PORT}`, '--window-size=1280,800',
  `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'it-'))}`, 'about:blank'], { stdio: 'ignore' });
let browser;
for (let i = 0; i < 50 && !browser; i++) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { await new Promise((r) => setTimeout(r, 200)); }
}
const bs = await browser.newBrowserCDPSession();
const { id: extId } = await bs.send('Extensions.loadUnpacked', { path: EXT });
const ctx = browser.contexts()[0];
const routes = { 'www.linkedin.com': 'linkedin.html', 'job-boards.greenhouse.io': 'greenhouse.html', 'tinystartup.example': 'generic.html', 'app.joinhandshake.com': 'handshake-split.html', 'columbiaengineering.joinhandshake.com': 'handshake-real.html', 'school.joinhandshake.com': 'handshake-real2.html', 'nyu.joinhandshake.com': 'handshake-real3.html' };
await ctx.route(/^https:\/\//, (route) => {
  const u = new URL(route.request().url());
  const f = routes[u.hostname] || process.env['FX_' + u.hostname];
  return f ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: fx(f) }) : route.abort();
});
let sw;
for (let i = 0; i < 50 && !sw; i++) { sw = ctx.serviceWorkers().find((w) => w.url().includes(extId)); if (!sw) await new Promise((r) => setTimeout(r, 200)); }
const storage = () => sw.evaluate(() => chrome.storage.local.get(null));

const page = await ctx.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
// Same calls chrome.action.onClicked makes (the toolbar can't be clicked headless)
const toolbar = (urlPattern) => sw.evaluate(async (pat) => {
  const [tab] = await chrome.tabs.query({ url: pat });
  try { await chrome.tabs.sendMessage(tab.id, { type: 'IT_OPEN_PANEL' }); }
  catch (_) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/parsers.js', 'src/content/content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'IT_OPEN_PANEL' });
  }
}, urlPattern);
const injected = () => page.evaluate(() => !!document.getElementById('internship-tracker-root') || !!window.__internshipTrackerLoaded);
await step('LinkedIn is click-only: nothing runs on the page until the toolbar icon is clicked', async () => {
  await page.goto('https://www.linkedin.com/jobs/view/4012345678/?trk=xyz');
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#internship-tracker-root').count(), 0);
});
// closed shadow root → interact via a test hook-free approach: keyboard/mouse on coordinates
const fabBox = { x: 1280 - 20 - 60, y: 800 - 20 - 18 };
await step('toolbar click opens a prefilled, editable panel and saves', async () => {
  await toolbar('https://www.linkedin.com/*');
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: `${shots}/1-linkedin-panel.png` });
  // Focus is on the title field; tab through and edit notes
  const active = await page.evaluate(() => document.activeElement.id);
  assert.equal(active, 'internship-tracker-root');
  await page.keyboard.press('End');
  await page.keyboard.type(' (edited)');
  await page.keyboard.press('Enter'); // submit
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: `${shots}/2-linkedin-saved.png` });
  const { applications: apps } = await storage();
  assert.equal(apps.length, 1);
  const a = apps[0];
  assert.equal(a.title, 'Software Engineering Intern - Summer 2027 (edited)');
  assert.equal(a.company, 'Acme Robotics');
  assert.equal(a.location, 'Boston, MA');
  assert.equal(a.salary, '$35/hr - $45/hr');
  assert.equal(a.deadline, '2027-01-15');
  assert.equal(a.url, 'https://www.linkedin.com/jobs/view/4012345678/');
  assert.equal(a.status, 'Saved');
  assert.ok(a.dateSaved);
  assert.match(a.description, /^About the job\nJoin our team!.*\n• Build robot control software/s);
});
await step('re-saving the same posting updates instead of duplicating', async () => {
  await page.reload();
  await page.waitForTimeout(800);
  await toolbar('https://www.linkedin.com/*');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const { applications: apps } = await storage();
  assert.equal(apps.length, 1);
});
await step('deadline reminder alarms scheduled 3 days and 1 day before', async () => {
  const alarms = await sw.evaluate(() => chrome.alarms.getAll());
  const names = alarms.map((a) => a.name.split('|')[2]).sort();
  assert.deepEqual(names, ['1', '3']);
  const t = new Date(alarms.find((a) => a.name.endsWith('|1')).scheduledTime);
  assert.equal(t.getDate(), 14); assert.equal(t.getHours(), 9);
});

await step('Greenhouse page saves via JSON-LD with status chosen in panel', async () => {
  await page.goto('https://job-boards.greenhouse.io/stripe/jobs/123');
  await page.waitForTimeout(800);
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(300);
  const panel = page.locator('#internship-tracker-root form');
  await panel.locator('select[name=status]').selectOption('Applied');
  await panel.locator('textarea[name=notes]').fill('Referred by Sam');
  await panel.locator('button[type=submit]').click();
  await page.waitForTimeout(400);
  const a = (await storage()).applications.find((x) => x.company === 'Stripe');
  assert.equal(a.title, 'Data Science Intern');
  assert.equal(a.status, 'Applied');
  assert.equal(a.notes, 'Referred by Sam');
  assert.equal(a.deadline, '2027-02-01');
});
await step('unlisted site: no auto button, toolbar-style injection opens panel', async () => {
  await page.goto('https://tinystartup.example/careers/backend-intern');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#internship-tracker-root').count(), 0);
  // Same calls chrome.action.onClicked makes (the toolbar can't be clicked headless)
  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://tinystartup.example/*' });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/parsers.js', 'src/content/content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'IT_OPEN_PANEL' });
  });
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: `${shots}/3-generic-panel.png` });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const a = (await storage()).applications.find((x) => x.company === 'Tiny Startup');
  assert.equal(a.title, 'Backend Engineering Intern');
  assert.equal(a.salary, '$30/hour');
  assert.equal(a.deadline, '2027-04-01');
});

const hsDetail = (title, company, place, pay, by, desc) => `
  <div class="sc-hdr"><a href="/e/1"><img alt="${company} logo" src="x.png"></a><a href="/e/1">${company}</a>
    <h1>${title}</h1><div><span>Posted today</span></div></div>
  <div class="sc-facts"><div><span>${place}</span></div><div><span>${pay}</span></div><div><span>Apply by ${by}</span></div><button>Apply</button></div>
  <div class="sc-desc"><h3>Job description</h3><div><p>${desc}</p></div></div>`;
// Mimic a single-page app: URL changes first, the new job renders a moment later.
const spaClick = (pg, url, html, delay = 600) => pg.evaluate(([url, html, delay]) => {
  history.pushState({}, '', url);
  setTimeout(() => { document.querySelector('.sc-detail').innerHTML = html; }, delay);
}, [url, html, delay]);
const panel = page.locator('#internship-tracker-root form');
const field = (n) => panel.locator(`[name=${n}]`).inputValue();

await step('Handshake: title, company, location, pay, deadline autofill from the open job', async () => {
  await page.goto('https://app.joinhandshake.com/stu/jobs/333');
  await page.waitForTimeout(700);
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(300);
  assert.equal(await field('title'), 'Policy Research Intern');
  assert.equal(await field('company'), 'City of Boston');
  assert.equal(await field('location'), 'Boston, MA');
  assert.equal(await field('salary'), '$22/hr');
  assert.equal(await field('deadline'), '2027-01-20');
  if (shots) await page.screenshot({ path: `${shots}/9-handshake.png` });
  await panel.locator('button[type=submit]').click();
  await page.waitForTimeout(2200); // panel auto-closes after saving
});
await step('Handshake: second job without refreshing gets its own details and pay', async () => {
  await spaClick(page, '/stu/jobs/222', hsDetail('Software Engineering Intern', 'Datadog', 'Hybrid, based in New York, NY', '$52/hr', 'February 2, 2027', 'Build monitoring tools.'));
  await page.waitForTimeout(150); // click Save before the new job has rendered
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(1200);
  assert.equal(await field('title'), 'Software Engineering Intern');
  assert.equal(await field('company'), 'Datadog');
  assert.equal(await field('location'), 'New York, NY');
  assert.equal(await field('salary'), '$52/hr');
  assert.equal(await field('deadline'), '2027-02-02');
  assert.equal(await field('url'), 'https://app.joinhandshake.com/stu/jobs/222');
  assert.match(await field('description'), /Build monitoring tools/);
});
await step('Handshake: switching jobs while the form is open refills it', async () => {
  await spaClick(page, '/stu/jobs/444', hsDetail('Finance Intern', 'Fidelity', 'Remote', 'No pay listed', 'March 1, 2027', 'Support FP&A.'));
  await page.waitForTimeout(1800);
  assert.equal(await field('title'), 'Finance Intern');
  assert.equal(await field('company'), 'Fidelity');
  assert.equal(await field('location'), 'Remote');
  assert.equal(await field('salary'), ''); // not carried over from the previous job
  await panel.locator('button[type=submit]').click();
  await page.waitForTimeout(400);
  const hs = (await storage()).applications.filter((a) => a.source === 'handshake').map((a) => a.company).sort();
  assert.deepEqual(hs, ['City of Boston', 'Fidelity']);
  // clean up so the dashboard steps below start from the same data
  await sw.evaluate(async () => { const r = await chrome.storage.local.get('applications');
    await chrome.storage.local.set({ applications: r.applications.filter((a) => a.source !== 'handshake') }); });
});
await step('Handshake career-center page (from bug screenshot) fills every field', async () => {
  await page.goto('https://columbiaengineering.joinhandshake.com/job-search/9876543?page=1');
  await page.waitForTimeout(700);
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(400);
  assert.equal(await field('title'), 'Technical Support Associate- The Center for Public Research and Leadership (CPRL), Columbia University');
  assert.equal(await field('company'), 'Columbia Engineering Employer Network');
  assert.equal(await field('location'), 'Remote');
  assert.equal(await field('salary'), '$25/hr');
  assert.equal(await field('deadline'), '2027-01-08');
  assert.match(await field('description'), /^At a glance\n\$25\/hr/);
  if (shots) await page.screenshot({ path: `${shots}/10-handshake-real.png` });
  await panel.locator('.close').click();
});
await step('Handshake description: no share button or hidden share popover text', async () => {
  await page.goto('https://school.joinhandshake.com/job-search/111');
  await page.waitForTimeout(700);
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(1400);
  const d = await field('description');
  assert.match(d, /How to Apply\nTo apply, please email your resume/);
  assert.doesNotMatch(d, /Share this job|Copy the link|\$90/);
  assert.equal(await field('salary'), '$25/hr');
  await panel.locator('.close').click();
});
await step('Handshake: biggest-text title, split location, "More" expanded for full description', async () => {
  await page.goto('https://nyu.joinhandshake.com/job-search/222');
  await page.waitForTimeout(700);
  await page.mouse.click(fabBox.x, fabBox.y);
  await page.waitForTimeout(1400);
  assert.equal(await field('title'), 'AI Investment Start Up');
  assert.equal(await field('company'), 'Conviction');
  assert.equal(await field('location'), 'New York, NY (Remote or hybrid)');
  assert.equal(await field('salary'), '$30–60/hr');
  assert.equal(await field('deadline'), '2026-12-18');
  const d = await field('description');
  assert.match(d, /The Opportunity\nWe are looking for analysts to build research tools\.\n• Python\n• Financial modeling/);
  assert.doesNotMatch(d, /^More$/m);
  // "More options" (…) menu was not clicked
  assert.equal(await page.locator('button[aria-label="More options"]').count(), 1);
  if (shots) await page.screenshot({ path: `${shots}/11-handshake-more.png` });
  await panel.locator('.close').click();
});
await step('LinkedIn: no "See more" auto-click, form removes itself on close, no page watching', async () => {
  await page.goto('https://www.linkedin.com/jobs/view/4012345678/');
  await page.evaluate(() => {
    const b = document.createElement('button'); b.textContent = 'See more';
    b.onclick = () => { window.__seeMoreClicked = true; }; document.body.appendChild(b);
  });
  assert.equal(await injected(), false);
  await toolbar('https://www.linkedin.com/*');
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => !!window.__seeMoreClicked), false);
  assert.equal(await page.locator('#internship-tracker-root form').isVisible(), true);
  await page.locator('#internship-tracker-root .close').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#internship-tracker-root').count(), 0); // nothing left on the page
  await page.evaluate(() => history.pushState({}, '', '/jobs/search/?currentJobId=999'));
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#internship-tracker-root').count(), 0); // no button appears on navigation
  // clicking the icon again on the next job works
  await toolbar('https://www.linkedin.com/*');
  await page.waitForTimeout(3000); // same heading on screen → waits up to 2.5s for a new job to render
  assert.equal(await page.locator('#internship-tracker-root [name=url]').inputValue(), 'https://www.linkedin.com/jobs/view/999/');
  await page.locator('#internship-tracker-root .close').click();
});

const dash = await ctx.newPage();
await dash.setViewportSize({ width: 1280, height: 800 });
await step('dashboard lists all applications with stats', async () => {
  await sw.evaluate(async () => {
    const r = await chrome.storage.local.get('applications');
    const extra = [
      { id: 'x1', company: 'Zeta Labs', title: 'ML Intern', location: 'Remote', salary: '$50/hr', deadline: '', status: 'Interview', notes: 'Final round "Friday", bring portfolio', url: 'https://zeta.example/j', dateSaved: '2026-11-01T10:00:00Z' },
      { id: 'x2', company: 'Beta Bank', title: '=Analyst Intern', location: 'New York, NY', salary: '', deadline: '2026-12-18', status: 'Rejected', notes: '', url: '', dateSaved: '2026-10-05T10:00:00Z' },
    ];
    await chrome.storage.local.set({ applications: [...r.applications, ...extra] });
  });
  await dash.goto(`chrome-extension://${extId}/src/dashboard/dashboard.html`);
  await dash.waitForSelector('tbody tr');
  assert.equal(await dash.locator('tbody tr').count(), 5);
  assert.equal(await dash.locator('.stat').first().locator('b').textContent(), '5');
  if (shots) await dash.screenshot({ path: `${shots}/4-dashboard.png` });
});
const companies = () => dash.locator('td.company').allTextContents();
await step('sortable columns (asc/desc, empties last)', async () => {
  await dash.click('th[data-sort=company]');
  assert.deepEqual(await companies(), ['Acme Robotics', 'Beta Bank', 'Stripe', 'Tiny Startup', 'Zeta Labs']);
  await dash.click('th[data-sort=company]');
  assert.deepEqual(await companies(), ['Zeta Labs', 'Tiny Startup', 'Stripe', 'Beta Bank', 'Acme Robotics']);
  await dash.click('th[data-sort=deadline]');
  assert.deepEqual(await companies(), ['Beta Bank', 'Acme Robotics', 'Stripe', 'Tiny Startup', 'Zeta Labs']);
  await dash.click('th[data-sort=status]');
  const st = await dash.locator('select.status').evaluateAll((els) => els.map((e) => e.value));
  assert.deepEqual(st, ['Saved', 'Saved', 'Applied', 'Interview', 'Rejected']);
  assert.deepEqual((await companies()).slice(0, 2), ['Tiny Startup', 'Acme Robotics']); // tie → newest first
});
await step('status dropdown persists', async () => {
  await dash.locator('tr', { hasText: 'Acme Robotics' }).locator('select.status').selectOption('OA');
  await dash.waitForTimeout(200);
  assert.equal((await storage()).applications.find((a) => a.company === 'Acme Robotics').status, 'OA');
});
await step('notes editing via dialog', async () => {
  await dash.locator('tr', { hasText: 'Tiny Startup' }).locator('td.notes').click();
  await dash.locator('textarea[name=notes]').fill('Emailed recruiter on 12/10');
  if (shots) await dash.screenshot({ path: `${shots}/5-edit-dialog.png` });
  await dash.click('button[value=save]');
  await dash.waitForTimeout(200);
  assert.equal((await storage()).applications.find((a) => a.company === 'Tiny Startup').notes, 'Emailed recruiter on 12/10');
  assert.match(await dash.locator('tr', { hasText: 'Tiny Startup' }).locator('td.notes').textContent(), /Emailed recruiter/);
});
await step('search + status filter', async () => {
  await dash.fill('#search', 'remote');
  assert.deepEqual(await companies(), ['Tiny Startup', 'Zeta Labs']); // Tiny matches via its saved description
  await dash.fill('#search', 'portfolio');
  assert.deepEqual(await companies(), ['Zeta Labs']);
  await dash.fill('#search', '');
  await dash.click('.chip[data-filter=Applied]');
  assert.deepEqual(await companies(), ['Stripe']);
  await dash.click('.chip[data-filter=All]');
});
await step('add manually + delete', async () => {
  await dash.click('#add');
  await dash.fill('input[name=title]', 'Ops Intern'); await dash.fill('input[name=company]', 'Manual Co');
  await dash.click('button[value=save]'); await dash.waitForTimeout(200);
  assert.equal(await dash.locator('tbody tr').count(), 6);
  dash.once('dialog', (d) => d.accept());
  await dash.locator('tr', { hasText: 'Manual Co' }).locator('.delete').click();
  await dash.waitForTimeout(200);
  assert.equal((await storage()).applications.length, 5);
});
await step('CSV export (quoted, formula-safe)', async () => {
  const [dl] = await Promise.all([dash.waitForEvent('download'), dash.click('#export')]);
  const csv = readFileSync(await dl.path(), 'utf8');
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/export.csv`, csv);
  const lines = csv.replace(/^﻿/, '').split('\r\n');
  assert.equal(lines[0], 'Company,Role,Location,Pay,Status,Deadline,Date Saved,URL,Notes,Job Description');
  assert.equal(lines.length, 6);
  assert.ok(csv.includes('"Final round ""Friday"", bring portfolio"'));
  assert.ok(csv.includes("'=Analyst Intern"));
  assert.ok(csv.includes('"Boston, MA"'));
});
await step('alarm firing creates a notification', async () => {
  const before = (await sw.evaluate(() => chrome.alarms.getAll())).length;
  assert.ok(before >= 2);
  // Trigger the reminder handler directly with a real alarm firing 1s from now
  const id = (await storage()).applications.find((a) => a.company === 'Tiny Startup').id;
  await sw.evaluate((id) => chrome.alarms.create(`remind|${id}|1`, { when: Date.now() + 500 }), id);
  await new Promise((r) => setTimeout(r, 2500));
  const n = await sw.evaluate(() => new Promise((r) => chrome.notifications.getAll(r)));
  assert.ok(Object.keys(n).some((k) => k.startsWith(`app|${id}|1`)), JSON.stringify(n));
});
await step('turning reminders off clears alarms; on restores', async () => {
  await dash.uncheck('#reminders'); await dash.waitForTimeout(300);
  assert.equal((await sw.evaluate(() => chrome.alarms.getAll())).filter((a) => a.name.startsWith('remind|')).length, 0);
  await dash.check('#reminders'); await dash.waitForTimeout(300);
  // Acme is now OA (submitted) → no reminders; Tiny Startup (Saved, Apr 1) → 2 alarms
  const names = (await sw.evaluate(() => chrome.alarms.getAll())).map((a) => a.name);
  assert.equal(names.length, 2, names.join());
});
await step('deadline colors: 3d yellow, 2d orange, ≤1d red, expired faded; applied = default', async () => {
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  await sw.evaluate(async (rows) => {
    const r = await chrome.storage.local.get('applications');
    await chrome.storage.local.set({ applications: [...r.applications, ...rows] });
  }, [
    { id: 'c3', company: 'Three Co', title: 'Intern', status: 'Saved', deadline: iso(3), dateSaved: '2026-01-01T00:00:00Z' },
    { id: 'c2', company: 'Two Co', title: 'Intern', status: 'Saved', deadline: iso(2), dateSaved: '2026-01-01T00:00:00Z' },
    { id: 'c1', company: 'One Co', title: 'Intern', status: 'Saved', deadline: iso(1), dateSaved: '2026-01-01T00:00:00Z' },
    { id: 'c0', company: 'Today Co', title: 'Intern', status: 'Saved', deadline: iso(0), dateSaved: '2026-01-01T00:00:00Z' },
    { id: 'cx', company: 'Gone Co', title: 'Intern', status: 'Saved', deadline: iso(-2), dateSaved: '2026-01-01T00:00:00Z', description: 'Old posting text kept after takedown.' },
    { id: 'ca', company: 'Applied Co', title: 'Intern', status: 'Applied', deadline: iso(-2), dateSaved: '2026-01-01T00:00:00Z' },
    { id: 'cs', company: 'Soon Applied', title: 'Intern', status: 'Applied', deadline: iso(1), dateSaved: '2026-01-01T00:00:00Z' },
  ]);
  await dash.waitForTimeout(300);
  const cls = (id) => dash.locator(`tr[data-id="${id}"]`).getAttribute('class');
  assert.equal(await cls('c3'), 'row-u3');
  assert.equal(await cls('c2'), 'row-u2');
  assert.equal(await cls('c1'), 'row-u1');
  assert.equal(await cls('c0'), 'row-u1');
  assert.equal(await cls('cx'), 'row-expired');
  assert.equal(await cls('ca'), '');   // applied + posting gone → default
  assert.equal(await cls('cs'), '');   // applied before deadline → default
  const bg = await dash.locator('tr[data-id="c1"]').evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.equal(bg, 'rgb(254, 242, 242)');
  await dash.click('th[data-sort=deadline]');
  if (shots) await dash.screenshot({ path: `${shots}/7-colors.png`, fullPage: true });
});
await step('status change to Applied removes the color', async () => {
  await dash.locator('tr[data-id="c1"] select.status').selectOption('Applied');
  await dash.waitForTimeout(300);
  assert.equal(await dash.locator('tr[data-id="c1"]').getAttribute('class'), '');
});
await step('expired jobs kept, hideable; description viewable', async () => {
  await dash.check('#hideExpired'); await dash.waitForTimeout(100);
  assert.equal(await dash.locator('tr[data-id="cx"]').count(), 0);
  assert.equal(await dash.locator('tr[data-id="ca"]').count(), 1); // applied ones never hidden
  await dash.uncheck('#hideExpired'); await dash.waitForTimeout(100);
  await dash.locator('tr[data-id="cx"] .desc').click();
  assert.equal(await dash.locator('textarea[name=description]').inputValue(), 'Old posting text kept after takedown.');
  if (shots) await dash.screenshot({ path: `${shots}/8-description.png` });
  await dash.click('button[value=cancel]');
});
await step('dashboard has no console errors', async () => {
  const errs = [];
  dash.on('pageerror', (e) => errs.push(e.message));
  await dash.reload(); await dash.waitForTimeout(400);
  assert.deepEqual(errs, []);
  if (shots) await dash.screenshot({ path: `${shots}/6-dashboard-final.png` });
});
await browser.close(); proc.kill();
process.exit(0);
console.log(`\n${passed} e2e steps passed`);
