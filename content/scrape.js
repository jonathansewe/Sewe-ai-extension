// Job-page scraping. Runs as a classic content script (no imports), exposes window.SEWE_SCRAPE.
// Order of trust: schema.org JobPosting JSON-LD > site-specific selectors > generic page heuristics.
(() => {
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const first = (sels, root = document) => {
    for (const s of sels) { const v = txt(root.querySelector(s)); if (v) return v; }
    return '';
  };
  const meta = (name) => document.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content?.trim() || '';

  function siteName(host) {
    if (host.includes('linkedin.')) return 'LinkedIn';
    if (host.includes('joinhandshake.')) return 'Handshake';
    if (host.includes('greenhouse.io')) return 'Greenhouse';
    if (host.includes('lever.co')) return 'Lever';
    if (host.includes('myworkday')) return 'Workday';
    if (host.includes('ashbyhq.com')) return 'Ashby';
    if (host.includes('smartrecruiters.com')) return 'SmartRecruiters';
    if (host.includes('workable.com')) return 'Workable';
    if (host.includes('jobvite.com')) return 'Jobvite';
    if (host.includes('icims.com')) return 'iCIMS';
    return host.replace(/^www\./, '');
  }

  function stripHtml(html) {
    const d = document.createElement('div');
    d.innerHTML = String(html || '');
    return d.textContent.replace(/\s+\n/g, '\n').trim();
  }

  function fromJsonLd() {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(s.textContent); } catch { continue; }
      const items = [].concat(data, data?.['@graph'] || []).flat();
      const jp = items.find(x => x && [].concat(x['@type']).includes('JobPosting'));
      if (!jp) continue;
      const org = jp.hiringOrganization;
      const loc = [].concat(jp.jobLocation || [])[0]?.address;
      const locStr = loc ? [loc.addressLocality, loc.addressRegion].filter(Boolean).join(', ') : '';
      const remote = jp.jobLocationType === 'TELECOMMUTE' ? 'Remote' : '';
      let pay = '';
      const bs = jp.baseSalary?.value;
      if (bs) {
        const unit = (bs.unitText || jp.baseSalary.unitText || '').toUpperCase();
        const per = unit === 'HOUR' ? '/hr' : unit === 'MONTH' ? '/mo' : '/yr';
        const nums = [bs.minValue, bs.maxValue, bs.value].filter(n => n != null);
        if (nums.length) pay = '$' + [...new Set(nums)].slice(0, 2).map(n => Number(n).toLocaleString('en-US')).join('–') + per;
      }
      return {
        title: (jp.title || '').trim(),
        company: (typeof org === 'string' ? org : org?.name || '').trim(),
        location: locStr || remote,
        pay,
        description: stripHtml(jp.description),
      };
    }
    return {};
  }

  function linkedIn() {
    const jobId = new URLSearchParams(location.search).get('currentJobId') || (location.pathname.match(/\/jobs\/view\/(\d+)/) || [])[1];
    const top = document.querySelector('.job-details-jobs-unified-top-card__container--two-pane, .jobs-unified-top-card, .job-view-layout, main') || document;
    return {
      link: jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : '',
      title: first(['.job-details-jobs-unified-top-card__job-title h1', '.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', 'h1.t-24', 'h1'], top),
      company: first(['.job-details-jobs-unified-top-card__company-name a', '.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.topcard__org-name-link'], top),
      location: first(['.job-details-jobs-unified-top-card__primary-description-container .tvm__text', '.job-details-jobs-unified-top-card__bullet', '.jobs-unified-top-card__bullet', '.topcard__flavor--bullet'], top),
      description: first(['#job-details', '.jobs-description__content', '.jobs-description-content__text', '.description__text']),
    };
  }

  function handshake() {
    return {
      title: first(['[data-hook="job-title"]', 'h1']),
      company: first(['[data-hook="employer-name"]', 'a[href*="/employers/"] h2', 'a[href*="/employers/"]', 'a[href*="/e/"]']),
      location: first(['[data-hook="job-location"]', '[data-hook="location"]']),
      description: first(['[data-hook="job-description"]', '[class*="description"]']),
    };
  }

  // job-boards.greenhouse.io (the current layout) has no JSON-LD. The page title is
  // "Job Application for <title> at <company>", and the location sits under the heading.
  function greenhouse() {
    const m = document.title.match(/^Job Application for (.+) at (.+)$/);
    const logo = document.querySelector('.logo img')?.alt || '';
    return {
      title: txt(document.querySelector('.job__title h1')) || (m ? m[1].trim() : ''),
      company: (m ? m[2].trim() : '') || logo.replace(/\s*logo\s*$/i, '').trim(),
      location: txt(document.querySelector('.job__location')),
    };
  }

  function generic() {
    const og = meta('og:title') || document.title;
    const parts = og.split(/\s+[|\-–@]\s+|\s+at\s+/i).map(s => s.trim()).filter(Boolean);
    return {
      title: txt(document.querySelector('h1')) || parts[0] || '',
      company: meta('og:site_name') || parts[1] || '',
      description: txt(document.querySelector('main')) || txt(document.body),
    };
  }

  function findPay(text) {
    const m = String(text).match(/\$\s?\d[\d,.]*\s?[kK]?(?:\s?(?:-|–|to)\s?\$?\s?\d[\d,.]*\s?[kK]?)?(?:\s?(?:\/|per\s)(?:hr|hour|yr|year|annum|mo|month))?/);
    return m ? m[0].replace(/\s+/g, ' ').trim() : '';
  }

  function scrapeJob() {
    const host = location.hostname;
    const site = siteName(host);
    const specific = site === 'LinkedIn' ? linkedIn() : site === 'Handshake' ? handshake() : site === 'Greenhouse' ? greenhouse() : {};
    const ld = fromJsonLd();
    const gen = generic();
    const pick = (k) => specific[k] || ld[k] || gen[k] || '';
    const description = pick('description').slice(0, 30000);
    const job = {
      title: pick('title'),
      company: pick('company'),
      location: pick('location'),
      pay: specific.pay || ld.pay || findPay(description),
      link: specific.link || location.href.split('#')[0],
      site,
      date: new Date().toISOString().slice(0, 10),
      stage: 'Saved',
    };
    return { job, description };
  }

  window.SEWE_SCRAPE = { scrapeJob, siteName };
})();
