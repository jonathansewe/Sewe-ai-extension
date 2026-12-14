// Autofill for application forms on any site. Exposes window.SEWE_AUTOFILL.
// Rule: fill only, never submit, never click, never tick a checkbox or radio. Fields that already have a value are left alone.
(() => {
  // The HTML autocomplete standard says exactly what a field wants; trust it before guessing from labels.
  const AUTOCOMPLETE = {
    'given-name': 'firstName', 'family-name': 'lastName', 'name': 'fullName', 'email': 'email',
    'tel': 'phone', 'tel-national': 'phone', 'address-line1': 'address', 'street-address': 'address',
    'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'zip', 'country': 'country',
    'country-name': 'country', 'organization': 'currentCompany', 'organization-title': 'currentTitle', 'url': 'website',
  };

  // Ordered: specific rules before generic ones ("first name" before "name").
  // Each rule: [regex on the field's description, profile key, optional exclude regex]
  const RULES = [
    [/first.?name|given.?name|prénom|legalnamesection_firstname/, 'firstName'],
    [/last.?name|family.?name|surname|legalnamesection_lastname/, 'lastName'],
    [/preferred.?name/, 'firstName'],
    [/full.?name|^name$|\bname\b/, 'fullName', /company|employer|school|university|reference|emergency|manager|recruiter|referr|pronounc/],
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

  // Fields can live inside shadow roots, so look labels up in the field's own root.
  const rootOf = (el) => { const r = el.getRootNode(); return r && r.querySelector ? r : document; };

  function labelText(el) {
    const root = rootOf(el);
    if (el.id) {
      const l = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) return l.textContent;
    }
    return el.closest('label')?.textContent || '';
  }

  function describe(el) {
    const bits = [labelText(el)];
    const root = rootOf(el);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) lb.split(/\s+/).forEach(id => { const n = root.getElementById ? root.getElementById(id) : document.getElementById(id); if (n) bits.push(n.textContent); });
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

  // Short human name for a field, for the "still needed" list.
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').replace(/[\s*\u2731]+$/, '').trim();
  // The question a field belongs to: a fieldset legend (Greenhouse) or the question label (Lever), not one option's text.
  function questionLabel(el) {
    const q = el.closest('fieldset, .application-question');
    return clean(q?.querySelector('legend, .application-label')?.textContent);
  }
  function shortLabel(el, preferQuestion) {
    const lever = el.closest('.application-question')?.querySelector('.application-label')?.textContent; // the wrapping <label> also holds dropdown text
    const t = clean((preferQuestion && questionLabel(el)) || lever || labelText(el) || el.getAttribute('aria-label') || el.placeholder
      || questionLabel(el) || el.name || el.id || 'a field');
    return t.length > 60 ? t.slice(0, 57) + '...' : t;
  }

  // Dropdowns built from a text box (react-select on Greenhouse). Typing into the search box never picks an option, so
  // a "filled" value would be a lie; leave them to the user and name the required ones.
  const isCombobox = (el) => (el.getAttribute('role') || '').toLowerCase() === 'combobox';
  const comboHasValue = (el) => !!el.closest('[class*="control"]')?.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"]');

  // All form fields in the page, including inside open shadow roots (skipping SEWE AI's own panel).
  function allFields(root = document, out = []) {
    out.push(...root.querySelectorAll('input, textarea, select'));
    for (const n of root.querySelectorAll('*')) {
      if (n.shadowRoot && n.id !== 'sewe-ai-host') allFields(n.shadowRoot, out);
    }
    return out;
  }

  const isRequired = (el) => el.required || el.getAttribute('aria-required') === 'true';

  function fill(profile) {
    const all = allFields().filter(el => visible(el) && !el.closest('#sewe-ai-host'));
    const fields = all.filter(el => {
      const t = (el.type || '').toLowerCase();
      return !['hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'image', 'reset', 'password', 'search'].includes(t) && !isCombobox(el);
    });
    const filled = [];
    const skipped = [];
    const needed = [];
    let total = 0;
    for (const el of fields) {
      if (el.tagName === 'SELECT' ? el.selectedIndex > 0 : el.value.trim()) continue;
      const desc = describe(el);
      if (!desc) continue;
      total++;
      let value = '';
      let key = '';
      const ac = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).pop();
      if (AUTOCOMPLETE[ac]) { key = AUTOCOMPLETE[ac]; value = profileValue(profile, key); }
      // Long-form questions: user's saved answers win.
      if (!value && el.tagName === 'TEXTAREA') { value = matchAnswer(desc, profile.answers); if (value) key = 'answer'; }
      if (!value && !key) {
        for (const [re, k, ex] of RULES) {
          if (re.test(desc) && !(ex && ex.test(desc))) { key = k; value = profileValue(profile, k); break; }
        }
      }
      if (!value && el.tagName !== 'TEXTAREA') { value = matchAnswer(desc, profile.answers); if (value) key = 'answer'; }
      if (!value) { if (key) skipped.push(key); if (isRequired(el)) needed.push(shortLabel(el)); continue; }
      if (el.tagName === 'SELECT') {
        const opt = pickOption(el, value);
        if (!opt) { skipped.push(key); if (isRequired(el)) needed.push(shortLabel(el)); continue; }
        setValue(el, opt.value);
      } else {
        setValue(el, value);
      }
      el.style.outline = '2px solid #CBA24C';
      el.style.outlineOffset = '1px';
      filled.push(key);
    }
    // Required dropdowns that are really text boxes: never touched, so list them.
    for (const el of all) {
      if (isCombobox(el) && isRequired(el) && !el.value && !comboHasValue(el) && describe(el)) needed.push(shortLabel(el));
    }
    // Required checkboxes and radio groups are left for the user (certifications must be theirs).
    // Boxes that share a name are one question: list it once, by its question text, not once per option.
    const groups = new Set();
    for (const el of all) {
      const t = (el.type || '').toLowerCase();
      if ((t !== 'checkbox' && t !== 'radio') || !isRequired(el)) continue;
      const sel = el.name ? `input[type="${t}"][name="${CSS.escape(el.name)}"]` : '';
      const members = sel ? [...rootOf(el).querySelectorAll(sel)] : [el];
      const group = el.name ? t + ':' + el.name : el;
      if (groups.has(group)) continue;
      groups.add(group);
      if (!members.some(m => m.checked)) needed.push(shortLabel(el, members.length > 1));
    }
    return { filled: filled.length, total, keys: filled, skipped, needed };
  }

  // One message for the toast and the popup. Results from several frames can be merged first.
  function summary(r) {
    if (!r || !r.total && !r.needed?.length) return 'No empty form fields found on this page. If the form is on a later step, open it and try again.';
    const head = r.filled
      ? `Filled ${r.filled} of ${r.total} empty field${r.total === 1 ? '' : 's'} (gold outline).`
      : `Filled 0 of ${r.total} empty field${r.total === 1 ? '' : 's'}: none matched your profile.`;
    const need = r.needed?.length ? ` Still needed from you: ${r.needed.slice(0, 5).join('; ')}${r.needed.length > 5 ? ` and ${r.needed.length - 5} more` : ''}.` : '';
    return head + need + ' Upload your resume, review everything, then click Submit yourself.';
  }

  window.SEWE_AUTOFILL = { fill, describe, summary };
})();
