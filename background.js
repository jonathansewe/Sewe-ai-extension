// Service worker. The SEWE AI web app (jonathansewe.com/sewe-ai) is the only job tracker.
// This worker queues changes in the `outbox` and is its only writer, so saves from many tabs never
// overwrite each other. content/bridge.js hands the outbox to the open web app and reports back.
import { get, set, remove, uid, linkKey, normalizeJob, modelFor, TRACKER_URL, ACTIVE } from './lib/store.js';
import { gradeJob } from './lib/grade.js'; // static: service workers cannot use dynamic import()

const MAX_GRADES = 300;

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
  await updateBadge();
  return { ok: true, updated: !!tracked || pending >= 0, trackerOpen: await trackerOpen() };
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

async function scrapeTab(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => window.SEWE_SCRAPE.scrapeJob() });
    return { scraped: result };
  } catch (e) { return { error: accessError(e) }; }
}

async function saveTab(tabId) {
  const { scraped, error } = await scrapeTab(tabId);
  if (error) return { ok: false, error };
  const { job, description } = scraped || {};
  if (!job?.title && !job?.company) return { ok: false, error: 'No job title or company found on this page. Open the posting itself, not a search list.' };
  const res = await serial(() => saveJob(job, description));
  const what = [job.title || 'Untitled role', job.company].filter(Boolean).join(' @ ');
  const message = res.trackerOpen ? 'Added to your tracker: ' + what + '.' : 'Saved: ' + what + '. It goes into your SEWE AI tracker the next time you open it.';
  await pageToast(tabId, message);
  return { ...res, job, message };
}

// Same posting text + same resume/preferences -> same grade, so re-grading is free. Anything changed -> grade again.
const signature = (...parts) => {
  let h = 2166136261;
  for (const ch of parts.join('\u0001')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
};

// Grade a posting we already have the text of (from a page we scraped, or from a company job board).
async function gradePosting(job, description) {
  const [apiKey, resume, profile] = [await get('apiKey', ''), await get('resume', ''), await get('profile', {})];
  if (!apiKey || !resume) return { ok: false, needsProfile: true, error: 'Add your resume and Anthropic API key first: popup → Profile.' };
  if (!job?.title && !job?.company) return { ok: false, error: 'No job title or company found on this page. Open the posting itself, not a search list.' };
  if ((description || '').length < 80) return { ok: false, error: 'Could not read a job description. Open the full posting and try again.' };

  const model = await modelFor('grade');
  const key = linkKey(job.link) || 'page:' + signature(job.title, job.company);
  const sig = signature(model, description, resume, profile?.preferences || '', profile?.workAuth || '', profile?.sponsorship || '', profile?.city || '');
  const grades = await get('grades', {});
  let grade = grades[key]?.sig === sig ? { ...grades[key], cached: true } : null;
  if (!grade) {
    try {
      grade = await gradeJob({ apiKey, model, job: { ...job, description }, resume, profile });
    } catch (e) {
      return { ok: false, error: e?.status === 401 ? 'Invalid API key. Check it in Profile.' : 'Grading failed: ' + (e?.message || e) };
    }
    grade.at = new Date().toISOString(); grade.sig = sig;
    await serial(async () => {
      const cur = await get('grades', {});
      cur[key] = { ...grade, title: str(job.title, 200), company: str(job.company, 200) };
      const keep = Object.entries(cur).sort((a, b) => (b[1].at || '').localeCompare(a[1].at || '')).slice(0, MAX_GRADES);
      await set('grades', Object.fromEntries(keep));
    });
    // Tracked or waiting-to-sync jobs get the grade as a note, in the same style as the AI match score.
    const mirror = (await get('mirror', null))?.jobs || [];
    const lk = linkKey(job.link);
    const tracked = lk && mirror.find(j => linkKey(j.link) === lk);
    const pending = lk && (await get('outbox', [])).some(o => o.type === 'upsert' && linkKey(o.job.link) === lk);
    if (tracked || pending) {
      await serial(() => enqueueNote({ id: tracked?.id || '', link: job.link }, `[AI grade ${grade.grade} ${grade.score}/100 · ${grade.at.slice(0, 10)}] ${grade.summary}`));
    }
  }
  const what = [job.title || 'Untitled role', job.company].filter(Boolean).join(' @ ');
  const lines = [`${grade.grade} · ${grade.score}/100 · ${grade.recommendation.toUpperCase()}: ${what}`, grade.summary];
  if (grade.blockers.length) lines.push('Blockers: ' + grade.blockers.join('; ') + (grade.capped ? ' (score capped)' : ''));
  if (grade.concerns.length) lines.push('Watch: ' + grade.concerns.join('; '));
  return { ok: true, grade, job, message: lines.join('\n'), cached: !!grade.cached };
}

async function gradeTab(tabId) {
  const { scraped, error } = await scrapeTab(tabId);
  if (error) return { ok: false, error };
  const res = await gradePosting(scraped?.job, scraped?.description);
  if (res.ok) await pageToast(tabId, `${res.grade.grade} (${res.grade.score}/100): ${res.grade.summary}`);
  return res;
}

const runOnTab = (tabId, action) => (action === 'autofill' ? autofillTab(tabId) : action === 'save' ? saveTab(tabId) : action === 'grade' ? gradeTab(tabId) : Promise.resolve({ ok: false, error: 'unknown action' }));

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
        case 'gradePosting':
          if (!fromExtensionPage(sender)) return reply({ ok: false, error: 'not allowed' });
          return reply(await gradePosting(cleanJob(msg.job), String(msg.description || '').slice(0, 30000)));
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
