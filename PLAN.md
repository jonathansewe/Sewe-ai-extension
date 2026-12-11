# SEWE AI Extension · Build plan

Status (Dec 9, 2026): v2.1.0 merged (one tracker, milestone S). F1 (v2.2.0, any site) in review (PR #2). F2 (v2.3.0, job grading) in review, stacked on F1. F3 (v2.4.0, model choice) in review, stacked on F2. F4 (v2.5.0, job search) in review, stacked on F3. Next: features F1–F5 below, built in order, one pull request each. Jonathan approved the order on Dec 9. **Not yet verified on real sites or with a real API key** (see M0).

Rules for every milestone:
- Never auto-submit an application. Fill only.
- Every change ships with new or updated checks in `tests/e2e.py`, and all checks must pass before pushing.
- Never put Claude session links (`claude.ai/code/session_...`) in commits, PRs or files. This repo is public.
- Bump `version` in `manifest.json` and add a line to the README roadmap for each release.

---

## F1 · v2.2.0 Save and autofill on any job site (Claude Code)

**Why:** v2.1 only ran on LinkedIn, Handshake, Greenhouse, Lever and Workday, because that was the v1 spec. That was a choice, not a technical limit. Jobs are posted everywhere.

**How:**
- Clicking the toolbar icon opens the popup with a **This page** section: **Save this job** and **Autofill this page**. Shortcuts: Alt+Shift+S saves, Alt+Shift+F fills.
- Both use Chrome's `activeTab` + `scripting` permissions. The click (or shortcut) gives the extension access to that one tab until it navigates away. There is no "read and change all your data on all websites" permission, so no scary install warning and no code running on every site you visit.
- After a run, the on-page panel appears on that page so results show as a toast.
- The panel also appears on its own on more applicant tracking systems: Ashby, SmartRecruiters, Workable, Jobvite and iCIMS.
- Autofill is better on unknown forms:
  - It reads the standard `autocomplete` attribute first (given-name, email, tel, postal-code and so on).
  - It looks inside open shadow DOM, which some ATS forms use.
  - It reports "Filled X of Y empty fields" and names the required fields it left empty, so the review is quick.
- **Submitting stays manual.** The extension never clicks Submit, Next or any button, and never ticks checkboxes or radio buttons. Certification boxes ("I certify this is true") must be ticked by you.

**Not in F1:** one-tap approval of a batch of applications. Each application still needs its own Submit click on its own page, so a batch screen would save little. Revisit after M0 shows how long real reviews take.

Checks in `tests/e2e.py`, written before the code. Generic sites are served from new fixtures. Tests load a copy of the extension with one extra host permission (`careers.example.com`), standing in for the access Chrome grants on a click, because a headless test can't click the toolbar.
1. The real `manifest.json` has `activeTab` and `scripting`, and no `<all_urls>`, `*://*/*` or `http*://*/*` host permission.
2. On an unknown careers site (`careers.example.com`), the popup's **Autofill this page** fills name, email, phone, city and postal code. It uses `autocomplete` attributes and labels, the form is not submitted, and the certification checkbox stays unticked.
3. The result says "Filled X of Y" and names the required field it could not fill.
4. A field inside an open shadow root is filled.
5. The popup's **Save this job** on that site queues an upsert with the title and company from its JSON-LD, and the site is set to the host name.
6. On a site with no access (`jobs.other-example.org`), the popup shows a clear "click the SEWE AI icon on that page first" message instead of failing silently.
7. The panel appears by itself on an Ashby fixture, and Autofill fills it.
8. All earlier checks still pass.

---

## F4 · v2.5.0 Job search over public company boards (Claude Code)

**Decision (Jonathan, Dec 11):** build company job boards now. LinkedIn and Handshake: only what their terms allow, which means saving a job while you browse. No scraping, no background fetching.

**How:** **Job search** page (popup button). You paste a company's careers link; it is recognised as Greenhouse, Lever or Ashby and stored as `{ats, slug}`. **Search** (one click, nothing runs in the background) fetches each company's official public JSON feed, filters by title include / exclude and location, shows newest first, and offers **Save** (to the tracker) and **Grade** per job, plus **Grade shown jobs** (capped at 10 per click, since each call costs money). Already-tracked jobs show "In tracker".
- New host permissions, exact hosts only: `boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`. Extension-page CSP `connect-src` lists the same hosts.
- Only `https` board links; jobs without an https link or with `isListed: false` are dropped; job HTML is converted to text with `DOMParser` and never rendered.
- Nothing from your profile is sent to the boards. Requests carry no cookies and no referrer.

**Adding more boards later** (one parser + one host each): SmartRecruiters, Workable, Recruitee, BambooHR, all with public posting feeds. Verify each feed's current terms before building. Sites with an official API that needs a key (USAJobs, Adzuna) need a key field in Profile.

**Never:** LinkedIn or Indeed search pages, Handshake pages, anything behind a login, or any background polling.

---

## F3 · v2.4.0 Model choice per AI step (Claude Code)

**Why:** one global model means grading 50 postings costs as much per call as writing one cover letter. Short scoring tasks don't need the best model.

**How:** `STEPS` in `lib/store.js` lists each AI step with its storage key and default; `modelFor(step)` returns the saved choice only if it is one of the three known model ids, otherwise the step default. Profile shows one select per step. Matcher default stays Opus 5.5; grading default stays Haiku 5.5. The grade cache key includes the model, so changing it regrades. Later steps (job search, outreach drafting) add one line to `STEPS`.

---

## F2 · v2.3.0 Job grading (Claude Code)

**Why:** saving and filling are cheap; the expensive part is deciding which jobs deserve an application. A grade tells you in one glance, before you spend 20 minutes.

**How:** popup **Grade this job** on any job page. One small Claude call (default model: Haiku 5.5, short structured answer) scores the posting 0-100 against your resume, a few profile facts (education, graduation date, current role, home location, work authorization, sponsorship) and a new **What I want** box in Profile. Result: letter A-F, apply / tailor / skip, one-line reason, up to 3 matches, up to 3 concerns, and **blockers**. A blocker (visa mismatch, required location, clearance or licence, pay under your floor) caps the score at 45 and forces "skip", so a perfect skills match you cannot legally take never shows as an A.
- Cached per posting link, keyed on the posting text, resume and preferences. Same inputs = no API call.
- Email, phone, street address and links are never sent for grading.
- Tracked or waiting-to-sync jobs get the grade as a note. Grades also show in the popup list.
- Cost control: posting text capped at 12,000 characters; answer capped at 1,200 tokens.
- Model choice per step arrives in F3; until then grading is fixed to Haiku 5.5.

---

## S · v2.1.0 One tracker: sync with the web app (Claude Code)

**Why:** the extension kept its own job list in `chrome.storage.local`, so there were two trackers that drifted apart. From now on the **web app at jonathansewe.com/sewe-ai is the only tracker**. The extension captures jobs and fills forms; it does not keep a second editable list.

**How:** no server. The extension queues changes in an `outbox`. A content script on `jonathansewe.com/sewe-ai/*` hands them to the open web app with `window.postMessage`, the web app applies them to its `localStorage` and sends back a read-only copy (`mirror`) for the popup and badge. Protocol v1:

| From → to | Message | Meaning |
|---|---|---|
| extension → app | `hello` | bridge loaded |
| app → extension | `ready` | app can take ops (sent on load and in reply to `hello`) |
| extension → app | `ops` | pending `upsert` (save a job) and `note` (append a line to a job's notes) ops, each with a unique `id` |
| app → extension | `applied` | ids of ops handled (so the outbox can drop them) + a snapshot of the tracker |
| app → extension | `jobs` | snapshot after any change made in the web app |

Both sides accept a message only from the same window and the `https://jonathansewe.com` origin, and only with the expected `source` tag. The app remembers applied op ids, so a re-sent op is never applied twice.

### S1 · Web app bridge (jonathansewe.com repo, PR)
Checks, written before the code:
1. `node --test 'sewe-ai/tests/*.test.mjs'`: `applyOps` adds a new job; an upsert for a link already tracked fills only blank fields and keeps stage, notes and date; `note` appends by id and by link; a repeated op id is not applied twice; malformed and unknown ops are dropped without throwing.
2. Browser: messages from another origin, or without the source tag, are ignored.
3. Browser: the web app shows "Chrome extension connected" and a toast with what was added; the page still has 0 CSP violations.

### S2 · Extension outbox + bridge (this repo, PR)
Checks in `tests/e2e.py` (the real web app files are loaded at `https://jonathansewe.com/sewe-ai/` from a local checkout):
1. Save on LinkedIn puts one `upsert` op in the outbox and no `jobs` list in extension storage.
2. Opening the tracker delivers it: the row is in the web app's `localStorage`, the outbox is empty, the mirror has the job.
3. Saving while the tracker tab is open shows up in the tracker without a reload.
4. Saving the same posting twice gives one row; a stage changed in the web app is kept.
5. A v2.0.x install's old `jobs` list is moved to the web app on update, then deleted.
6. Handshake: Save job scrapes title, company and location from a sample page.

### S3 · Popup + matcher read the mirror
Checks:
1. Popup lists tracker jobs plus "waiting to sync" items, has **Open tracker**, and has no stage, delete or CSV controls.
2. Matcher **Save score to job notes** queues a `note` op that lands in the web app job's notes.
3. Badge = active jobs in the tracker + new jobs still waiting to sync.

### S4 · Regression + docs
All earlier checks still pass (autofill, never submit, matcher, bad key). README, privacy policy and version updated.

---

## M0 · Verify on real sites (Jonathan, manual, ~30 min)
1. Install with **Load unpacked** (see README).
2. Save 3 real LinkedIn jobs and 1 Handshake job. Write down every field that comes out wrong.
3. Open 1 real Greenhouse, 1 Lever and 1 Workday application and click Autofill. Write down missed or wrong fields.
4. For each page that failed, save the page with **Ctrl+S → "Webpage, Complete"** and put the `.html` file in `tests/fixtures/real/` (remove your own personal data first).
5. Run one real AI match with a Haiku key that has a spend limit.

Done when: you have a list of failures plus real HTML fixtures.

## M1 · v2.0.1 Fix real-site failures (Claude Code)
- Add tests that load each `tests/fixtures/real/*.html` page and assert the expected values.
- Fix the selectors in `content/scrape.js` and the rules in `content/autofill.js` until those tests pass.
- If the real API call failed in M0, fix `lib/ai.js` (auth header, model ID, streaming).

Done when: every real fixture passes, and so do all existing checks.

## M2 · v2.6 Resume upload (Claude Code)
- Options page: store one resume PDF (≤ 5 MB) in `chrome.storage.local`. Add the `unlimitedStorage` permission if needed.
- Autofill attaches it to the resume `<input type="file">` using `DataTransfer`, and only when that input is empty.

Done when: tests cover the file attach.

## M3 · v2.7 Gmail response matching (Claude Code, needs Jonathan for Google setup)
- Jonathan: create a Google Cloud project, enable the Gmail API, create a Chrome extension OAuth client ID, scope `gmail.readonly`.
- Extension: use `chrome.identity.getAuthToken` and search recent mail from each tracked company's domain or name.
- Claude classifies each email (rejection, interview request, offer, other) and suggests a stage change. The user confirms the change; it never moves a stage silently.

Done when: tests with mocked Gmail responses pass, and the stage change works only after the user confirms.

## M4 · v3.0 Chrome Web Store (Jonathan + Claude Code)
- Jonathan: register a Chrome Web Store developer account (one-time $5 fee).
- Claude Code: add a privacy policy page at `jonathansewe.com/sewe-ai/privacy.html`, 1280×800 screenshots, a store description and a release ZIP script.
- Update the homepage card link to point to the store listing.

Done when: the listing is submitted for review.
