import { get, set } from '../lib/store.js';

const $ = (id) => document.getElementById(id);
const PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'state', 'zip', 'country',
  'linkedin', 'github', 'website', 'school', 'degree', 'major', 'gradDate', 'currentCompany', 'currentTitle',
  'workAuth', 'sponsorship', 'pronouns', 'preferences'];

function answerRow(a = { keywords: '', answer: '' }) {
  const row = document.createElement('div');
  row.className = 'grid answer';
  row.style.marginBottom = '10px';
  row.innerHTML = `
    <div class="full row"><input class="kw" placeholder="Keywords, comma separated (e.g. why, company)" style="flex:1"><button type="button" class="btn small del">Remove</button></div>
    <div class="full"><textarea class="ans" placeholder="Your answer"></textarea></div>`;
  row.querySelector('.kw').value = a.keywords;
  row.querySelector('.ans').value = a.answer;
  row.querySelector('.del').addEventListener('click', () => row.remove());
  $('answers').append(row);
}

$('addAnswer').addEventListener('click', () => answerRow());

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const profile = {};
  for (const f of PROFILE_FIELDS) profile[f] = $(f).value.trim();
  profile.answers = [...document.querySelectorAll('.answer')]
    .map(r => ({ keywords: r.querySelector('.kw').value.trim(), answer: r.querySelector('.ans').value.trim() }))
    .filter(a => a.keywords && a.answer);
  await set('profile', profile);
  await set('resume', $('resume').value);
  await set('apiKey', $('apiKey').value.trim());
  await set('model', $('model').value);
  $('status').textContent = 'Saved ✓';
  $('status').className = 'ok';
  setTimeout(() => { $('status').textContent = ''; }, 2500);
});

const profile = await get('profile', {});
for (const f of PROFILE_FIELDS) $(f).value = profile[f] || '';
const answers = profile.answers?.length ? profile.answers : [
  { keywords: 'why, company', answer: '' },
  { keywords: 'tell us about yourself', answer: '' },
];
answers.forEach(answerRow);
$('resume').value = await get('resume', '');
$('apiKey').value = await get('apiKey', '');
$('model').value = await get('model', 'claude-opus-5-5');
