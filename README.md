# Job Tracker

A free Chrome extension (Manifest V3) that helps college students track internship and job applications.

- **One-click save** from Handshake, Indeed, Workday, Greenhouse and Lever (a floating **＋ Save job** button), or from **any** job page by clicking the toolbar icon.
- **LinkedIn is click-only:** nothing from the extension runs on LinkedIn until you click the toolbar icon on a job page. There's no floating button, no watching the page and no automatic "See more" clicks, and the form removes itself when closed. LinkedIn's User Agreement restricts third-party tools that collect data from its site and it warns accounts it suspects of using them, so this keeps the extension's footprint there to one user-requested read of the job you're viewing.
- **Autofill:** role title, company, location, pay and deadline are pulled from the page. You can edit every field before saving.
- **Dashboard:** sortable table, status dropdown (Saved, Applied, OA, Interview, Offer, Rejected), notes, search, status filters and stats.
- **Saved job description:** the full posting text is stored with each job, so you still have it if the posting is taken down. View it with the 📄 button on the dashboard; it's also searchable and included in the CSV.
- **Deadline colors:** jobs still marked *Saved* turn yellow 3 days before the deadline, orange at 2 days and red at 1 day or the day of. Once you change the status (Applied, OA, …) the row goes back to normal, even if the posting later closes.
- **Expired jobs are kept, not deleted:** a past-deadline job you never applied to is faded with an "expired" tag. Turn on **Hide expired** to hide those.
- **Deadline reminders:** desktop notifications 3 days and 1 day before a deadline (only for applications still marked *Saved*).
- **Export to CSV**, which opens in Excel, Google Sheets or Numbers.
- **Private:** everything is stored in `chrome.storage.local`. There is no backend and no tracking. See [PRIVACY.md](PRIVACY.md).

Plain JavaScript, with no build step.

## Project layout

```
manifest.json
icons/                     16/32/48/128 px icons
src/background.js          service worker: saving, de-duplication, alarms, notifications, toolbar button
src/content/parsers.js     site-specific parsers + JSON-LD + generic fallback
src/content/content.js     floating Save button and edit panel (shadow DOM)
src/dashboard/             dashboard page (HTML/CSS/JS)
tests/parsers.test.mjs     parser unit tests (jsdom)
tests/e2e.mjs              end-to-end tests in real Chromium
tests/fixtures/            sample job pages
```

## How autofill works

`parsers.js` combines three sources in this priority order:

1. **A site-specific parser** (LinkedIn, Handshake, Indeed, Workday, Greenhouse, Lever) using that site's DOM selectors.
2. **JSON-LD `JobPosting` data**, which many applicant tracking systems embed (title, company, location, `baseSalary`, `validThrough` → deadline).
3. **A generic fallback**: `<h1>`, `og:title` ("Role at Company"), `og:site_name`, plus text patterns for pay (`$25/hr`, `$80,000 - $95,000 per year`) and deadlines ("Apply by Jan 20, 2027", "Deadline: 04/01/2027").

Job sites change their HTML often. If a field stops filling in, click **Fields wrong? Copy page info** at the bottom of the save form: it copies an outline of the job area of the page (no navigation, messages or form fields) plus what was detected, which is everything needed to fix the parser. Then update the selector lists in `sites.<name>.parse` and add a fixture plus a test case.

To add a new site: add an entry to `sites` in `parsers.js`, and add its URL pattern to `content_scripts.matches` in `manifest.json` if you want the floating button to appear there automatically.

## Install

**Repo:** https://github.com/Joppenheimer1/internship-tracker

**Direct download:** https://github.com/Joppenheimer1/internship-tracker/archive/refs/heads/main.zip

1. Download the zip above and unzip it. Keep the folder somewhere permanent (for example `Documents`), because Chrome loads the extension from it.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped folder, `internship-tracker-main` (the one containing `manifest.json`).
5. Pin the extension: puzzle-piece icon → pin **Job Tracker**.
6. Open a Handshake, Indeed, Greenhouse, Lever or Workday job: a **＋ Save job** button appears at the bottom right. On LinkedIn (or any other site), click the Job Tracker toolbar icon instead.
7. Open the dashboard from the panel's **Dashboard** button, or right-click the toolbar icon → **Options**.

**To update:** download the zip again, unzip it over the same folder, then click the reload ↻ icon on Job Tracker's card in `chrome://extensions`. Your saved jobs are kept.

If you're editing the code, click the reload ↻ icon on the extension's card in `chrome://extensions`, then refresh any open job pages.

**Check reminders:** on the dashboard, click **Test notification**. If nothing appears, make sure notifications are allowed for Chrome in your operating system's settings (macOS: System Settings → Notifications → Google Chrome; Windows: Settings → System → Notifications).

## Run the tests

```bash
npm install
```

```bash
npm test
```

```bash
npm run test:e2e
```

- `npm test` runs the parser unit tests against the fixture pages (26 tests).
- `npm run test:e2e` starts headless Chromium with the extension loaded and walks through the full flow: LinkedIn click-only behavior (nothing injected until the icon is clicked, no auto-clicks, cleanup on close), save and edit, duplicate handling, Handshake autofill and switching jobs without a reload, Greenhouse JSON-LD, the toolbar button on an unlisted site, then the dashboard (sorting, status changes, notes, search, filter, add, delete), CSV export, alarm scheduling, notifications, and the reminders on/off toggle (26 steps). It needs Playwright (`npm i -D playwright && npx playwright install chromium`). Job sites are served from `tests/fixtures`, so no network access is needed. Set `SHOTS_DIR=/some/dir` to save screenshots.

Note: Chrome 137+ ignores the `--load-extension` flag, so the e2e script loads the extension through the DevTools protocol (`Extensions.loadUnpacked`). It also gives its temporary copy of the extension `<all_urls>` access, because a headless browser can't click the toolbar to grant `activeTab`. The shipped manifest does **not** ask for that access.

## Publish to the Chrome Web Store

1. **Prepare**
   - Bump `version` in `manifest.json` for every upload.
   - Replace the placeholder icons in `icons/` with your final artwork if you like (a 128×128 PNG is required).
   - Put your support email in `PRIVACY.md` and host the policy at a public URL. A GitHub Pages site, a public Gist or a Google Doc shared publicly all work.
2. **Package**
   ```bash
   npm run zip
   ```
   This creates `job-tracker.zip` containing only `manifest.json`, `icons/` and `src/`.
3. **Register** at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). There is a one-time $5 registration fee, and you must verify your email.
4. **New item** → upload the zip.
5. **Store listing:** description, category (*Productivity* or *Tools*), at least one screenshot (1280×800 or 640×400), and a 440×280 promo tile.
6. **Privacy practices tab**
   - *Single purpose:* "Save job postings and track internship/job application status."
   - *Permission justifications:*
     - `storage` / `unlimitedStorage`: stores the user's saved applications and job descriptions locally (unlimited so long descriptions never hit the 10 MB default).
     - `alarms` / `notifications`: deadline reminders.
     - `activeTab` / `scripting`: reads the current job posting when the user clicks the toolbar button.
     - Host permissions for the job sites: show the Save button on job posting pages.
   - *Remote code:* **No.**
   - *Data usage:* the extension collects "Website content" only to store it locally. Certify that data is not sold, not used for unrelated purposes, and not transferred off the device.
   - *Privacy policy URL:* the public URL from step 1.
7. **Distribution:** Public (or Unlisted to share a link with classmates first) → **Submit for review**. Reviews usually take a few days. Asking for few permissions, as this extension does, helps review go faster.
8. **Updates:** bump the version, run `npm run zip` again, then **Package → Upload new package** → submit.

## Data format

`chrome.storage.local` holds:

```js
applications: [{ id, title, company, location, salary, deadline /* YYYY-MM-DD */, url, description,
                 status, notes, source, dateSaved /* ISO */, updatedAt? }]
settings: { reminders: true, hideExpired: false }
```

## License

MIT
