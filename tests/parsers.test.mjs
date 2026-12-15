import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import '../src/content/parsers.js';
const { parseJob, parseDate, findDeadline, findSalary } = globalThis.ITParsers;

const load = (file, url) => {
  const dom = new JSDOM(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8'), { url });
  return parseJob(dom.window.document, new URL(url));
};

test('LinkedIn job view page', () => {
  const j = load('linkedin.html', 'https://www.linkedin.com/jobs/view/4012345678/?trk=abc&refId=x');
  assert.equal(j.title, 'Software Engineering Intern - Summer 2027');
  assert.equal(j.company, 'Acme Robotics');
  assert.equal(j.location, 'Boston, MA');
  assert.equal(j.salary, '$35/hr - $45/hr');
  assert.equal(j.deadline, '2027-01-15');
  assert.equal(j.url, 'https://www.linkedin.com/jobs/view/4012345678/');
  assert.equal(j.source, 'linkedin');
  assert.equal(j.description, 'About the job\nJoin our team! Applications close January 15, 2027. Pay: $35/hr - $45/hr.\n• Build robot control software\n• Pair with senior engineers');
});

test('LinkedIn collections page uses canonical currentJobId URL', () => {
  const j = load('linkedin.html', 'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=999');
  assert.equal(j.url, 'https://www.linkedin.com/jobs/view/999/');
});

test('date + salary helpers', () => {
  assert.equal(parseDate('2027-03-01T23:59:00Z'), '2027-03-01');
  assert.equal(parseDate('3/1/2027'), '2027-03-01');
  assert.equal(parseDate('March 1st, 2027'), '2027-03-01');
  assert.equal(findDeadline('Apply by Feb 3, 2027 to be considered'), '2027-02-03');
  assert.equal(findDeadline('Deadline: 02/10/2027'), '2027-02-10');
  assert.equal(findDeadline('No dates here'), '');
  assert.equal(findSalary('Compensation: $80,000 - $95,000 per year'), '$80,000 - $95,000 per year');
  assert.equal(findSalary('$25/hr'), '$25/hr');
});

const cases = [
  ['greenhouse.html', 'https://job-boards.greenhouse.io/stripe/jobs/123',
    { title: 'Data Science Intern', company: 'Stripe', location: 'San Francisco, CA', salary: '$48 - $55/hr', deadline: '2027-02-01', source: 'greenhouse' }],
  ['lever.html', 'https://jobs.lever.co/figma/abc-123',
    { title: 'Product Design Intern', company: 'Figma', location: 'New York, NY', salary: '$40/hr', deadline: '2027-03-03', source: 'lever' }],
  ['indeed.html', 'https://www.indeed.com/viewjob?jk=abc',
    { title: 'Marketing Intern', company: 'Whole Foods Market', location: 'Austin, TX 78701', salary: '$18 - $22', source: 'indeed' }],
  ['workday.html', 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Chicago/Finance-Intern_R1',
    { title: 'Finance Intern (Summer 2027)', company: 'Acme', location: 'Chicago, IL', source: 'workday' }],
  ['handshake.html', 'https://app.joinhandshake.com/stu/jobs/9876',
    { title: 'Research Assistant Intern', company: 'Mayo Clinic', location: 'Rochester, MN', deadline: '2027-01-20', source: 'handshake' }],
  ['generic.html', 'https://tinystartup.example/careers/backend-intern',
    { title: 'Backend Engineering Intern', company: 'Tiny Startup', salary: '$30/hour', deadline: '2027-04-01', source: 'generic' }],
];
for (const [file, url, want] of cases) {
  test(`parser: ${file}`, () => {
    const j = load(file, url);
    for (const [k, v] of Object.entries(want)) assert.equal(j[k], v, `${file} ${k}`);
  });
}

const descWants = {
  'greenhouse.html': 'Work on fraud models.',
  'lever.html': /Design delightful collaboration tools/,
  'indeed.html': /in-store campaigns/,
  'workday.html': /FP&A reporting/,
  'handshake.html': /clinical research/,
  'generic.html': /Pay \$30\/hour/,
};
for (const [file, url] of cases) {
  test(`description captured: ${file}`, () => {
    const d = load(file, url).description;
    const want = descWants[file];
    if (typeof want === 'string') assert.equal(d, want); else assert.match(d, want);
  });
}

test('Handshake split view: reads the open job, not the list or stale JSON-LD', () => {
  const j = load('handshake-split.html', 'https://app.joinhandshake.com/stu/jobs/333?searchId=x');
  assert.equal(j.title, 'Policy Research Intern');
  assert.equal(j.company, 'City of Boston');
  assert.equal(j.location, 'Boston, MA');
  assert.equal(j.salary, '$22/hr');
  assert.equal(j.deadline, '2027-01-20');
  assert.match(j.description, /^Job description\nSupport the Mayor's Office.*\n• Analyze datasets\n• Write policy memos$/s);
});

test('stale JSON-LD from another job is ignored', () => {
  const dom = new JSDOM(readFileSync(new URL('./fixtures/greenhouse.html', import.meta.url), 'utf8').replace('<h1>Data Science Intern</h1>', '<h1>Security Engineer Intern</h1>'),
    { url: 'https://job-boards.greenhouse.io/stripe/jobs/999' });
  const j = parseJob(dom.window.document, new URL('https://job-boards.greenhouse.io/stripe/jobs/999'));
  assert.equal(j.title, 'Security Engineer Intern');
  assert.equal(j.salary, '');      // the $48-$55 belonged to the other job
  assert.equal(j.deadline, '');
});

test('known job boards never take salary from the rest of the page', () => {
  const html = '<html><body><h1>Ops Intern</h1><div>Acme</div><aside><a href="/jobs/1">A</a><a href="/jobs/2">B $99/hr</a><a href="/jobs/3">C</a></aside></body></html>';
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/jobs/view/5/' });
  assert.equal(parseJob(dom.window.document, new URL('https://www.linkedin.com/jobs/view/5/')).salary, '');
});

test('Handshake: company as plain text + "At a glance" (pay, place, dates)', () => {
  const j = load('handshake-glance-a.html', 'https://app.joinhandshake.com/stu/jobs/501');
  assert.equal(j.title, 'Systems Engineering Intern');
  assert.equal(j.company, 'Northrop Grumman');
  assert.equal(j.location, 'Linthicum, MD (Onsite)');
  assert.equal(j.salary, '$20–25/hr');
  assert.equal(j.deadline, '2027-02-01');
  assert.match(j.description, /^At a glance\n\$20–25\/hr\nPaid internship\nOnsite\nLinthicum, MD\nInternship\n.*US citizenship required\n\n.*satellite integration/s);
});

test('Handshake: company from logo link outside the job pane; "At a glance" as a list', () => {
  const j = load('handshake-glance-b.html', 'https://app.joinhandshake.com/stu/jobs/502');
  assert.equal(j.company, 'Spotify');
  assert.equal(j.location, 'New York, NY (Hybrid)');
  assert.equal(j.salary, '$30/hr');
  assert.equal(j.deadline, '2027-01-31');
});

test('Handshake: company from link label; remote job with monthly pay', () => {
  const j = load('handshake-glance-c.html', 'https://app.joinhandshake.com/stu/jobs/503');
  assert.equal(j.company, 'Epic Systems');
  assert.equal(j.location, 'Remote');
  assert.equal(j.salary, '$7,000 / month');
});

test('LinkedIn new layout (generated classes): each field separate, pay + description', () => {
  const j = load('linkedin-new.html', 'https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=intern');
  assert.equal(j.title, 'Software Engineer Intern');
  assert.equal(j.company, 'Acme Robotics');
  assert.equal(j.location, 'Boston, MA (On-site)');
  assert.equal(j.salary, '$40/hr - $50/hr');
  assert.equal(j.url, 'https://www.linkedin.com/jobs/view/4012345678/');
  assert.equal(j.description, 'About the job\nBuild motion planning software.\n• C++ and Python');
});

test('LinkedIn: title box that also holds company/location does not merge into Role', () => {
  const j = load('linkedin-merged.html', 'https://www.linkedin.com/jobs/view/77/');
  assert.equal(j.title, 'Product Design Intern');
  assert.equal(j.company, 'Figma');
  assert.equal(j.location, 'San Francisco, CA (Hybrid)');
  assert.equal(j.salary, '$45/hr');
  assert.match(j.description, /Design collaborative tools/);
});

test('Handshake (real layout from screenshot): hidden share dialog, unlinked list cards, career-center subdomain', () => {
  const j = load('handshake-real.html', 'https://columbiaengineering.joinhandshake.com/job-search/9876543?page=1');
  assert.equal(j.title, 'Technical Support Associate- The Center for Public Research and Leadership (CPRL), Columbia University');
  assert.equal(j.company, 'Columbia Engineering Employer Network');
  assert.equal(j.location, 'Remote');
  assert.equal(j.salary, '$25/hr');
  assert.equal(j.deadline, '2027-01-08');
  assert.match(j.description, /^At a glance\n\$25\/hr\nRemote\nInternship\nPart-time\nUS work authorization required\nOpen to candidates with OPT\/CPT\n/);
  assert.match(j.description, /Job description\n📩 How to Apply\nTo apply, please email/);
  assert.doesNotMatch(j.description, /Share this job|Curious Cardinals/);
});

test('Handshake: description skips share button row and hidden share popover', () => {
  const j = load('handshake-real2.html', 'https://columbiaengineering.joinhandshake.com/job-search/111');
  assert.equal(j.title, 'Technical Support Associate');
  assert.equal(j.company, 'Columbia Engineering Employer Network');
  assert.equal(j.salary, '$25/hr');
  assert.equal(j.location, 'Remote');
  assert.equal(j.deadline, '2027-01-08');
  assert.match(j.description, /How to Apply\nTo apply, please email your resume.*\n• Maintain research tools/s);
  assert.doesNotMatch(j.description, /Share this job|Copy the link|\$90/);
});

test('Handshake: title is the biggest text (not "Alumni in similar roles"); split location', () => {
  const j = load('handshake-real3.html', 'https://columbiaengineering.joinhandshake.com/job-search/222');
  assert.equal(j.title, 'AI Investment Start Up');
  assert.equal(j.company, 'Conviction');
  assert.equal(j.location, 'New York, NY (Remote or hybrid)');
  assert.equal(j.salary, '$30–60/hr');
  assert.equal(j.deadline, '2026-12-18');
  assert.match(j.description, /Job description\nAbout Conviction\nConviction\.live is an early-stage/);
});
