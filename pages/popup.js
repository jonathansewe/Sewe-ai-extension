// Read-only view: jobs from the web app tracker (mirror) plus saves still waiting to sync (outbox).
// Editing happens in the tracker at jonathansewe.com/sewe-ai, so there is only one list to keep right.
import { get, linkKey, ACTIVE } from '../lib/store.js';

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };

function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (!isFinite(s)) return 'never';
  if (s < 90) return 'just now';
  if (s < 5400) return Math.round(s / 60) + ' min ago';
  if (s < 129600) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}

async function render() {
  const mirror = await get('mirror', null);
  const outbox = await get('outbox', []);
  const tracked = mirror?.jobs || [];
  const keys = new Set(tracked.map(j => linkKey(j.link)).filter(Boolean));
  const waiting = outbox.filter(o => o.type === 'upsert' && !keys.has(linkKey(o.job.link))).map(o => ({ ...o.job, pending: true }));
  const grades = await get('grades', {});
  const notes = outbox.filter(o => o.type === 'note').length;

  const active = tracked.filter(ACTIVE).length;
  $('count').textContent = mirror ? `${tracked.length} in your tracker · ${active} active` : 'Open the tracker once to connect';
  const parts = [];
  if (mirror) parts.push(`Synced ${ago(mirror.syncedAt)}.`);
  if (waiting.length || notes) parts.push(`${waiting.length + notes} change${waiting.length + notes === 1 ? '' : 's'} waiting: open the tracker to sync.`);
  $('sync').textContent = parts.join(' ');

  const q = $('q').value.trim().toLowerCase();
  const list = [...waiting, ...tracked.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))]
    .filter(j => !q || (j.company + ' ' + j.title).toLowerCase().includes(q));
  const box = $('jobs');
  box.replaceChildren();
  if (!list.length) {
    box.append(el('div', { className: 'empty', textContent: tracked.length || waiting.length ? 'No jobs match.' : 'No jobs yet. Open any job posting and click "Save this job".' }));
    return;
  }
  for (const j of list.slice(0, 50)) {
    const url = safeUrl(j.link);
    const title = url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: j.title || 'Untitled role' }) : document.createTextNode(j.title || 'Untitled role');
    box.append(el('div', { className: 'job' + (j.pending ? ' pending' : '') },
      el('div', { className: 't' }, title),
      el('div', { className: 'm', textContent: [j.company, j.site, j.date].filter(Boolean).join(' · ') }),
      el('div', { className: 'stage', textContent: (j.pending ? 'Waiting to sync' : j.stage) + (grades[linkKey(j.link)] ? ` · Grade ${grades[linkKey(j.link)].grade} (${grades[linkKey(j.link)].score})` : '') })));
  }
}

// "This page": act on the tab the popup was opened from. Clicking the toolbar icon is what gives
// SEWE AI access to that tab (activeTab). ?tab=<id> is used by the end-to-end tests.
async function targetTab() {
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  if (forced) return forced;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function runOnPage(action, button) {
  const status = $('pageStatus');
  const tabId = await targetTab();
  if (!tabId) { status.textContent = 'No page to work on.'; return; }
  button.disabled = true;
  status.className = 'hint mt8';
  status.textContent = action === 'save' ? 'Saving...' : action === 'grade' ? 'Grading...' : 'Filling...';
  const res = await chrome.runtime.sendMessage({ type: 'runOnTab', action, tabId });
  button.disabled = false;
  status.className = 'hint mt8' + (res?.ok ? ' ok' : ' err');
  status.textContent = res?.ok ? res.message : (res?.error || 'Something went wrong.');
  if (res?.needsProfile) chrome.runtime.openOptionsPage();
}

$('savePage').addEventListener('click', (e) => runOnPage('save', e.currentTarget));
$('gradePage').addEventListener('click', (e) => runOnPage('grade', e.currentTarget));
$('fillPage').addEventListener('click', (e) => runOnPage('autofill', e.currentTarget));
$('q').addEventListener('input', render);
$('openTracker').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openTracker' }));
$('profile').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('search').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('pages/search.html') }));
$('matcher').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('pages/matcher.html') }));
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.mirror || ch.outbox || ch.grades)) render(); });

render();
