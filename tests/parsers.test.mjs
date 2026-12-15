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
