// Service worker. The SEWE AI web app (jonathansewe.com/sewe-ai) is the only job tracker.
// This worker queues changes in the `outbox` and is its only writer, so saves from many tabs never
// overwrite each other. content/bridge.js hands the outbox to the open web app and reports back.
import { get, set, remove, uid, linkKey, normalizeJob, TRACKER_URL, ACTIVE } from './lib/store.js';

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
