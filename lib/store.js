// Extension storage helpers. Jobs, CSV and the dashboard live in the SEWE AI web app (jonathansewe.com/sewe-ai).

export const STAGES = ['Saved', 'Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Withdrawn'];
export const FIELDS = ['id', 'company', 'title', 'link', 'site', 'location', 'pay', 'date', 'stage', 'notes', 'createdAt', 'updatedAt'];

// Extension storage: chrome.storage.local (shared by popup, options, matcher, background, content scripts).
// The job tracker itself lives in the web app (jonathansewe.com/sewe-ai). The extension keeps only:
//   outbox  changes waiting to be handed to the web app ([{id, type:'upsert'|'note', ...}])
//   mirror  a read-only copy of the tracker the web app sent back ({jobs, syncedAt}), for the popup and badge
//   grades  cached job grades by posting link ({[linkKey]: {score, grade, ..., at, sig}}), newest 300 kept
//   jobs    v2.0.x's own job list: read once, moved into the outbox, then deleted
const KEY = { jobs: 'jobs', outbox: 'outbox', mirror: 'mirror', profile: 'profile', apiKey: 'apiKey', resume: 'resume', model: 'model', gradeModel: 'gradeModel', companies: 'companies', searchFilter: 'searchFilter', lastPosting: 'lastPosting', grades: 'grades' };

export const TRACKER_URL = 'https://jonathansewe.com/sewe-ai/';
export const ACTIVE = (j) => !['Rejected', 'Withdrawn'].includes(j.stage);

// Same posting, same key: lowercase host, no #fragment, no trailing slash. Must match linkKey in the web app's store.js.
export function linkKey(link) {
  try {
    const u = new URL(link);
    if (!/^https?:$/.test(u.protocol)) return '';
    return (u.protocol + '//' + u.host.toLowerCase() + u.pathname.replace(/\/+$/, '') + u.search);
  } catch { return ''; }
}

export async function get(name, fallback = null) {
  try { const r = await chrome.storage.local.get(KEY[name]); return r[KEY[name]] ?? fallback; } catch { return fallback; }
}
export async function set(name, value) {
  try { await chrome.storage.local.set({ [KEY[name]]: value }); return true; } catch { return false; }
}
export async function remove(name) {
  try { await chrome.storage.local.remove(KEY[name]); } catch { /* ignore */ }
}

export function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
}

export function normalizeJob(raw) {
  const j = {};
  for (const f of FIELDS) j[f] = raw[f] == null ? '' : String(raw[f]).trim();
  if (!j.id) j.id = uid();
  if (!STAGES.includes(j.stage)) {
    const match = STAGES.find(s => s.toLowerCase() === j.stage.toLowerCase());
    j.stage = match || (j.stage ? j.stage : 'Applied');
    if (!STAGES.includes(j.stage)) j.stage = 'Applied';
  }
  const now = new Date().toISOString();
  if (!j.createdAt) j.createdAt = now;
  if (!j.updatedAt) j.updatedAt = j.createdAt;
  return j;
}

// ---- Model choice per AI step ----
// Each step has its own model so cheap steps don't pay for the best one. Only these ids are accepted, so a
// stale or hand-edited value can never be sent to the API.
export const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest, fast)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best, most expensive)' },
];
export const STEPS = {
  match: { store: 'model', default: 'claude-opus-5-5', label: 'AI Matcher (analysis, answers, cover letter)' },
  grade: { store: 'gradeModel', default: 'claude-haiku-5-5', label: 'Job grading' },
};
export async function modelFor(step) {
  const s = STEPS[step];
  const v = await get(s.store, '');
  return MODELS.some(m => m.id === v) ? v : s.default;
}
