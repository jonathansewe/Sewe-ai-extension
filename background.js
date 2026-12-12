// Service worker. The SEWE AI web app (jonathansewe.com/sewe-ai) is the only job tracker.
// This worker queues changes in the `outbox` and is its only writer, so saves from many tabs never
// overwrite each other. content/bridge.js hands the outbox to the open web app and reports back.
import { get, set, remove, uid, linkKey, normalizeJob, TRACKER_URL, ACTIVE } from './lib/store.js';
import { gradeJob } from './lib/ai.js';
import { cost, label, money } from './lib/prices.js';

const TRACKER_MATCH = TRACKER_URL + '*';
const JOB_FIELDS = ['company', 'title', 'link', 'site', 'location', 'pay', 'date', 'stage', 'notes'];
const MIRROR_FIELDS = ['id', 'company', 'title', 'link', 'site', 'stage', 'date', 'updatedAt'];

let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

const str = (v, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
function cleanJob(raw) {
  const j = {};
  for (const f of JOB_FIELDS) j[f] = str(raw?.[f], f === 'notes' ? 5000 : 500);
  return j;
}

async function updateBadge() {
  const outbox = await get('outbox', []);
  const mirror = (await get('mirror', null))?.jobs || [];
  const tracked = new Set(mirror.map(j => linkKey(j.link)).filter(Boolean));
  const waiting = outbox.filter(o => o.type === 'upsert' && !tracked.has(linkKey(o.job.link)) && ACTIVE(o.job)).length;
  const active = mirror.filter(ACTIVE).length + waiting;
  await chrome.action.setBadgeBackgroundColor({ color: '#CBA24C' });
  await chrome.action.setBadgeText({ text: active ? String(active) : '' });
}

async function trackerOpen() {
  try { return (await chrome.tabs.query({ url: TRACKER_MATCH })).length > 0; } catch { return false; }
}

// v2.0.x kept its own job list. Move it into the outbox once, then delete it.
async function migrateLegacy() {
  const legacy = await get('jobs', null);
  if (legacy == null) return 0;
  const list = Array.isArray(legacy) ? legacy : [];
  if (list.length) {
    const outbox = await get('outbox', []);
    for (const j of list) outbox.push({ id: uid(), type: 'upsert', job: cleanJob(normalizeJob(j)) });
    await set('outbox', outbox);
  }
  await remove('jobs');
  await updateBadge();
  return list.length;
}

async function saveJob(job, description) {
  const incoming = cleanJob(job);
  const key = linkKey(incoming.link);
  const outbox = await get('outbox', []);
  const mirror = (await get('mirror', null))?.jobs || [];
  const tracked = key ? mirror.find(j => linkKey(j.link) === key) : null;
  const pending = key ? outbox.findIndex(o => o.type === 'upsert' && linkKey(o.job.link) === key) : -1;
  const op = { id: uid(), type: 'upsert', job: incoming };
  if (pending >= 0) outbox[pending] = op; // same posting saved again before syncing: keep the newest scrape only
  else outbox.push(op);
  await set('outbox', outbox);
  await set('lastPosting', { jobId: tracked?.id || '', link: incoming.link, title: incoming.title, company: incoming.company, description: description || '' });
  await keepDescription(key, description);
  await updateBadge();
  const graded = !!(await get('grades', {}))[key]?.score;
  if (key && !graded && await get('autoGrade', false)) gradeLink(incoming.link).catch(() => {}); // runs on after the reply
  return { ok: true, updated: !!tracked || pending >= 0, trackerOpen: await trackerOpen() };
}

// ---- Job grading (F2) ----
const MAX_DESCRIPTIONS = 150;
async function keepDescription(key, text) {
  const t = str(text, 12000);
  if (!key || t.length < 200) return;
  const all = await get('descriptions', {});
  all[key] = { text: t, at: new Date().toISOString() };
  const keys = Object.keys(all).sort((a, b) => all[b].at.localeCompare(all[a].at));
  for (const k of keys.slice(MAX_DESCRIPTIONS)) delete all[k];
  await set('descriptions', all);
}

function preferencesText(profile, prefs) {
  const p = profile || {};
  return [
    prefs && 'In their own words: ' + prefs,
    (p.city || p.state) && `Lives in: ${[p.city, p.state].filter(Boolean).join(', ')}`,
    p.workAuth && `Authorized to work in the US: ${p.workAuth}`,
    p.sponsorship && `Needs visa sponsorship: ${p.sponsorship}`,
    p.gradDate && `Graduation: ${p.gradDate}`,
  ].filter(Boolean).join('\n');
}

const grading = new Set();
async function gradeLink(link) {
  const key = linkKey(link);
  if (!key) return { ok: false, error: 'This job has no link to grade.' };
  if (grading.has(key)) return { ok: false, error: 'Already grading this job.' };
  const desc = (await get('descriptions', {}))[key]?.text;
  if (!desc) return { ok: false, error: 'No job description saved. Open the posting and save it again.' };
  const [apiKey, resume] = [await get('apiKey', ''), await get('resume', '')];
  if (!apiKey || !resume) return { ok: false, needsProfile: true, error: 'Add your API key and resume in Profile first.' };
  const model = await get('gradeModel', '') || await get('model', 'claude-opus-5-5');
  grading.add(key);
  let entry;
  try {
    const g = await gradeJob({ apiKey, model, jobDescription: desc, resume, preferences: preferencesText(await get('profile', {}), await get('preferences', '')) });
    const served = g.servedBy || model;
    entry = { score: g.score, fit: g.fit, reasons: g.reasons, dealbreakers: g.dealbreakers, model: served,
      cost: cost(served, g.usage?.input_tokens || 0, g.usage?.output_tokens || 0), at: new Date().toISOString() };
  } catch (e) {
    entry = { error: e?.status === 401 ? 'Invalid API key. Check it in Profile.' : String(e?.message || e).slice(0, 200), at: new Date().toISOString() };
  } finally {
    grading.delete(key);
  }
  await serial(async () => {
    const grades = await get('grades', {});
    grades[key] = entry;
    await set('grades', grades);
  });
  if (entry.error) return { ok: false, error: entry.error };
  // The grade also goes into the job's notes in the web app tracker (the one job list).
  const fit = entry.fit[0].toUpperCase() + entry.fit.slice(1);
  const watch = entry.dealbreakers.length ? ' Watch out: ' + entry.dealbreakers.join('; ') + '.' : '';
  const tracked = ((await get('mirror', null))?.jobs || []).find(j => linkKey(j.link) === key);
  await serial(() => enqueueNote({ id: tracked?.id || '', link }, `[Grade ${entry.score}/100 · ${entry.at.slice(0, 10)} · ${label(entry.model)} · ${money(entry.cost)}] ${fit}: ${entry.reasons.join('; ')}.${watch}`));
  return { ok: true, grade: entry };
}

async function enqueueNote(match, text) {
  const t = str(text, 2000);
  if (!t || !(match?.id || match?.link)) return { ok: false, error: 'nothing to save' };
  const outbox = await get('outbox', []);
  outbox.push({ id: uid(), type: 'note', match: { id: str(match.id, 100), link: str(match.link) }, text: t });
  await set('outbox', outbox);
  return { ok: true, trackerOpen: await trackerOpen() };
}

async function setMirror(jobs) {
  const clean = (Array.isArray(jobs) ? jobs : []).slice(0, 2000).map(j => Object.fromEntries(MIRROR_FIELDS.map(f => [f, str(j?.[f])])));
  await set('mirror', { jobs: clean, syncedAt: new Date().toISOString() });
}

async function applied(opIds, jobs) {
  const done = new Set((Array.isArray(opIds) ? opIds : []).map(String));
  const outbox = await get('outbox', []);
  await set('outbox', outbox.filter(o => !done.has(o.id)));
  await setMirror(jobs);
  await updateBadge();
  return { ok: true };
}

async function openTracker() {
  const [tab] = await chrome.tabs.query({ url: TRACKER_MATCH });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: TRACKER_URL });
  }
  return { ok: true };
}

// ---- Any site: save or autofill the current tab on a click (popup) or a keyboard shortcut ----
// Uses activeTab: Chrome grants access to that one tab only after the user acts, so the extension
// needs no "all websites" permission. Fill only, never submit.
const PAGE_SCRIPTS = ['content/scrape.js', 'content/autofill.js'];
const NO_ACCESS = 'Chrome did not give SEWE AI access to this page. Open the job page, click the SEWE AI icon (or press the shortcut) there, then try again.';
const BLOCKED_PAGE = 'Chrome does not let extensions run on this page (browser pages, the Chrome Web Store and PDFs). Open the job posting itself.';

function accessError(e) {
  const m = String(e?.message || e);
  if (/cannot be scripted|chrome:\/\/|extensions gallery|webstore|chrome-extension:|edge:\/\//i.test(m)) return BLOCKED_PAGE;
  if (/permission|cannot access|host/i.test(m)) return NO_ACCESS;
  return 'Could not run on this page: ' + m;
}

// Inject into every frame we can reach; fall back to the top frame. Chrome silently skips frames from
// other sites unless they are in host_permissions, which is why the job sites are listed there too:
// a company careers page often embeds the Greenhouse/Lever/Workday form in an iframe.
async function injectPage(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: PAGE_SCRIPTS });
    return true;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS });
    return false;
  }
}

async function pageToast(tabId, msg) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/panel.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, func: (m) => window.SEWE_PANEL?.toast(m), args: [msg] });
  } catch { /* the popup shows the message anyway */ }
}

async function autofillTab(tabId) {
  const profile = await get('profile', null);
  if (!profile?.email) return { ok: false, needsProfile: true, error: 'Set up your profile first: popup → Profile.' };
  let allFrames;
  try { allFrames = await injectPage(tabId); } catch (e) { return { ok: false, error: accessError(e) }; }
  const runs = await chrome.scripting.executeScript({
    target: { tabId, allFrames },
    func: (p) => (window.SEWE_AUTOFILL ? window.SEWE_AUTOFILL.fill(p) : null),
    args: [profile],
  });
  const merged = { filled: 0, total: 0, needed: [] };
  for (const r of runs.map(x => x.result).filter(Boolean)) {
    merged.filled += r.filled; merged.total += r.total; merged.needed.push(...(r.needed || []));
  }
  const [{ result: message }] = await chrome.scripting.executeScript({
    target: { tabId }, func: (r) => window.SEWE_AUTOFILL.summary(r), args: [merged],
  });
  await pageToast(tabId, message);
  return { ok: true, ...merged, message };
}

async function saveTab(tabId) {
  let scraped;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS });
    [{ result: scraped }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => window.SEWE_SCRAPE.scrapeJob() });
  } catch (e) { return { ok: false, error: accessError(e) }; }
  const { job, description } = scraped || {};
  if (!job?.title && !job?.company) return { ok: false, error: 'No job title or company found on this page. Open the posting itself, not a search list.' };
  const res = await serial(() => saveJob(job, description));
  const what = [job.title || 'Untitled role', job.company].filter(Boolean).join(' @ ');
  const message = res.trackerOpen ? 'Added to your tracker: ' + what + '.' : 'Saved: ' + what + '. It goes into your SEWE AI tracker the next time you open it.';
  await pageToast(tabId, message);
  return { ...res, job, message };
}

const runOnTab = (tabId, action) => (action === 'autofill' ? autofillTab(tabId) : action === 'save' ? saveTab(tabId) : Promise.resolve({ ok: false, error: 'unknown action' }));

chrome.commands?.onCommand.addListener((command, tab) => {
  if (!tab?.id) return;
  runOnTab(tab.id, command === 'autofill-page' ? 'autofill' : command === 'save-page' ? 'save' : '')
    .then(r => { if (r?.needsProfile) chrome.runtime.openOptionsPage(); })
    .catch(() => {});
});

// Only the extension's own pages (popup) may ask to run on a tab.
const fromExtensionPage = (sender) => sender?.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));

// Bridge messages are accepted only from the content script running on the tracker page itself.
const fromTracker = (sender) => typeof sender?.url === 'string' && sender.url.startsWith(TRACKER_URL) && !!sender.tab;

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'saveJob': return reply(await serial(() => saveJob(msg.job, msg.description)));
        case 'enqueueNote': return reply(await serial(() => enqueueNote(msg.match, msg.text)));
        case 'bridgeApplied':
          if (!fromTracker(sender)) return reply({ ok: false, error: 'not from tracker' });
          return reply(await serial(() => applied(msg.opIds, msg.jobs)));
        case 'mirror':
          if (!fromTracker(sender)) return reply({ ok: false, error: 'not from tracker' });
          return reply(await serial(async () => { await setMirror(msg.jobs); await updateBadge(); return { ok: true }; }));
        case 'runOnTab':
          if (!fromExtensionPage(sender)) return reply({ ok: false, error: 'not allowed' });
          return reply(await runOnTab(Number(msg.tabId), msg.action));
        case 'gradeJob':
          if (!fromExtensionPage(sender)) return reply({ ok: false, error: 'not allowed' });
          return reply(await gradeLink(str(msg.link)));
        case 'openTracker': return reply(await openTracker());
        case 'openMatcher': {
          // Don't add the job to the tracker just for matching; link to it only if already tracked.
          const key = linkKey(msg.job?.link);
          const saved = key ? ((await get('mirror', null))?.jobs || []).find(j => linkKey(j.link) === key) : null;
          await set('lastPosting', { jobId: saved?.id || '', link: str(msg.job?.link), title: str(msg.job?.title), company: str(msg.job?.company), description: msg.description || '' });
          await chrome.tabs.create({ url: chrome.runtime.getURL('pages/matcher.html') });
          return reply({ ok: true });
        }
        case 'openOptions': await chrome.runtime.openOptionsPage(); return reply({ ok: true });
        case 'refreshBadge': await updateBadge(); return reply({ ok: true });
        default: return reply({ ok: false, error: 'unknown message' });
      }
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true; // async reply
});

// A legacy list can appear on update (old data) — migrate whenever it shows up.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.jobs?.newValue) serial(migrateLegacy);
});
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await serial(migrateLegacy);
  await updateBadge();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => serial(migrateLegacy).then(updateBadge));
serial(migrateLegacy);
