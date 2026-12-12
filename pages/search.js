// Job search over the public boards of companies the user adds. Nothing is fetched until Search is clicked.
import { get, set, linkKey } from '../lib/store.js';
import { parseBoardUrl, prettyName, fetchBoard, filterJobs, ATS } from '../lib/search.js';

const $ = (id) => document.getElementById(id);
const MAX_COMPANIES = 60, MAX_SHOWN = 200, GRADE_BATCH = 10;
let companies = await get('companies', []);
let shown = []; // jobs on screen, with their description kept in memory only

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

function renderCompanies() {
  $('companies').replaceChildren(...companies.map((c, i) => {
    const b = el('button', { className: 'btn small', type: 'button', textContent: `${c.name} · ${ATS[c.ats].label} ✕`, title: 'Remove' });
    b.addEventListener('click', async () => { companies.splice(i, 1); await set('companies', companies); renderCompanies(); });
    return b;
  }));
}

$('addBoard').addEventListener('click', async () => {
  const board = parseBoardUrl($('boardUrl').value);
  const s = $('addStatus');
  s.className = 'hint';
  if (!board) { s.className = 'hint err'; s.textContent = 'That is not a Greenhouse, Lever or Ashby board link. Open the company\'s jobs page and copy its address.'; return; }
  if (companies.some(c => c.ats === board.ats && c.slug.toLowerCase() === board.slug.toLowerCase())) { s.textContent = 'Already added.'; return; }
  if (companies.length >= MAX_COMPANIES) { s.className = 'hint err'; s.textContent = `Up to ${MAX_COMPANIES} companies.`; return; }
  companies.push({ ...board, name: $('boardName').value.trim().slice(0, 80) || prettyName(board.slug) });
  await set('companies', companies);
  $('boardUrl').value = ''; $('boardName').value = '';
  s.textContent = 'Added.';
  renderCompanies();
});

async function trackedKeys() {
  const mirror = (await get('mirror', null))?.jobs || [];
  const outbox = (await get('outbox', [])).filter(o => o.type === 'upsert').map(o => o.job);
  return new Set([...mirror, ...outbox].map(j => linkKey(j.link)).filter(Boolean));
}

async function render() {
  const keys = await trackedKeys();
  const grades = await get('grades', {});
  $('resultsHead').hidden = false;
  $('gradeAll').hidden = !shown.length;
  if (!shown.length) { $('results').replaceChildren(el('div', { className: 'empty', textContent: 'No jobs match.' })); return; }
  $('results').replaceChildren(...shown.slice(0, MAX_SHOWN).map((j) => {
    const g = grades[linkKey(j.link)];
    const save = el('button', { className: 'btn small', textContent: keys.has(linkKey(j.link)) ? 'In tracker' : 'Save', disabled: keys.has(linkKey(j.link)) });
    save.addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({ type: 'saveJob', job: { company: j.company, title: j.title, link: j.link, site: j.site, location: j.location, date: new Date().toISOString().slice(0, 10), stage: 'Saved' }, description: j.description });
      save.textContent = res?.ok ? 'Saved ✓' : 'Could not save'; save.disabled = !!res?.ok;
    });
    const grade = el('button', { className: 'btn small', textContent: g ? 'Regrade' : 'Grade' });
    const out = el('div', { className: 'stage', textContent: g ? `Grade ${g.grade} (${g.score}) · ${g.recommendation}: ${g.summary}` : '' });
    grade.addEventListener('click', async () => { await gradeOne(j, grade, out); });
    j._out = out; j._btn = grade;
    return el('div', { className: 'job' },
      el('div', { className: 't' }, el('a', { href: j.link, target: '_blank', rel: 'noopener noreferrer', textContent: j.title })),
      el('div', { className: 'm', textContent: [j.company, j.location, j.date].filter(Boolean).join(' · ') }),
      el('div', { className: 'row mt8' }, save, grade), out);
  }));
}

async function gradeOne(j, btn, out) {
  btn.disabled = true; out.className = 'stage'; out.textContent = 'Grading…';
  const res = await chrome.runtime.sendMessage({ type: 'gradePosting', job: { company: j.company, title: j.title, link: j.link, location: j.location }, description: j.description });
  btn.disabled = false;
  if (!res?.ok) { out.className = 'stage err'; out.textContent = res?.error || 'Could not grade.'; return res; }
  const g = res.grade;
  out.textContent = `Grade ${g.grade} (${g.score}) · ${g.recommendation}: ${g.summary}` + (g.blockers.length ? ` Blockers: ${g.blockers.join('; ')}` : '');
  btn.textContent = 'Regrade';
  return res;
}

$('run').addEventListener('click', async () => {
  const status = $('status');
  if (!companies.length) { status.className = 'hint err'; status.textContent = 'Add at least one company first.'; return; }
  $('run').disabled = true; status.className = 'hint'; status.textContent = 'Reading job boards…';
  const all = [], failed = [];
  await Promise.all(companies.map(async (c) => {
    try { all.push(...await fetchBoard(c)); } catch (e) { failed.push(`${c.name}: ${e?.message || e}`); }
  }));
  shown = filterJobs(all, { include: $('include').value, exclude: $('exclude').value, location: $('location').value });
  await set('searchFilter', { include: $('include').value, exclude: $('exclude').value, location: $('location').value });
  status.textContent = `${shown.length} of ${all.length} jobs match` + (shown.length > MAX_SHOWN ? ` (showing ${MAX_SHOWN}; narrow the filter)` : '') + '.' + (failed.length ? ' Problems: ' + failed.join(' · ') : '');
  if (failed.length) status.className = 'hint err';
  $('run').disabled = false;
  await render();
});

// Grading costs money, so it is one explicit click and capped at 10 jobs, one after another.
$('gradeAll').addEventListener('click', async () => {
  $('gradeAll').disabled = true;
  for (const j of shown.slice(0, GRADE_BATCH)) {
    const res = await gradeOne(j, j._btn, j._out);
    if (res?.needsProfile || /Invalid API key/.test(res?.error || '')) break;
  }
  $('gradeAll').disabled = false;
});

const saved = await get('searchFilter', null);
if (saved) { $('include').value = saved.include || ''; $('exclude').value = saved.exclude || ''; $('location').value = saved.location || ''; }
renderCompanies();
