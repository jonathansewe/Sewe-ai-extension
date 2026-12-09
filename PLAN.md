# SEWE AI Extension · Build plan

Status (Dec 9, 2026): v2.1.0 in review: one tracker (milestone S below), 50/50 checks pass. v2.0.1 shipped (fixes unreadable toast text on light pages). M4 assets ready: privacy policy page, STORE.md, screenshots, `scripts/package.sh`. Save job (LinkedIn, Handshake), autofill (Greenhouse, Lever, Workday), popup, CSV, AI matcher. 34/34 checks pass in `tests/e2e.py` on sample pages. **Not yet verified on real sites or with a real API key.**

Rules for every milestone:
- Never auto-submit an application. Fill only.
- Every change ships with new or updated checks in `tests/e2e.py`, and all checks must pass before pushing.
- Never put Claude session links (`claude.ai/code/session_...`) in commits, PRs or files. This repo is public.
- Bump `version` in `manifest.json` and add a line to the README roadmap for each release.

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

## M2 · v2.2 Resume upload + more ATS (Claude Code)
- Options page: store one resume PDF (≤ 5 MB) in `chrome.storage.local`. Add the `unlimitedStorage` permission if needed.
- Autofill attaches it to the resume `<input type="file">` using `DataTransfer`, and only when that input is empty.
- Add Ashby (`jobs.ashbyhq.com`) and SmartRecruiters (`jobs.smartrecruiters.com`) to the matches and rules.
- Per-site field counter in the toast ("Filled 9 of 12 fields").

Done when: tests cover the file attach and both new sites.

## M3 · v2.3 Gmail response matching (Claude Code, needs Jonathan for Google setup)
- Jonathan: create a Google Cloud project, enable the Gmail API, create a Chrome extension OAuth client ID, scope `gmail.readonly`.
- Extension: use `chrome.identity.getAuthToken` and search recent mail from each tracked company's domain or name.
- Claude classifies each email (rejection, interview request, offer, other) and suggests a stage change. The user confirms the change; it never moves a stage silently.

Done when: tests with mocked Gmail responses pass, and the stage change works only after the user confirms.

## M4 · v3.0 Chrome Web Store (Jonathan + Claude Code)
- Jonathan: register a Chrome Web Store developer account (one-time $5 fee).
- Claude Code: add a privacy policy page at `jonathansewe.com/sewe-ai/privacy.html`, 1280×800 screenshots, a store description and a release ZIP script.
- Update the homepage card link to point to the store listing.

Done when: the listing is submitted for review.
