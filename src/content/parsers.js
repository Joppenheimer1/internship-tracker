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
  const BLOCKS = 'p,div,li,br,h1,h2,h3,h4,h5,h6,tr,section,ul,ol,button,dt,dd';
  function blockText(el, dropButtons) {
    if (!el) return '';
    // Same walk in every environment so bullets and paragraphs are kept consistently.
    const c = el.cloneNode(true);
    // Drop parts the user can't see (share/apply pop-ups, menus, aria-hidden).
    // The clone has no styles, so check each original element and remove its twin.
    const orig = el.querySelectorAll('*'), twin = c.querySelectorAll('*');
    if (orig.length === twin.length && orig.length < 6000) {
      const win = el.ownerDocument && el.ownerDocument.defaultView;
      const gone = [];
      for (let i = 0; i < orig.length; i++) {
        const o = orig[i];
        let hide = o.hasAttribute('hidden') || o.getAttribute('aria-hidden') === 'true' ||
          o.getAttribute('role') === 'dialog' || o.getAttribute('aria-modal') === 'true' || (o.tagName === 'DIALOG' && !o.open);
        if (!hide && win && win.getComputedStyle) {
          const cs = win.getComputedStyle(o);
          hide = cs.display === 'none' || cs.visibility === 'hidden';
        }
        if (hide) gone.push(twin[i]);
      }
      gone.forEach((n) => n.remove());
    }
    c.querySelectorAll('script,style,noscript,svg,template').forEach((n) => n.remove());
    if (dropButtons) c.querySelectorAll('button, [role="button"], [role="menu"]').forEach((n) => n.remove());
    c.querySelectorAll('li').forEach((n) => n.insertBefore(c.ownerDocument.createTextNode('• '), n.firstChild));
    c.querySelectorAll(BLOCKS).forEach((n) => {
      n.appendChild(c.ownerDocument.createTextNode('\n'));
      if (n.parentNode) n.parentNode.insertBefore(c.ownerDocument.createTextNode('\n'), n);
    });
    const t = c.textContent;
    return t.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
      .replace(/\n{2,}/g, '\n').trim();
  }
  function descFrom(doc, selectors) {
    for (const sel of selectors) {
      for (const el of doc.querySelectorAll(sel)) {
        if (el.closest('[role="dialog"], [aria-modal="true"], dialog, [aria-hidden="true"]')) continue;
        const t = stripUiLines(blockText(el, true));
        if (t.length > 40) return t;
      }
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
      jobLink: /\/jobs\/view\/\d+/,
      // LinkedIn redesigns often and is moving to generated class names, so the
      // known classes are tried first and stable anchors back them up: the
      // title's first line, links to /company/ pages, the "·"-separated details
      // line under the title, and the "About the job" heading.
      parse(doc, loc) {
        const titleEl = doc.querySelector([
          '.job-details-jobs-unified-top-card__job-title h1',
          '.jobs-unified-top-card__job-title',
          '.top-card-layout__title',
          'h1.t-24',
        ].join(',')) ||
          [...doc.querySelectorAll('h1')].find((h) => !h.closest('nav, header[role="banner"]') && clean(h.textContent).length > 2) ||
          [...doc.querySelectorAll('a[href*="/jobs/view/"]')].find((a) => !a.closest('li, [role="list"], nav') && clean(a.textContent).length > 3) ||
          mainHeading(doc, this.jobLink);
        const title = firstLine(titleEl);
        const card = topCard(titleEl);
        const cardLines = card ? blockText(card).split('\n').flatMap((l) => l.split(/\s*·\s*/)).map(clean).filter(Boolean) : [];

        let company = text(doc, [
          '.job-details-jobs-unified-top-card__company-name a',
          '.job-details-jobs-unified-top-card__company-name',
          '.jobs-unified-top-card__company-name a',
          '.topcard__org-name-link',
        ]);
        if (!company && card) {
          for (const a of card.querySelectorAll('a[href*="/company/"]')) {
            const t = firstLine(a) || clean(a.querySelector('img[alt]')?.getAttribute('alt')).replace(/\s*logo$/i, '');
            if (t && t !== title && !/^\d|followers/i.test(t)) { company = t; break; }
          }
        }
        if (!company) {
          // Tab title: "Role | Company | LinkedIn"
          const parts = clean(doc.title).replace(/^\(\d+\)\s*/, '').split(/\s+\|\s+/);
          if (parts.length >= 3 && /linkedin/i.test(parts[parts.length - 1]) && sameJob(parts[0], title)) company = parts[1];
        }

        let location = text(doc, [
          '.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text',
          '.job-details-jobs-unified-top-card__primary-description-container .tvm__text',
          '.jobs-unified-top-card__bullet',
          '.topcard__flavor--bullet',
        ]).replace(/^·\s*/, '');
        if (!PLACE_RE.test(location) && !WORKPLACE_RE.test(location)) {
          location = cardLines.find((t) => t !== title && t !== company && t.length < 80 && !/\$/.test(t) &&
            (PLACE_RE.test(t) || /^(?:United States|Remote)\b/i.test(t) || /\b(?:Area|Metropolitan|Metro)\b/.test(t))) || location;
        }
        const work = cardLines.find((t) => /^(?:remote|hybrid|on-?site)$/i.test(t));
        if (work && location && !new RegExp(work, 'i').test(location)) location += ` (${work})`;
        else if (work && !location) location = work;

        // Collection/search pages (?currentJobId=123) → canonical view URL
        let url;
        try {
          const u = new URL(loc.href);
          const id = u.searchParams.get('currentJobId');
          if (id) url = `https://www.linkedin.com/jobs/view/${id}/`;
        } catch (_) { /* ignore */ }

        const desc = descFrom(doc, ['#job-details', '.jobs-description__content', '.jobs-box__html-content',
          '.show-more-less-html__markup', '.description__text']) || sectionText(doc, /^about the job$/i);
        const salary = findSalary(text(doc, ['.job-details-fit-level-preferences', '.job-details-preferences-and-skills',
          '.job-details-jobs-unified-top-card__job-insight', '.compensation__salary', '.salary'])) ||
          findSalary(cardLines.join('\n')) || findSalary(desc);
        return { title, company, location, salary, url, _description: desc };
      },
    },
    handshake: {
      test: (h) => /(^|\.)joinhandshake\.com$/.test(h),
      jobLink: /\/(?:jobs|job-search|postings)\/\d+/,
      // Handshake's class names are generated and change often, so this parser
      // relies on page structure and visible wording instead: the job heading,
      // the employer link/logo, and the "At a glance" section.
      parse(doc, loc) {
        const titleEl = largestText(doc) || mainHeading(doc, this.jobLink);
        // The job pane is the smallest block holding the title and its "At a
        // glance" / "Job description" sections. That excludes the results list,
        // whose cards on Handshake aren't links (so link counting can't find it).
        const anchors = [findHeading(doc, /^at a glance$/i), findHeading(doc, /^(job description|description)$/i)].filter(Boolean);
        let root = titleEl && anchors.length ? commonAncestor([titleEl, ...anchors]) : null;
        if (root) {
          // include the employer header just above the title if it sits one level up
          const up = root.parentElement;
          if (up && up !== doc.body && clean(up.textContent).length < clean(root.textContent).length * 1.25) root = up;
        }
        root = root || detailRoot(doc, titleEl, this.jobLink);
        const title = firstLine(titleEl);
        const glance = sectionLines(root, /^at a glance$/i) || sectionLines(doc, /^at a glance$/i);
        const glanceText = (glance || []).join('\n');
        const company = handshakeCompany(doc, root, titleEl, title);

        // Location from "At a glance": a place ("New York, NY") plus the work
        // style phrase ("Remote or hybrid", "Onsite"), e.g. "New York, NY (Remote or hybrid)".
        let location = '';
        const lines = glance || [];
        const place = lines.map(cleanPlace).find((t) => PLACE_RE.test(t) && !/\$/.test(t) && t.length < 60);
        const workplace = lines.find((t) => /^(?:remote|hybrid|on-?site|in[- ]person)\b/i.test(t) && t.length < 40 && !PLACE_RE.test(t));
        if (place) location = place;
        if (workplace) location = location ? `${location} (${workplace.charAt(0).toUpperCase() + workplace.slice(1)})` : workplace;
        if (!location) location = findLocation(root, title);

        const desc = sectionText(root, /^(job description|description|about (the|this) (role|job|position|opportunity)|what you'?ll do)$/i) ||
          descFrom(root, ['[class*="description" i]']) || blockText(root);

        return {
          title,
          company,
          location,
          salary: findSalary(glanceText) || findSalary(rootText(root)),
          deadline: findDeadline(glanceText) || findDeadline(rootText(root)),
          // Keep "At a glance" at the top of the saved description: it often has
          // pay, dates and work authorization details that aren't repeated below.
          _description: glance && !desc.includes(glance[0]) ? `At a glance\n${glance.join('\n')}\n\n${desc}` : desc,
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
          _description: descFrom(doc, ['[data-qa="job-description"]']) ||
            [...doc.querySelectorAll('.section-wrapper, .posting-description .section')].map(blockText).filter(Boolean).join('\n\n'),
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


  // ---------- Detail-pane helpers (for split "list + detail" job boards) ----------
  const rootText = (el) => (el ? el.textContent || '' : '');
  const countJobLinks = (el, re) => {
    let n = 0;
    for (const a of el.querySelectorAll('a[href]')) if (re.test(a.getAttribute('href'))) n++;
    return n;
  };

  /** False for elements the user can't see: hidden pop-ups (share dialogs,
   *  menus), aria-hidden regions, display:none / visibility:hidden. */
  function isVisible(el) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hasAttribute('hidden') || n.getAttribute('aria-hidden') === 'true') return false;
      if (n.tagName === 'DIALOG' && !n.open) return false;
      if (win && win.getComputedStyle) {
        const cs = win.getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      }
    }
    // Real browsers: also catch zero-size / off-layout elements (jsdom has no layout)
    const hasLayout = win && !/jsdom/i.test((win.navigator || {}).userAgent || '') && el.getClientRects;
    if (hasLayout && el.getClientRects().length === 0) return false;
    return true;
  }
  /** Remove leading/trailing toolbar lines ("Share", "Save", "Apply", "More"). */
  function stripUiLines(t) {
    const UI_LINE = /^(share( this job)?|save(d)?|apply( now| externally)?|easy apply|more|show more|see more|report( this job)?|copy link|\.\.\.|…)$/i;
    const lines = t.split('\n');
    while (lines.length && UI_LINE.test(lines[0].trim())) lines.shift();
    while (lines.length && UI_LINE.test(lines[lines.length - 1].trim())) lines.pop();
    return lines.filter((l, i) => !(i > 0 && UI_LINE.test(l.trim()) && /^(job description|description|about)/i.test(lines[i - 1]))).join('\n');
  }
  const UI_TEXT = /^(share|save|apply|report|sign in|log in|sign up|copy link|follow|message|more options|close)\b/i;

  /** Smallest element containing all the given elements. */
  function commonAncestor(els) {
    els = els.filter(Boolean);
    if (!els.length) return null;
    let a = els[0];
    while (a && !els.every((e) => a.contains(e))) a = a.parentElement;
    return a;
  }

  /** Visible heading-like element whose text matches re. */
  function findHeading(root, re) {
    for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], strong, b, p, span, div')) {
      if (h.children.length > 1 || !re.test(clean(h.textContent)) || !isVisible(h)) continue;
      return h;
    }
    return null;
  }

  const SECTION_HEADING = /^(about the (job|role|company|team)|job description|description|at a glance|what you'?ll do|qualifications|requirements|responsibilities|benefits|similar jobs|people also viewed|meet the (hiring )?team|alumni|similar|recommended|more jobs|related|jobs you|people you|your (career|network|connections)|events|employer reviews|reviews|students|career center|what students)\b/i;

  /** The job's own heading: an h1 (or level-1/2 heading) that isn't a link in a results list. */
  function mainHeading(doc, jobLinkRe) {
    const cands = [...doc.querySelectorAll('h1, [role="heading"][aria-level="1"], h2, [role="heading"][aria-level="2"]')];
    const ok = (h) => {
      const t = clean(h.textContent);
      if (t.length < 3 || t.length > 200 || /^handshake$/i.test(t)) return false;
      if (SECTION_HEADING.test(t) || UI_TEXT.test(t)) return false;
      if (h.closest('[role="dialog"], [aria-modal="true"], dialog, [role="menu"], [role="tooltip"]') || !isVisible(h)) return false;
      if (h.closest('a, nav, header[role="banner"], [role="navigation"]')) return false;
      return true;
    };
    return cands.find((h) => /^H1$/.test(h.tagName) && ok(h)) ||
      cands.find((h) => h.getAttribute('aria-level') === '1' && ok(h)) ||
      cands.find(ok) || null;
  }

  /** Climb from the heading to the largest ancestor that still holds only this job
   *  (i.e. doesn't contain the results list with links to other jobs). */
  function detailRoot(doc, titleEl, jobLinkRe) {
    if (!titleEl) return doc.body || doc.documentElement;
    let el = titleEl;
    while (el.parentElement && el.parentElement !== doc.documentElement) {
      if (jobLinkRe && countJobLinks(el.parentElement, jobLinkRe) >= 3) break;
      el = el.parentElement;
    }
    return el;
  }

  const WORKPLACE_RE = /^(?:remote|hybrid|on-?site|in[- ]person)\b/i;
  const PLACE_RE = /\b[A-Z][A-Za-z.'\- ]+,\s*(?:[A-Z]{2}|[A-Z][a-z]+)(?:\s+\d{5})?(?:,\s*(?:USA?|United States))?$/;
  function findLocation(root, title) {
    for (const el of root.querySelectorAll('span, div, p, li, dd')) {
      if (el.children.length > 1) continue;
      const t = clean(el.textContent);
      if (!t || t.length > 80 || t === title || /\$|apply|posted|deadline/i.test(t)) continue;
      if (WORKPLACE_RE.test(t) || PLACE_RE.test(t)) return t.replace(/^(?:onsite|on-site|in[- ]person|hybrid),?\s*based in\s*/i, '').replace(/^based in\s*/i, '');
    }
    return '';
  }

  /** Text of the section that follows a heading like "Job description". */
  function sectionText(root, headingRe) {
    const ownText = (n) => {
      // text without buttons, so a heading row with a "Share" button doesn't count as content
      const c = n.cloneNode(true);
      c.querySelectorAll('button, [role="button"], [aria-hidden="true"], [role="dialog"], svg').forEach((x) => x.remove());
      return clean(c.textContent);
    };
    for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], strong, b, p, span, div')) {
      if (h.children.length > 1 || !headingRe.test(clean(h.textContent))) continue;
      if (h.closest('[role="dialog"], [aria-modal="true"], dialog, [aria-hidden="true"]')) continue;
      const hl = clean(h.textContent).length;
      let box = h.parentElement;
      while (box && box !== root && ownText(box).length < hl + 20) box = box.parentElement;
      const t = stripUiLines(blockText(box || root, true));
      if (t.length > 40) return t;
    }
    return '';
  }



  /** First visible line of an element: a heading's own text without the
   *  company/location/badges some sites nest inside it. */
  function firstLine(el) {
    if (!el) return '';
    return (blockText(el).split('\n').map(clean).find(Boolean) || '').split(/\s+·\s+/)[0];
  }

  /** The small header block around the title (title, company, location, pills). */
  function topCard(titleEl) {
    if (!titleEl) return null;
    let el = titleEl;
    const stop = (p) => p.tagName === 'BODY' || clean(p.textContent).length >= 700 ||
      p.querySelectorAll('a[href*="/jobs/view/"], a[href*="/jobs/"]').length >= 3 ||
      [...p.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].some((h) => SECTION_HEADING.test(clean(h.textContent)));
    while (el.parentElement && !stop(el.parentElement)) el = el.parentElement;
    return el;
  }

  // ---------- Handshake helpers ----------
  const fontPx = (win, el) => { try { return parseFloat(win.getComputedStyle(el).fontSize) || 0; } catch (_) { return 0; } };

  /** The job title is the biggest text on the page, whatever tag it uses.
   *  Returns null when font sizes aren't available (e.g. in tests without CSS). */
  function largestText(doc) {
    const win = doc.defaultView;
    if (!win || !win.getComputedStyle || !doc.body) return null;
    let best = null, bestPx = 0;
    const els = doc.body.querySelectorAll('h1, h2, h3, h4, [role="heading"], div, span, p, a, strong');
    if (els.length > 8000) return null;
    for (const el of els) {
      // only elements with their own text
      let own = '';
      for (const n of el.childNodes) if (n.nodeType === 3) own += n.textContent;
      own = clean(own);
      if (own.length < 3 || own.length > 200) continue;
      if (UI_TEXT.test(own) || SECTION_HEADING.test(own) || /^(posted|apply by|\$)/i.test(own)) continue;
      if (el.closest('nav, header[role="banner"], [role="navigation"], [role="dialog"], [aria-modal="true"], dialog, [role="button"], button, [role="listitem"], li, #internship-tracker-root')) continue;
      const px = fontPx(win, el);
      if (px > bestPx + 0.5 && isVisible(el)) { best = el; bestPx = px; }
    }
    if (!best || bestPx < 20) return null; // nothing clearly bigger than body text
    // grow to the whole title block if it is split into several same-size spans
    while (best.parentElement && best.parentElement !== doc.body && fontPx(win, best.parentElement) === bestPx &&
      clean(best.parentElement.textContent).length <= 250 && best.parentElement.children.length <= 3) best = best.parentElement;
    return best;
  }

  /** Short text pieces (each text node) under an element, so inline pieces like
   *  "Remote or hybrid" · "New York, NY" stay separate. */
  function textPieces(el) {
    const out = [];
    const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (p && (p.closest('script,style,noscript,svg,[aria-hidden="true"],[role="dialog"]') || !isVisible(p))) continue;
      const t = clean(n.textContent).replace(/^[•·|\-–]\s*/, '').replace(/\s*[•·|]$/, '');
      if (t) out.push(t);
    }
    return out;
  }

  /** Lines (leaf text) of the section under a heading whose text matches re. */
  function sectionLines(root, re) {
    if (!root) return null;
    for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], strong, b, span, div, p')) {
      if (h.children.length > 1 || !re.test(clean(h.textContent))) continue;
      const hl = clean(h.textContent).length;
      let box = h.parentElement;
      while (box && box.parentElement && clean(box.textContent).length <= hl + 10) box = box.parentElement;
      if (!box) continue;
      const lines = textPieces(box).flatMap((t) => t.split(/\s+[·•|]\s+/)).map(clean)
        .filter((t) => t && !re.test(t) && t.length < 160);
      const out = [];
      for (const t of lines) if (!out.includes(t)) out.push(t);
      if (out.length) return out.slice(0, 25);
    }
    return null;
  }

  const cleanPlace = (t) => clean(t).replace(/^[^A-Za-z0-9]+/, '')
    .replace(/^(?:onsite|on-site|in[- ]person|hybrid|remote)\s*[,·•\-–]?\s*(?:based in|in)?\s*/i, '')
    .replace(/^(?:based in|located in|location:?)\s*/i, '');

  const NOT_COMPANY = /^(handshake|apply|save|share|follow|message|view|see|more|jobs?|home|logo|employer|company|about)$/i;
  function handshakeCompany(doc, root, titleEl, title) {
    const okName = (t) => t && t.length > 1 && t.length < 100 && t !== title && !NOT_COMPANY.test(t) &&
      !/^\d|followers?|employees|posted|apply|\$/i.test(t);
    const fromLink = (a) => {
      const t = clean(a.textContent);
      if (okName(t)) return t;
      const img = a.querySelector('img[alt]');
      const alt = img && clean(img.getAttribute('alt')).replace(/\s*(?:logo|profile (?:image|picture)|avatar)$/i, '');
      if (okName(alt)) return alt;
      const lab = clean(a.getAttribute('aria-label') || a.getAttribute('title')).replace(/^(?:view|go to)\s+/i, '').replace(/\s*(?:profile|page)$/i, '');
      return okName(lab) ? lab : '';
    };
    const EMP = 'a[href*="/e/"], a[href*="/employers/"], a[href*="/emp/"], a[href*="employer"]';
    // 1. Employer link in the job pane, then anywhere outside the results list
    for (const scope of [root, doc]) {
      for (const a of scope.querySelectorAll(EMP)) {
        if (scope === doc && a.closest('a[href*="/jobs/"], [role="list"], [role="listitem"]')) continue;
        const t = fromLink(a);
        if (t) return t;
      }
    }
    // 2. A logo image near the title
    for (const img of root.querySelectorAll('img[alt]')) {
      const alt = clean(img.getAttribute('alt')).replace(/\s*(?:logo|profile (?:image|picture)|avatar)$/i, '');
      if (okName(alt) && !/^(user|your)\b/i.test(alt)) return alt;
    }
    // 3. Short line right before/after the title in its header block
    if (titleEl) {
      let box = titleEl.parentElement;
      for (let i = 0; i < 3 && box && box !== root.parentElement; i++, box = box.parentElement) {
        const ls = blockText(box).split('\n').map(clean).filter(Boolean);
        const at = ls.indexOf(title);
        // Employer name usually sits at the top of the header (above industry/
        // location lines), so try lines above the title from the top down.
        for (const t of [...ls.slice(Math.max(0, at - 3), Math.max(0, at)), ls[at + 1]]) {
          if (okName(t) && !WORKPLACE_RE.test(t) && !PLACE_RE.test(t) && !/ago$|^posted/i.test(t) && t.split(' ').length <= 8) return t;
        }
      }
    }
    // 4. Browser tab title: "Role at Company | Handshake" / "Company - Role"
    const dt = clean(doc.title).replace(/\s*[|\-–—]\s*Handshake\s*$/i, '');
    const m = dt.match(/^(.+?)\s+at\s+(.+)$/i);
    if (m && sameJob(m[1], title)) return m[2];
    return '';
  }

  const norm = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sameJob = (a, b) => { a = norm(a); b = norm(b); return !a || !b || a.includes(b) || b.includes(a); };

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
    let ld = fromJsonLd(doc);
    const gen = generic(doc);
    // On single-page apps, JSON-LD / meta tags can still describe the first job
    // that was loaded. Only trust them if they match the heading on screen.
    const shown = clean(site.title) || clean(gen.title);
    if (ld.title && !sameJob(ld.title, shown)) ld = {};
    const pick = (f) => clean(site[f]) || clean(ld[f]) || clean(gen[f]) || '';

    // Known job boards show lists of other jobs (with their own salaries/dates),
    // so never scan the whole page there; only the job's own description.
    const bodyText = key === 'generic' ? ((doc.body && doc.body.textContent) || '') : '';
    const description = (site._description || ld._description || (key === 'generic' ? gen._description : '') || '').slice(0, MAX_DESC);
    const salary = pick('salary') || findSalary(description || (key === 'generic' ? bodyText : ''));
    const deadline = site.deadline || ld.deadline || findDeadline(description) || findDeadline(bodyText);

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

  /** Whether to show the floating button on this URL (the script also runs on
   *  non-job pages of these sites so it survives in-app navigation). */
  function isJobPage(loc) {
    const key = siteKey(loc.hostname);
    const path = loc.pathname;
    if (key === 'linkedin') return /^\/jobs\//.test(path) && (/\/jobs\/view\/\d+/.test(path) || /[?&]currentJobId=\d+/.test(loc.search));
    if (key === 'handshake') return /\/(?:jobs|job-search|postings)\/\d+/.test(path) || /[?&](?:jobId|job_id)=\d+/.test(loc.search);
    if (key === 'indeed') return /\/viewjob|\/rc\/clk|\/jobs/.test(path) || /[?&](?:jk|vjk)=/.test(loc.search);
    return key !== 'generic';
  }

  /** Compact outline of the job area of the page, for bug reports: element
   *  names, layout attributes and visible text. Skips navigation, messaging and
   *  form fields so nothing about the user's account is included. */
  function debugSnapshot(doc, loc) {
    const key = siteKey(loc.hostname);
    const jl = (sites[key] && sites[key].jobLink) || /\/jobs?\/(?:view\/)?\d+/;
    const h = doc.querySelector('h1') || mainHeading(doc, jl);
    let root = h ? detailRoot(doc, h, jl) : (doc.querySelector('main') || doc.body);
    if (root.parentElement && root.parentElement !== doc.body && root.parentElement !== doc.documentElement) root = root.parentElement;
    const SKIP = 'script,style,noscript,svg,template,iframe,nav,header[role="banner"],[role="navigation"],input,textarea,select,[class*="msg-overlay" i],[class*="messag" i],[aria-label*="messag" i],#internship-tracker-root';
    const ATTRS = /^(id|role|aria-label|aria-level|alt|data-[\w-]+|class|href)$/;
    const out = [];
    const walk = (el, depth) => {
      if (out.length > 1500 || depth > 40 || el.matches(SKIP)) return;
      const attrs = [];
      for (const a of el.attributes) {
        if (!ATTRS.test(a.name)) continue;
        let v = a.value;
        if (a.name === 'href') { try { const u = new URL(v, loc.href); v = u.pathname; } catch (_) { continue; } }
        if (a.name === 'class') v = v.split(/\s+/).slice(0, 4).join(' ');
        if (v.length > 60) v = v.slice(0, 60) + '…';
        attrs.push(`${a.name}="${v}"`);
      }
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => clean(n.textContent)).join(' ').trim();
      out.push(`${'  '.repeat(depth)}<${el.tagName.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>${own ? ' ' + JSON.stringify(own.slice(0, 120)) : ''}`);
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(root, 0);
    const parsed = parseJob(doc, loc);
    parsed.description = parsed.description ? parsed.description.slice(0, 300) + (parsed.description.length > 300 ? '…' : '') : '';
    let url = loc.origin + loc.pathname;
    const id = new URLSearchParams(loc.search).get('currentJobId');
    if (id) url += '?currentJobId=' + id;
    return [
      'Internship Tracker page info',
      'Page: ' + url,
      'Tab title: ' + clean(doc.title),
      'What the extension found:',
      JSON.stringify(parsed, null, 2),
      '',
      'Job area outline:',
      out.join('\n'),
    ].join('\n').slice(0, 80000);
  }

  root.ITParsers = { parseJob, isJobPage, debugSnapshot, parseDate, findDeadline, findSalary, siteKey };
})(typeof globalThis !== 'undefined' ? globalThis : this);
