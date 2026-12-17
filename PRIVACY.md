# Privacy Policy — Internship Tracker

_Last updated: December 15, 2026_

Internship Tracker ("the extension") is a free Chrome extension that helps students keep track of internship and job applications. This policy explains what data the extension handles and what it does with it.

## The short version

**Your data stays on your computer.** The extension has no servers, no accounts, no analytics and no ads. We (the developers) never receive, see, sell or share any of your information.

## What the extension stores

When you click **Save job**, the extension reads the job posting you are viewing and stores the following in your browser's local extension storage (`chrome.storage.local`):

- Job title, company name, location, pay/salary and application deadline (as shown on the posting, after you review and edit them)
- The posting's URL
- The text of the job description, so you keep it if the posting is removed
- The date you saved it
- The status you choose (Saved, Applied, OA, Interview, Offer, Rejected)
- Any notes you type
- Your settings (for example, whether deadline reminders are on)

This data never leaves your device. It is not synced to your Google account, and it is not sent to the developers or any third party.

## When the extension reads web pages

- On supported job sites (Handshake, Indeed, Workday, Greenhouse and Lever), the extension shows a small **Save job** button. It reads the page only to fill in the save form, and only when you open that form.
- On LinkedIn and any other site, the extension does nothing until you click its toolbar icon. That click gives it temporary access to that one tab (Chrome's `activeTab` permission) so it can read the job details.
- The extension does not track your browsing, record pages you visit, or read pages you have not asked it to save from.

## Permissions and why they're needed

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | Saves your applications, job descriptions and settings locally, without Chrome's 10 MB cap. |
| `alarms` | Schedules deadline reminders. |
| `notifications` | Shows reminders 3 days and 1 day before a deadline. |
| `activeTab`, `scripting` | Lets the toolbar button read the job posting in the current tab, only when you click it. |
| Job site access (Handshake, Indeed, Workday, Greenhouse, Lever) | Shows the Save button on those job pages. LinkedIn is not included: there the extension runs only when you click its icon. |

## Exporting and deleting your data

- **Export:** use **Export CSV** on the dashboard to download your applications.
- **Delete:** delete individual applications from the dashboard. To delete everything, remove the extension (Chrome erases its local storage when you uninstall).

## Children

The extension is meant for students and job seekers. It does not knowingly collect personal information from anyone, because it sends no data anywhere.

## Changes

If this policy changes, the new version will be posted here with a new "Last updated" date. Any change that would send data off your device would require a new extension version and an update to this policy first.

## Contact

Questions? Contact the developer at: **[your-support-email@example.com]**
