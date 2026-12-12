// Job search over companies' own public job boards. Official, documented, no-login JSON feeds:
//   Greenhouse  https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true
//   Lever       https://api.lever.co/v0/postings/{slug}?mode=json
//   Ashby       https://api.ashbyhq.com/posting-api/job-board/{slug}
// Only runs when the user clicks Search. No polling, no background fetching, no login, no scraping of
// LinkedIn, Handshake or any search-results page.

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

export const ATS = {
  greenhouse: { label: 'Greenhouse', url: (s) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s)}/jobs?content=true` },
  lever: { label: 'Lever', url: (s) => `https://api.lever.co/v0/postings/${encodeURIComponent(s)}?mode=json` },
  ashby: { label: 'Ashby', url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s)}` },
};

// Turn a careers-page link a person pastes into {ats, slug}, or null if it isn't one of the supported boards.
export function parseBoardUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  const first = u.pathname.split('/').filter(Boolean)[0] || '';
  let ats = '', slug = '';
  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io') {
    ats = 'greenhouse';
    slug = first === 'embed' ? (u.searchParams.get('for') || '') : first;
  } else if (host === 'jobs.lever.co') { ats = 'lever'; slug = first; }
  else if (host === 'jobs.ashbyhq.com') { ats = 'ashby'; slug = first; }
  if (!ats || !SLUG.test(slug)) return null;
  return { ats, slug };
}

export const prettyName = (slug) => slug.replace(/[-_.]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// HTML -> plain text without ever executing or rendering it.
export function htmlToText(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('script,style').forEach(n => n.remove());
  doc.querySelectorAll('br,p,li,div,h1,h2,h3,h4,tr').forEach(n => n.append('\n'));
  return (doc.body.textContent || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Greenhouse returns its HTML entity-escaped: decode once, then strip tags.
const decode = (h) => new DOMParser().parseFromString(h, 'text/html').documentElement.textContent;
const ghText = (c) => htmlToText(String(c || '').includes('&lt;') ? decode(String(c)) : c);

const text = (v, n = 300) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, n);
const isoDay = (v) => { const d = new Date(v); return isFinite(d) ? d.toISOString().slice(0, 10) : ''; };
const httpsLink = (v) => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

// Each parser returns [{title, link, location, date, description}] and drops anything without a title or a safe link.
export const PARSERS = {
  greenhouse: (data) => (Array.isArray(data?.jobs) ? data.jobs : []).map(j => ({
    title: text(j.title), link: httpsLink(j.absolute_url), location: text(j.location?.name),
    date: isoDay(j.first_published || j.updated_at), description: ghText(j.content),
  })),
  lever: (data) => (Array.isArray(data) ? data : []).map(j => ({
    title: text(j.text), link: httpsLink(j.hostedUrl), location: text(j.categories?.location) + (j.workplaceType === 'remote' ? ' (Remote)' : ''),
    date: isoDay(j.createdAt),
    description: text(j.descriptionPlain, 20000) + '\n' + (j.lists || []).map(l => text(l.text) + '\n' + htmlToText(l.content)).join('\n') + '\n' + text(j.additionalPlain, 5000),
  })),
  ashby: (data) => (Array.isArray(data?.jobs) ? data.jobs : []).filter(j => j.isListed !== false).map(j => ({
    title: text(j.title), link: httpsLink(j.jobUrl || j.applyUrl), location: text(j.location) + (j.isRemote ? ' (Remote)' : ''),
    date: isoDay(j.publishedAt), description: text(j.descriptionPlain, 20000) || htmlToText(j.descriptionHtml),
  })),
};

export async function fetchBoard(company, { signal } = {}) {
  const ats = ATS[company.ats];
  if (!ats || !SLUG.test(company.slug)) throw new Error('Unsupported board');
  const res = await fetch(ats.url(company.slug), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (res.status === 404) throw new Error(`No ${ats.label} board called "${company.slug}"`);
  if (!res.ok) throw new Error(`${ats.label} answered ${res.status}`);
  const data = await res.json();
  return PARSERS[company.ats](data).filter(j => j.title && j.link).map(j => ({
    ...j, company: company.name || prettyName(company.slug), site: new URL(j.link).hostname, board: `${company.ats}:${company.slug}`,
  }));
}

// Filters. `include` and `exclude` match the job title; `location` matches the location text.
// All are comma-separated lists, case-insensitive. Empty = no filter.
const terms = (s) => String(s || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
export function filterJobs(jobs, { include = '', exclude = '', location = '' } = {}) {
  const inc = terms(include), exc = terms(exclude), loc = terms(location);
  return jobs.filter(j => {
    const t = j.title.toLowerCase(), l = (j.location || '').toLowerCase();
    return (!inc.length || inc.some(w => t.includes(w))) && !exc.some(w => t.includes(w)) && (!loc.length || loc.some(w => l.includes(w)));
  }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}
