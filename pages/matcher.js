import { get, loadJobs, saveJobs } from '../lib/store.js';

const $ = (id) => document.getElementById(id);
let controller = null;
let last = null;

const posting = await get('lastPosting', null);
if (posting) {
  $('jd').value = posting.description || '';
  $('who').textContent = [posting.title, posting.company].filter(Boolean).join(' @ ') || 'Job from your last page';
}
const [apiKey, resume] = [await get('apiKey', ''), await get('resume', '')];
$('setup').hidden = !!(apiKey && resume);

function li(text, cls) { const n = document.createElement('li'); n.textContent = text; if (cls) n.className = cls; return n; }
function copyBtn(text) {
  const b = document.createElement('button');
  b.className = 'btn small';
  b.textContent = 'Copy';
  b.addEventListener('click', async () => { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); });
  return b;
}

function show({ result, usage, servedBy }) {
  last = result;
  $('out').hidden = false;
  $('score').textContent = result.match_score;
  $('verdict').textContent = result.verdict;
  $('strengths').replaceChildren(...result.strengths.map(s => li(s)));
  $('gaps').replaceChildren(...result.gaps.map(g => li(`[${g.severity}] ${g.requirement}: ${g.suggestion}`, 'sev-' + g.severity)));
  $('keywords').textContent = result.missing_keywords.join(', ') || 'None';
  $('answers').replaceChildren(...result.answers.map(a => {
    const d = document.createElement('div');
    d.className = 'a';
    const q = document.createElement('b'); q.textContent = a.question;
    const p = document.createElement('pre'); p.textContent = a.answer;
    d.append(q, p, copyBtn(a.answer));
    return d;
  }));
  $('cover').textContent = result.cover_letter;
  $('saveScore').hidden = !posting?.jobId;
  $('meta').textContent = `${servedBy} · ${usage.input_tokens + usage.output_tokens} tokens`;
}

$('run').addEventListener('click', async () => {
  const key = await get('apiKey', '');
  const res = await get('resume', '');
  if (!key || !res) { $('setup').hidden = false; return; }
  const jd = $('jd').value.trim();
  if (jd.length < 80) { $('status').textContent = 'Paste the full job description first.'; return; }
  const questions = $('questions').value.split('\n').map(s => s.trim()).filter(Boolean);
  controller = new AbortController();
  $('run').disabled = true; $('stop').hidden = false;
  $('status').className = 'hint';
  $('status').textContent = 'Analyzing…';
  try {
    const { analyzeMatch } = await import('../lib/ai.js');
    const out = await analyzeMatch({
      apiKey: key, model: await get('model', 'claude-opus-5-5'), jobDescription: jd, resume: res, questions,
      signal: controller.signal,
      onProgress: (n) => { $('status').textContent = `Analyzing… ${n.toLocaleString()} characters`; },
    });
    show(out);
    $('status').textContent = 'Done.';
  } catch (e) {
    $('status').className = 'err';
    const status = e?.status;
    $('status').textContent = status === 401 ? 'Invalid API key. Check it in Profile.'
      : controller.signal.aborted ? 'Stopped.'
      : 'Error: ' + (e?.message || e);
  } finally {
    $('run').disabled = false; $('stop').hidden = true; controller = null;
  }
});

$('stop').addEventListener('click', () => controller?.abort());
$('copyCover').addEventListener('click', async () => { await navigator.clipboard.writeText($('cover').textContent); $('copyCover').textContent = 'Copied'; });

$('saveScore').addEventListener('click', async () => {
  const jobs = await loadJobs();
  const j = jobs.find(x => x.id === posting.jobId);
  if (!j || !last) return;
  const line = `AI match ${last.match_score}/100 (${new Date().toISOString().slice(0, 10)}): ${last.verdict}`;
  j.notes = j.notes ? j.notes + '\n' + line : line;
  j.updatedAt = new Date().toISOString();
  await saveJobs(jobs);
  $('saveScore').textContent = 'Saved ✓';
  $('saveScore').disabled = true;
});
