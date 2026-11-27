import { STAGES, loadJobs, saveJobs, toCsv, jobsFromCsv, mergeJobs } from '../lib/store.js';

const $ = (id) => document.getElementById(id);
let jobs = [];

for (const s of STAGES) $('stageFilter').append(new Option(s, s));

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const st = $('stageFilter').value;
  const list = jobs
    .filter(j => (!st || j.stage === st) && (!q || (j.company + ' ' + j.title).toLowerCase().includes(q)))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  $('count').textContent = `${jobs.length} job${jobs.length === 1 ? '' : 's'} tracked`;
  const box = $('jobs');
  box.replaceChildren();
  if (!list.length) {
    box.append(el('div', { className: 'empty', textContent: jobs.length ? 'No jobs match.' : 'No jobs yet. Open a job on LinkedIn or Handshake and click "Save job".' }));
    return;
  }
  for (const j of list) {
    const stage = el('select', { title: 'Stage' }, ...STAGES.map(s => new Option(s, s, false, s === j.stage)));
    stage.addEventListener('change', async () => {
      j.stage = stage.value;
      j.updatedAt = new Date().toISOString();
      if (j.stage === 'Applied' && !j.date) j.date = new Date().toISOString().slice(0, 10);
      await persist();
    });
    const del = el('button', { className: 'btn small', textContent: 'Delete', title: 'Delete this job' });
    del.addEventListener('click', async () => {
      if (!confirm(`Delete ${j.title || 'this job'}${j.company ? ' @ ' + j.company : ''}?`)) return;
      jobs = jobs.filter(x => x.id !== j.id);
      await persist();
    });
    const title = j.link ? el('a', { href: j.link, target: '_blank', rel: 'noopener', textContent: j.title || 'Untitled role' }) : document.createTextNode(j.title || 'Untitled role');
    box.append(el('div', { className: 'job' },
      el('div', { className: 't' }, title),
      el('div', { className: 'm', textContent: [j.company, j.location, j.pay, j.site].filter(Boolean).join(' · ') }),
      el('div', { className: 'row', style: 'margin-top:6px' }, stage, del, el('span', { className: 'hint', textContent: j.date || '' })),
    ));
  }
}

async function persist() {
  await saveJobs(jobs);
  chrome.runtime.sendMessage({ type: 'refreshBadge' });
  render();
}

$('q').addEventListener('input', render);
$('stageFilter').addEventListener('change', render);

$('export').addEventListener('click', () => {
  const blob = new Blob([toCsv(jobs)], { type: 'text/csv;charset=utf-8' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `sewe-ai-jobs-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  $('msg').textContent = 'Exported. Import this file in the web app to see the dashboard.';
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const incoming = jobsFromCsv(await file.text());
    jobs = mergeJobs(jobs, incoming);
    await persist();
    $('msg').textContent = `Imported ${incoming.length} row${incoming.length === 1 ? '' : 's'}.`;
  } catch (err) {
    $('msg').innerHTML = '';
    $('msg').append(el('span', { className: 'err', textContent: 'Import failed: ' + err.message }));
  }
  e.target.value = '';
});

$('profile').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('matcher').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('pages/matcher.html') }));

chrome.storage.onChanged.addListener(async (ch) => { if (ch.jobs) { jobs = await loadJobs(); render(); } });

jobs = await loadJobs();
render();
