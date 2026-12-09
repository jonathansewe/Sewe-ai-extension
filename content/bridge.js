// Runs only on https://jonathansewe.com/sewe-ai/ (the SEWE AI web app, which is the job tracker).
// Hands queued changes from the extension's outbox to the page and reports the page's answer back
// to the service worker. Protocol v1, see PLAN.md. Everything stays inside this browser.
(() => {
  const ORIGIN = 'https://jonathansewe.com';
  const EXT = 'sewe-ai-extension';
  const APP = 'sewe-ai-app';
  const PROTOCOL = 1;
  if (location.origin !== ORIGIN || window.top !== window) return;

  let ready = false;
  const post = (type, extra = {}) => window.postMessage({ source: EXT, protocol: PROTOCOL, type, ...extra }, ORIGIN);
  const toWorker = (msg) => {
    try { chrome.runtime.sendMessage(msg, () => void chrome.runtime.lastError); } catch { /* extension reloaded: this tab needs a refresh */ }
  };

  async function flush() {
    if (!ready) return;
    let outbox = [];
    try { ({ outbox = [] } = await chrome.storage.local.get('outbox')); } catch { return; }
    if (outbox.length) post('ops', { ops: outbox });
    else post('sync'); // nothing to deliver: just refresh the extension's read-only copy
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== ORIGIN) return;
    const m = e.data;
    if (!m || typeof m !== 'object' || m.source !== APP || m.protocol !== PROTOCOL) return;
    if (m.type === 'ready') {
      if (!ready) { ready = true; flush(); }
    } else if (m.type === 'applied') {
      toWorker({ type: 'bridgeApplied', opIds: m.opIds, jobs: m.jobs });
    } else if (m.type === 'jobs') {
      toWorker({ type: 'mirror', jobs: m.jobs });
    }
  });

  // A job saved in another tab while this tracker is open: deliver it right away.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.outbox && (changes.outbox.newValue || []).length) flush();
  });

  post('hello');
})();
