// Service worker: the only writer of the job list, so saves from many tabs never overwrite each other.
import { loadJobs, saveJobs, normalizeJob, mergeJobs, set } from './lib/store.js';

let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

async function updateBadge() {
  const jobs = await loadJobs();
  const active = jobs.filter(j => !['Rejected', 'Withdrawn'].includes(j.stage)).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#CBA24C' });
  await chrome.action.setBadgeText({ text: active ? String(active) : '' });
}

async function saveJob(job, description) {
  const jobs = await loadJobs();
  const incoming = normalizeJob(job);
  const existing = jobs.find(j => incoming.link && j.link === incoming.link);
  if (existing) {
    // Keep the user's stage/notes/date; only fill fields that were blank.
    for (const k of ['company', 'title', 'location', 'pay', 'site']) if (!existing[k] && incoming[k]) existing[k] = incoming[k];
    existing.updatedAt = new Date().toISOString();
    await saveJobs(jobs);
  } else {
    await saveJobs(mergeJobs(jobs, [incoming]));
  }
  const id = existing ? existing.id : incoming.id;
  await set('lastPosting', { jobId: id, title: incoming.title, company: incoming.company, description: description || '' });
  await updateBadge();
  return { ok: true, updated: !!existing, id };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    try {
      if (msg.type === 'saveJob') return reply(await serial(() => saveJob(msg.job, msg.description)));
      if (msg.type === 'openMatcher') {
        // Don't add the job to the tracker just for matching; link to it only if already saved.
        const jobs = await loadJobs();
        const saved = jobs.find(j => msg.job.link && j.link === msg.job.link);
        await set('lastPosting', { jobId: saved?.id || '', title: msg.job.title, company: msg.job.company, description: msg.description || '' });
        await chrome.tabs.create({ url: chrome.runtime.getURL('pages/matcher.html') });
        return reply({ ok: true });
      }
      if (msg.type === 'openOptions') { await chrome.runtime.openOptionsPage(); return reply({ ok: true }); }
      if (msg.type === 'refreshBadge') { await updateBadge(); return reply({ ok: true }); }
      reply({ ok: false, error: 'unknown message' });
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true; // async reply
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await updateBadge();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(updateBadge);
