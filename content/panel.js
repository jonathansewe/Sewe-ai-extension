// Floating SEWE AI panel on supported job sites. Buttons: Save job, Match with AI, Autofill (forms only).
(() => {
  if (window.top !== window && !/greenhouse|lever|workday/.test(location.hostname)) return;
  if (document.getElementById('sewe-ai-host')) return;

  const isForm = () => /greenhouse\.io|lever\.co|myworkday/.test(location.hostname)
    && document.querySelectorAll('input[type="email"], input[name*="email" i], input[autocomplete="email"], input[data-automation-id*="email" i], input[name*="name" i]').length > 0;

  const host = document.createElement('div');
  host.id = 'sewe-ai-host';
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    .p{font:13px/1.4 system-ui,sans-serif;background:#15171B;color:#E9EAEC;border:1px solid #262A30;border-radius:12px;padding:8px;display:flex;gap:6px;align-items:center;box-shadow:0 8px 24px rgba(0,0,0,.35)}
    .logo{width:26px;height:26px;border-radius:7px;background:#CBA24C;color:#0B0C0E;display:grid;place-items:center;font-weight:700;font-size:10px;cursor:pointer}
    button{font:inherit;background:#1B1E23;color:#E9EAEC;border:1px solid #262A30;border-radius:8px;padding:6px 10px;cursor:pointer}
    button:hover{border-color:#CBA24C}
    button.solid{background:#CBA24C;border-color:#CBA24C;color:#0B0C0E;font-weight:600}
    .toast{position:absolute;right:0;bottom:48px;background:#15171B;color:#E9EAEC;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);border:1px solid #CBA24C;border-radius:10px;padding:8px 12px;width:260px;display:none}
    .toast button{margin-top:6px;display:block}
    .min .b{display:none}
  </style>
  <div class="p" part="panel">
    <div class="logo" title="SEWE AI (click to minimize)">SA</div>
    <button class="b solid" id="save">Save job</button>
    <button class="b" id="match">Match with AI</button>
    <button class="b" id="fill" hidden>Autofill</button>
  </div>
  <div class="toast" id="toast" role="status"></div>`;
  (document.body || document.documentElement).appendChild(host);

  const $ = (id) => root.getElementById(id);
  let timer;
  function toast(msg, action) {
    const t = $('toast');
    t.textContent = msg;
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.addEventListener('click', action.run);
      t.append(b);
    }
    t.style.display = 'block';
    clearTimeout(timer);
    timer = setTimeout(() => { t.style.display = 'none'; }, action ? 8000 : 4500);
  }
  const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));

  root.querySelector('.logo').addEventListener('click', () => root.querySelector('.p').classList.toggle('min'));

  $('save').addEventListener('click', async () => {
    const { job, description } = window.SEWE_SCRAPE.scrapeJob();
    const res = await send({ type: 'saveJob', job, description });
    if (!res?.ok) return toast('Could not save: ' + (res?.error || 'unknown error'));
    const what = [job.title || 'Untitled role', job.company].filter(Boolean).join(' @ ');
    if (res.trackerOpen) toast('Added to your tracker: ' + what + '.');
    else toast('Saved: ' + what + '. It goes into your SEWE AI tracker the next time you open it.',
      { label: 'Open tracker', run: () => send({ type: 'openTracker' }) });
  });

  $('match').addEventListener('click', async () => {
    const { job, description } = window.SEWE_SCRAPE.scrapeJob();
    await send({ type: 'openMatcher', job, description });
  });

  $('fill').addEventListener('click', async () => {
    const { profile } = await chrome.storage.local.get('profile');
    if (!profile || !profile.email) {
      toast('Set up your profile first (popup → Profile).');
      await send({ type: 'openOptions' });
      return;
    }
    const r = window.SEWE_AUTOFILL.fill(profile);
    toast(r.filled
      ? `Filled ${r.filled} field${r.filled > 1 ? 's' : ''} (gold outline). Upload your resume, review everything, then click Submit yourself.`
      : 'No empty fields matched your profile on this step.');
  });

  // Workday and LinkedIn are single-page apps: forms appear after load, so keep checking.
  const refresh = () => { $('fill').hidden = !isForm(); };
  refresh();
  new MutationObserver(() => { clearTimeout(refresh.t); refresh.t = setTimeout(refresh, 400); })
    .observe(document.documentElement, { childList: true, subtree: true });
})();
