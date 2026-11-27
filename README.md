# SEWE AI · Chrome extension (v2.0)

Save jobs from LinkedIn and Handshake in one click, autofill application forms on Greenhouse, Lever and Workday from your profile, and score any posting against your resume with Claude.

It's the browser version of the [SEWE AI web app](https://jonathansewe.com/sewe-ai/). Both use the same CSV format, so you can export from one and import into the other (use the web app for the dashboard charts).

**You always submit.** SEWE AI fills fields and outlines them in gold. It never clicks Submit. You check every field, upload your resume and send the application yourself.

## Features

| Where | What |
|---|---|
| LinkedIn job pages, Handshake | **Save job** reads the title, company, location, pay, link and date. If you save the same posting twice, you still get one row. |
| Greenhouse, Lever, Workday | **Autofill** fills empty fields from your profile: name, email, phone, address, links, school, current company, work authorization and sponsorship dropdowns, and long-answer questions that match your saved answers. Fields that already have a value are left as they are. On Workday, click it again on each step. |
| Any supported page | **Match with AI** opens the matcher with the job description already pasted in. |
| Toolbar popup | Your saved jobs: search, filter, change stage, delete, export or import CSV. The badge shows how many applications are still active. |
| Matcher | Gives a 0–100 match score, a verdict, strengths, gaps ranked by severity, missing keywords, answers to the application questions and a cover letter. **Save score to job notes** writes the result onto the saved job. |

## Install (Windows, Chrome)

1. Download this repo. On GitHub: **Code → Download ZIP**, then right-click the ZIP → **Extract All**. With Git: `git clone https://github.com/jonathansewe/sewe-ai-extension.git`.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder (the one with `manifest.json` in it).
5. Pin SEWE AI: puzzle-piece icon → pin.
6. The Profile page opens by itself. Fill it in, paste your resume as plain text, add an Anthropic API key, then click **Save profile**.

To update later: pull or download again, then click the ↻ reload icon on the SEWE AI card in `chrome://extensions`.

Chrome on a phone can't run extensions. You need a computer.

## Privacy and the API key

- Everything is stored in `chrome.storage.local`, on this computer only. Nothing is synced or sent anywhere else.
- The only network call is the matcher's request to `api.anthropic.com`. The manifest allows the extension's pages to connect to that one host and nothing else.
- Make a **separate API key with a monthly spend limit** in the Anthropic Console. Haiku 5.5 costs roughly 1/40th as much as Opus 5.5 per analysis.
- Content scripts run only on the job sites listed in `manifest.json`.

## How it works

```
manifest.json        MV3 manifest: permissions, which sites get the panel
background.js        service worker; the only writer of the job list (saves from many tabs can't overwrite each other)
content/scrape.js    reads job data: JSON-LD JobPosting → site selectors → page heuristics
content/autofill.js  matches each field's label/name/aria text to a profile key and fills it the way React expects
content/panel.js     the floating Save / Match / Autofill panel (Shadow DOM so site CSS can't break it)
lib/store.js         storage + CSV import/export (same format as the web app)
lib/ai.js            Claude call with a JSON schema for structured output (shared with the web app)
vendor/              official Anthropic TypeScript SDK, pre-bundled
pages/               popup, profile (options) and matcher pages
tests/e2e.py         headless Chrome test against saved sample pages
```

Selectors break when sites change their HTML. LinkedIn changes often. If **Save job** gets a field wrong, fix it in the popup and open an issue with the page URL.

## Test

```bash
pip install playwright
python3 tests/e2e.py
```

The test loads the unpacked extension into headless Chrome and drives it on sample LinkedIn, Greenhouse, Lever and Workday pages. Real sites are never contacted, and the Claude API is replaced with a fake stream. It checks scraping, de-duplication, the badge, autofill (including "Company name" not getting your own name, dropdowns, saved answers, prefilled fields left alone, the form never submitted, and Workday fields that load late), the popup, CSV export and import, the matcher, saving the score and an invalid key.

## Release

`bash scripts/package.sh` builds `dist/sewe-ai-<version>.zip` for the Chrome Web Store. Store copy, privacy answers and the checklist are in [STORE.md](STORE.md). Screenshots: `python3 store/screenshots.py`. Privacy policy: https://jonathansewe.com/sewe-ai/privacy.html

## Roadmap

- **v2.1** Fill resume uploads from a stored PDF. Add Ashby and SmartRecruiters forms.
- **v2.2** Match emails to jobs: connect Gmail and move stages automatically when an employer replies.
- **v2.3** Plug-ins for other AI tools. Sync with the web app.
- **v3** Chrome Web Store listing.
