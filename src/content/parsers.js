/* Internship Tracker — job page parsers.
 * Each site parser returns a partial job object; the generic parser fills gaps.
 * Exposed as globalThis.ITParsers so it works in content scripts, injected
 * scripts and Node tests (jsdom). */
(function (root) {
  'use strict';

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function text(doc, selectors) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const t = el && clean(el.textContent);
      if (t) return t;
    }
    return '';
  }

  // Multi-line text that keeps paragraph / bullet structure.
  const BLOCKS = 'p,div,li,br,h1,h2,h3,h4,h5,h6,tr,section,ul,ol';
  function blockText(el) {
    if (!el) return '';
    // Same walk in every environment so bullets and paragraphs are kept consistently.
    const c = el.cloneNode(true);
    c.querySelectorAll('script,style,noscript,button,svg').forEach((n) => n.remove());
    c.querySelectorAll('li').forEach((n) => n.insertBefore(c.ownerDocument.createTextNode('• '), n.firstChild));
    c.querySelectorAll(BLOCKS).forEach((n) => n.appendChild(c.ownerDocument.createTextNode('\n')));
    const t = c.textContent;
    return t.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim();
  }
  function descFrom(doc, selectors) {
    for (const sel of selectors) {
      const t = blockText(doc.querySelector(sel));
      if (t.length > 40) return t;
    }
    return '';
  }
  function htmlToText(doc, html) {
    if (!html) return '';
    const d = doc.createElement('div');
    d.innerHTML = String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
    return blockText(d);
  }
  const MAX_DESC = 20000;

  function meta(doc, names) {
    for (const n of names) {
      const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
      const c = el && clean(el.getAttribute('content'));
      if (c) return c;
    }
    return '';
  }

  // ---------- Date helpers ----------
  function toISODate(d) {
    if (!(d instanceof Date) || isNaN(d)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function parseDate(str) {
    if (!str) return '';
    str = clean(str).replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
    let m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      return toISODate(new Date(y, +m[1] - 1, +m[2]));
    }
    const d = new Date(str);
    if (!isNaN(d)) {
      // "March 1" with no year → assume the next upcoming occurrence
      if (!/\d{4}/.test(str)) {
        const now = new Date();
        d.setFullYear(now.getFullYear());
        if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d.setFullYear(now.getFullYear() + 1);
      }
      return toISODate(d);
    }
    return '';
  }

  const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const DATE_RE = `(${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|\\d{4}-\\d{2}-\\d{2})`;
  const DEADLINE_RE = new RegExp(
    `(?:deadline|apply by|applications? (?:close|due|deadline)|closing date|closes(?: on)?|due(?: date)?|submit (?:by|before)|accepting applications until|apply before)[^\\n.]{0,25}?${DATE_RE}`,
    'i'
  );

  function findDeadline(bodyText) {
    const m = (bodyText || '').match(DEADLINE_RE);
    return m ? parseDate(m[1]) : '';
  }

  // ---------- Salary ----------
  const SAL_NUM = '\\$\\s?\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?\\s?[kK]?';
  const SAL_UNIT = '(?:\\s?(?:\\/|per\\s)\\s?(?:hour|hr|year|yr|annum|month|mo|week|wk))?';
  const SALARY_RE = new RegExp(`${SAL_NUM}${SAL_UNIT}(?:\\s?(?:-|–|—|to)\\s?\\$?\\s?\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?\\s?[kK]?${SAL_UNIT})?`, 'i');

  function findSalary(str) {
    const m = (str || '').match(SALARY_RE);
    if (!m) return '';
    const s = clean(m[0]);
    // ignore tiny dollar amounts with no unit (e.g. "$5 off") and huge funding numbers
    return /\d{2,}|[kK]|hr|hour|year|yr/.test(s) ? s : '';
  }

  // ---------- JSON-LD JobPosting (used by Greenhouse, Lever, Workday, Indeed, many ATSs) ----------
  function findJobPostingLD(doc) {
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    const visit = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) { for (const n of node) { const r = visit(n); if (r) return r; } return null; }
      const t = node['@type'];
      if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) return node;
      if (node['@graph']) return visit(node['@graph']);
      return null;
    };
    for (const s of scripts) {
      try { const r = visit(JSON.parse(s.textContent)); if (r) return r; } catch (_) { /* ignore bad JSON */ }
    }
    return null;
  }

  function ldLocation(jl) {
    if (!jl) return '';
    const list = Array.isArray(jl) ? jl : [jl];
    return list.map((l) => {
      const a = (l && l.address) || l || {};
      if (typeof a === 'string') return a;
      return [a.addressLocality, a.addressRegion, a.addressCountry && (a.addressCountry.name || a.addressCountry)]
        .filter((x) => x && typeof x === 'string').join(', ');
    }).filter(Boolean).join(' / ');
  }

  function ldSalary(bs) {
    if (!bs) return '';
    const v = bs.value || {};
    const cur = bs.currency === 'USD' || !bs.currency ? '$' : bs.currency + ' ';
    const fmt = (n) => cur + Number(n).toLocaleString('en-US');
    const unit = v.unitText ? '/' + String(v.unitText).toLowerCase().replace('hour', 'hr').replace('year', 'yr') : '';
    if (v.minValue && v.maxValue) return `${fmt(v.minValue)} - ${fmt(v.maxValue)}${unit}`;
    if (v.value) return fmt(v.value) + unit;
    if (typeof v === 'number') return fmt(v);
    return '';
  }

  function stripHtml(s) { return clean(String(s || '').replace(/<[^>]+>/g, ' ')); }

  function fromJsonLd(doc) {
    const jp = findJobPostingLD(doc);
    if (!jp) return {};
    const org = jp.hiringOrganization;
    let location = ldLocation(jp.jobLocation);
    if (!location && /TELECOMMUTE/i.test(jp.jobLocationType || '')) location = 'Remote';
    return {
      title: clean(jp.title),
      company: clean(typeof org === 'string' ? org : org && org.name),
      location,
      salary: ldSalary(jp.baseSalary),
      deadline: parseDate(jp.validThrough),
      _description: htmlToText(doc, jp.description),
    };
  }

  // ---------- Site-specific parsers ----------
  const sites = {
    linkedin: {
      test: (h) => /(^|\.)linkedin\.com$/.test(h),
      parse(doc) {
        const title = text(doc, [
          '.job-details-jobs-unified-top-card__job-title h1',
          '.job-details-jobs-unified-top-card__job-title',
          '.jobs-unified-top-card__job-title',
          '.top-card-layout__title',
          'h1.t-24',
          'h1',
        ]);
        const company = text(doc, [
          '.job-details-jobs-unified-top-card__company-name a',
          '.job-details-jobs-unified-top-card__company-name',
          '.jobs-unified-top-card__company-name a',
          '.topcard__org-name-link',
          '.top-card-layout__second-subline a',
        ]);
        let location = text(doc, [
          '.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text',
          '.job-details-jobs-unified-top-card__primary-description-container .tvm__text',
          '.jobs-unified-top-card__bullet',
          '.topcard__flavor--bullet',
        ]);
        location = location.replace(/^·\s*/, '');
        const salary = findSalary(text(doc, [
          '.job-details-preferences-and-skills',
          '.job-details-jobs-unified-top-card__job-insight',
          '.compensation__salary',
          '.salary',
        ]));
        // Collection pages (/jobs/collections/?currentJobId=123) → canonical view URL
        let url;
        try {
          const u = new URL(doc.location ? doc.location.href : '');
          const id = u.searchParams.get('currentJobId');
          if (id) url = `https://www.linkedin.com/jobs/view/${id}/`;
        } catch (_) { /* ignore */ }
        const desc = descFrom(doc, ['#job-details', '.jobs-description__content', '.jobs-box__html-content', '.show-more-less-html__markup', '.description__text']);
        return { title, company, location, salary, url, _description: desc };
      },
    },
    handshake: {
      test: (h) => /joinhandshake\.com$/.test(h),
      parse(doc) {
        return {
          title: text(doc, ['[data-hook="job-title"]', 'h1']),
          company: text(doc, ['[data-hook="employer-name"]', 'a[href*="/employers/"] h2', 'a[href*="/employers/"]', 'a[href*="/e/"]']),
          location: text(doc, ['[data-hook="job-location"]', '[class*="location"]']),
          deadline: findDeadline(text(doc, ['[data-hook="apply-by"]', '[class*="deadline"]'])),
          _description: descFrom(doc, ['[data-hook="job-description"]', '[class*="description"]']),
        };
      },
    },
    indeed: {
      test: (h) => /indeed\.com$/.test(h),
      parse(doc) {
        return {
          title: text(doc, ['[data-testid="jobsearch-JobInfoHeader-title"]', 'h1.jobsearch-JobInfoHeader-title', 'h2.jobsearch-JobInfoHeader-title', 'h1'])
            .replace(/\s*-\s*job post$/i, ''),
          company: text(doc, ['[data-testid="inlineHeader-companyName"]', '[data-company-name="true"]', '.jobsearch-CompanyInfoContainer a']),
          location: text(doc, ['[data-testid="inlineHeader-companyLocation"]', '[data-testid="job-location"]', '#jobLocationText']),
          salary: findSalary(text(doc, ['#salaryInfoAndJobType', '[data-testid="jobsearch-OtherJobDetailsContainer"]'])),
          _description: descFrom(doc, ['#jobDescriptionText', '.jobsearch-jobDescriptionText']),
        };
      },
    },
    workday: {
      test: (h) => /myworkdayjobs\.com$/.test(h),
      parse(doc, loc) {
        // Company is usually the subdomain: acme.wd5.myworkdayjobs.com
        const sub = (loc.hostname.split('.')[0] || '');
        return {
          title: text(doc, ['[data-automation-id="jobPostingHeader"]', 'h2', 'h1']),
          location: text(doc, ['[data-automation-id="locations"] dd', '[data-automation-id="locations"]']).replace(/^locations\s*/i, ''),
          company: sub ? sub.charAt(0).toUpperCase() + sub.slice(1) : '',
          _description: descFrom(doc, ['[data-automation-id="jobPostingDescription"]']),
        };
      },
    },
    greenhouse: {
      test: (h) => /greenhouse\.io$/.test(h),
      parse(doc, loc) {
        const slug = loc.pathname.split('/').filter(Boolean)[0] || '';
        return {
          title: text(doc, ['.job__title h1', 'h1.app-title', '.app-title', 'h1']),
          company: text(doc, ['.company-name', '.job__header .company']).replace(/^at\s+/i, '') ||
            (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : ''),
          location: text(doc, ['.job__location', '.location']),
          _description: descFrom(doc, ['.job__description', '#content', '.job-post-content']),
        };
      },
    },
    lever: {
      test: (h) => h === 'jobs.lever.co',
      parse(doc, loc) {
        const slug = loc.pathname.split('/').filter(Boolean)[0] || '';
        const logo = doc.querySelector('.main-header-logo img');
        return {
          title: text(doc, ['.posting-headline h2', 'h2']),
          location: text(doc, ['.posting-categories .location', '.sort-by-location']),
          _description: descFrom(doc, ['[data-qa="job-description"]', '.posting-page .section-wrapper', '.content .section-wrapper']),
          company: clean(logo && logo.getAttribute('alt')).replace(/\s*logo$/i, '') ||
            (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : ''),
        };
      },
    },
  };

  // ---------- Generic fallback ----------
  function generic(doc) {
    const ogTitle = meta(doc, ['og:title', 'twitter:title']);
    const siteName = meta(doc, ['og:site_name']);
    let title = text(doc, ['h1']) || ogTitle || clean(doc.title);
    let company = siteName;
    // "Software Engineer Intern at Acme" / "Acme hiring Software Engineer"
    const at = (ogTitle || clean(doc.title)).match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[|\-–—].*)?$/i);
    if (at) { if (!title || title === ogTitle) title = at[1]; company = company || at[2]; }
    const hiring = (ogTitle || '').match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+(.+?))?(?:\s*\|.*)?$/i);
    if (hiring) { company = hiring[1]; title = hiring[2]; }
    let best = descFrom(doc, ['[class*="job-description" i]', '[id*="job-description" i]', '[class*="jobDescription"]', '[itemprop="description"]']);
    if (!best) {
      for (const el of doc.querySelectorAll('article, main, [role="main"]')) {
        const t = blockText(el);
        if (t.length > best.length) best = t;
      }
    }
    if (!best && doc.body) best = blockText(doc.body);
    return { title, company, location: '', _description: best };
  }

  function siteKey(hostname) {
    for (const [k, p] of Object.entries(sites)) if (p.test(hostname)) return k;
    return 'generic';
  }

  /** Parse a job posting. Fields priority: site parser > JSON-LD > generic. */
  function parseJob(doc, loc) {
    loc = loc || doc.location;
    const key = siteKey(loc.hostname);
    let site = {};
    try { site = key !== 'generic' ? sites[key].parse(doc, loc) : {}; } catch (e) { site = {}; }
    const ld = fromJsonLd(doc);
    const gen = generic(doc);
    const pick = (f) => clean(site[f]) || clean(ld[f]) || clean(gen[f]) || '';

    const bodyText = (doc.body && (doc.body.innerText || doc.body.textContent)) || '';
    const description = (site._description || ld._description || gen._description || '').slice(0, MAX_DESC);
    const descText = description || bodyText;
    const salary = pick('salary') || findSalary(descText);
    const deadline = site.deadline || ld.deadline || findDeadline(bodyText);

    let url = site.url || loc.href;
    try { const u = new URL(url); ['trk', 'refId', 'trackingId', 'utm_source', 'utm_medium', 'utm_campaign'].forEach((p) => u.searchParams.delete(p)); url = u.toString(); } catch (_) { /* keep */ }

    return {
      title: pick('title').slice(0, 200),
      company: pick('company').slice(0, 120),
      location: pick('location').slice(0, 120),
      salary: salary.slice(0, 80),
      deadline,
      url,
      description,
      source: key,
    };
  }

  root.ITParsers = { parseJob, parseDate, findDeadline, findSalary, siteKey };
})(typeof globalThis !== 'undefined' ? globalThis : this);
