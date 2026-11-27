// Autofill for application forms (Greenhouse, Lever, Workday). Exposes window.SEWE_AUTOFILL.
// Rule: fill only, never submit. Fields that already have a value are left alone.
(() => {
  // Ordered: specific rules before generic ones ("first name" before "name").
  // Each rule: [regex on the field's description, profile key, optional exclude regex]
  const RULES = [
    [/first.?name|given.?name|prénom|legalnamesection_firstname/, 'firstName'],
    [/last.?name|family.?name|surname|legalnamesection_lastname/, 'lastName'],
    [/preferred.?name/, 'firstName'],
    [/full.?name|^name$|\bname\b/, 'fullName', /company|employer|school|university|reference|emergency|manager|recruiter|referr/],
    [/e-?mail/, 'email'],
    [/phone|mobile|tel\b|telephone/, 'phone', /extension|type|device/],
    [/linkedin/, 'linkedin'],
    [/github/, 'github'],
    [/website|portfolio|personal.?site|url|blog/, 'website', /linkedin|github/],
    [/address.?line.?1|street|addressline1|^address$/, 'address'],
    [/\bcity\b|town/, 'city'],
    [/\bstate\b|province|region/, 'state', /statement/],
    [/zip|postal/, 'zip'],
    [/country/, 'country', /phone|code/],
    [/school|university|college|institution/, 'school'],
    [/degree/, 'degree'],
    [/major|field.?of.?study|discipline|concentration/, 'major'],
    [/graduat|grad.?date|expected.?completion/, 'gradDate'],
    [/current.?(company|employer)|most.?recent.?(company|employer)/, 'currentCompany'],
    [/current.?(title|role|position)/, 'currentTitle'],
    [/sponsor/, 'sponsorship'],
    [/authori[sz]ed|eligible.?to.?work|work.?authori/, 'workAuth'],
    [/pronoun/, 'pronouns'],
  ];

  function describe(el) {
    const bits = [];
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) bits.push(l.textContent);
    }
    const wrap = el.closest('label');
    if (wrap) bits.push(wrap.textContent);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) lb.split(/\s+/).forEach(id => { const n = document.getElementById(id); if (n) bits.push(n.textContent); });
    bits.push(el.getAttribute('aria-label'), el.placeholder, el.name, el.id, el.getAttribute('data-automation-id'), el.autocomplete);
    // Lever / Workday put the question text in a nearby container, not a <label>.
    const q = el.closest('.application-question, .field, [data-automation-id^="formField"], fieldset, li');
    if (q) bits.push(q.querySelector('.application-label, label, legend, [data-automation-id="richText"]')?.textContent);
    return bits.filter(Boolean).join(' ').replace(/\s+/g, ' ').toLowerCase().trim();
  }

  function visible(el) {
    if (el.disabled || el.readOnly) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  }

  // React/Vue keep their own copy of the value; set it through the native setter so they notice.
  function setValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function pickOption(select, value) {
    const v = String(value).toLowerCase();
    const opts = [...select.options].filter(o => o.value !== '');
    return opts.find(o => o.text.trim().toLowerCase() === v)
      || opts.find(o => o.text.toLowerCase().startsWith(v))
      || opts.find(o => o.text.toLowerCase().includes(v));
  }

  function profileValue(profile, key) {
    if (key === 'fullName') return [profile.firstName, profile.lastName].filter(Boolean).join(' ');
    return profile[key] || '';
  }

  function matchAnswer(desc, answers) {
    for (const a of answers || []) {
      const kws = String(a.keywords || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
      if (kws.length && a.answer && kws.every(k => desc.includes(k))) return a.answer;
    }
    return '';
  }

  function fill(profile) {
    const fields = [...document.querySelectorAll('input, textarea, select')].filter(el => {
      const t = (el.type || '').toLowerCase();
      if (['hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'image', 'reset', 'password', 'search'].includes(t)) return false;
      return visible(el) && !el.closest('#sewe-ai-host');
    });
    const filled = [];
    const skipped = [];
    for (const el of fields) {
      if (el.tagName === 'SELECT' ? el.selectedIndex > 0 : el.value.trim()) continue;
      const desc = describe(el);
      if (!desc) continue;
      let value = '';
      let key = '';
      // Long-form questions: user's saved answers win.
      if (el.tagName === 'TEXTAREA') { value = matchAnswer(desc, profile.answers); key = value ? 'answer' : ''; }
      if (!value) {
        for (const [re, k, ex] of RULES) {
          if (re.test(desc) && !(ex && ex.test(desc))) { key = k; value = profileValue(profile, k); break; }
        }
      }
      if (!value && el.tagName !== 'TEXTAREA') { value = matchAnswer(desc, profile.answers); if (value) key = 'answer'; }
      if (!value) { if (key) skipped.push(key); continue; }
      if (el.tagName === 'SELECT') {
        const opt = pickOption(el, value);
        if (!opt) { skipped.push(key); continue; }
        setValue(el, opt.value);
      } else {
        setValue(el, value);
      }
      el.style.outline = '2px solid #CBA24C';
      el.style.outlineOffset = '1px';
      filled.push(key);
    }
    return { filled: filled.length, keys: filled, skipped };
  }

  window.SEWE_AUTOFILL = { fill, describe };
})();
