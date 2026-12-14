# SEWE AI · Chrome extension (v2.5.1)

Save jobs from any job site in one click, autofill application forms from your profile, and score any posting against your resume with Claude.

It's the browser half of the [SEWE AI web app](https://jonathansewe.com/sewe-ai/). **The web app is your one tracker.** Jobs you save with the extension go straight into it. Edit stages and notes, export CSV and see the dashboard there.

**You always submit.** SEWE AI fills fields and outlines them in gold. It never clicks Submit, Next or any other button, and never ticks a checkbox (certifications such as "I certify this is true" must be yours). You check every field, upload your resume and send the application yourself.

## Features

| Where | What |
|---|---|
| LinkedIn job pages, Handshake | **Save job** reads the title, company, location, pay, link and date (stage: Saved) and adds it to your tracker. If the tracker is open in a tab, it appears there at once. If not, it waits and arrives the next time you open the tracker. Saving the same posting twice still gives one row, and the stage you set in the tracker is kept. |
| Greenhouse, Lever, Workday | **Autofill** fills empty fields from your profile: name, email, phone, address, links, school, current company, work authorization and sponsorship dropdowns, and long-answer questions that match your saved answers. Fields that already have a value are left as they are. On Workday, click it again on each step. |
| **Any website** | Click the SEWE AI toolbar icon, then **Save this job** or **Autofill this page** (shortcuts: **Alt+Shift+S** and **Alt+Shift+F**; change them at `chrome://extensions/shortcuts`). Save reads the posting's structured data (schema.org JobPosting, which most job pages include for Google Jobs) or the page title. Autofill reads the standard `autocomplete` attributes, labels and fields inside shadow DOM, fills forms embedded from Greenhouse, Lever, Workday and the other sites below, then tells you "Filled X of Y empty fields" and lists the **required fields it left for you**. Chrome gives SEWE AI access to a page only when you click the icon or press a shortcut there, and only until you leave that page. |
| Ashby, SmartRecruiters, Workable, Jobvite, iCIMS | The panel appears by itself, like on Greenhouse, Lever and Workday. |
| Any supported page | **Match with AI** opens the matcher with the job description already pasted in. |
| Toolbar popup | A read-only look at your tracker plus jobs still waiting to sync, and **Open tracker**. The badge shows how many applications are still active. |
| Matcher | Gives a 0–100 match score, a verdict, strengths, gaps ranked by severity, missing keywords, answers to the application questions and a cover letter. **Save score to job notes** adds the result to that job's notes in the tracker. |

## Install (Windows, Chrome)

1. Download this repo. On GitHub: **Code → Download ZIP**, then right-click the ZIP → **Extract All**. With Git: `git clone https://github.com/jonathansewe/sewe-ai-extension.git`.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder (the one with `manifest.json` in it).
5. Pin SEWE AI: puzzle-piece icon → pin.
6. The Profile page opens by itself. Fill it in, paste your resume as plain text, add an Anthropic API key, then click **Save profile**.
7. Open https://jonathansewe.com/sewe-ai/ once in the same Chrome profile. The tracker shows **Chrome extension connected**.

**Upgrading from v2.0.x:** jobs you saved in the old popup are moved into the web app tracker the first time you open it after the update, then removed from the extension.

To update later: pull or download again, then click the ↻ reload icon on the SEWE AI card in `chrome://extensions`.

Chrome on a phone can't run extensions. You need a computer.

## Privacy and the API key

- Your profile, settings, jobs waiting to sync and a read-only copy of the tracker list are stored in `chrome.storage.local`, on this computer only.
- Jobs reach the tracker inside your browser: a content script on `jonathansewe.com/sewe-ai/` hands them to the open page with `window.postMessage`. There's no server. Both sides accept messages only from the same window and origin, and the site forbids other sites from framing the tracker.
- The only network call is the matcher's request to `api.anthropic.com`. The manifest allows the extension's pages to connect to that one host and nothing else.
- Make a **separate API key with a monthly spend limit** in the Anthropic Console. Haiku 5.5 costs roughly 1/40th as much as Opus 5.5 per analysis.
- Content scripts run only on the job sites listed in `manifest.json`.

## How it works

```
manifest.json        MV3 manifest: permissions, which sites get the panel
background.js        service worker; the only writer of the outbox (saves from many tabs can't overwrite each other)
content/bridge.js    runs on the tracker page only; delivers the outbox and reports back (protocol v1, see PLAN.md)
content/scrape.js    reads job data: JSON-LD JobPosting → site selectors → page heuristics
content/autofill.js  matches each field's label/name/aria text to a profile key and fills it the way React expects
content/panel.js     the floating Save / Match / Autofill panel (Shadow DOM so site CSS can't break it)
lib/store.js         storage keys and link matching (same rule as the web app)
lib/ai.js            Claude call with a JSON schema for structured output (shared with the web app)
vendor/              official Anthropic TypeScript SDK, pre-bundled
pages/               popup, profile (options) and matcher pages
tests/e2e.py         headless Chrome test against saved sample pages
```

Selectors break when sites change their HTML. LinkedIn changes often. If **Save job** gets a field wrong, fix it in the popup and open an issue with the page URL.

## Test

```bash
pip install playwright
git clone https://github.com/jonathansewe/jonathansewe.com ../jonathansewe.com   # the web app the extension syncs into
python3 tests/e2e.py          # CHROME=/path/to/chrome and SEWE_WEBAPP=/path/to/jonathansewe.com if they aren't the defaults
```

The test loads the unpacked extension into headless Chrome and drives it on sample LinkedIn, Handshake, Greenhouse, Lever, Workday and Ashby pages, an unknown careers site, a careers page that embeds a Greenhouse form in an iframe, and a site it has no access to, and on the real web app files served at `https://jonathansewe.com/sewe-ai/`. Real sites are never contacted, and the Claude API is replaced with a fake stream. It checks scraping, de-duplication, the badge, delivery into the tracker (closed, then open, then live), stage edits made in the tracker being kept, the v2.0.x upgrade, autofill (including "Company name" not getting your own name, dropdowns, saved answers, prefilled fields left alone, the form never submitted, and Workday fields that load late), the read-only popup, save and autofill on any site from the popup (never submitting, never ticking the certification box, naming the required fields left), the manifest having no all-sites permission, the matcher, saving the score into the tracker and an invalid key.

## Release

`bash scripts/package.sh` builds `dist/sewe-ai-<version>.zip` for the Chrome Web Store. Store copy, privacy answers and the checklist are in [STORE.md](STORE.md). Screenshots: `python3 store/screenshots.py`. Privacy policy: https://jonathansewe.com/sewe-ai/privacy.html

## Roadmap

- **v2.1** ✅ One tracker: saved jobs sync into the web app.
- **v2.2** ✅ Any site: save and autofill on any job page from the toolbar or a shortcut; Ashby, SmartRecruiters, Workable, Jobvite and iCIMS; "Filled X of Y" and the list of required fields left for you.
- **v2.3** ✅ Job grading: "Grade this job" in the popup scores any posting A to F against your resume, profile and a new "What I want" box. Hard blockers (visa, location, pay floor) cap the score. Uses the cheapest model by default; grades are cached so the same posting never costs twice.
- **v2.4** ✅ Model choice per AI step: Profile has one model setting for the matcher and one for grading (grading defaults to the cheapest). Unknown or stale values fall back to the step default. Changing a model regrades.
- **v2.5** ✅ Job search: add companies by pasting their Greenhouse, Lever or Ashby careers link, filter by title and location, then save or grade results. Reads each company's official public job feed, only when you click Search. No LinkedIn or Handshake scraping.
- **v2.5.1** ✅ Fixes from testing on real Greenhouse and Lever pages: Save now reads company and location on the current Greenhouse layout; Autofill no longer types into dropdown text boxes (it had put your phone number in the Country box and "United States" in work-authorization questions) and leaves them listed as still needed; "Name pronunciation" no longer gets your full name; the "still needed" list names questions by their text and lists a checkbox question once.
- **v2.3** Job grading: score each saved job against your resume and profile, with reasons.
- **v2.4** Choose the Claude model for each AI step (grading, answers, cover letters) with the expected cost.
- **v2.5** Job search: suggest matching postings to save.
- **v2.6** Fill resume uploads from a stored PDF.
- **v2.7** Match emails to jobs: suggest stage changes when an employer replies (you confirm each one).
- **v3** Chrome Web Store listing.
