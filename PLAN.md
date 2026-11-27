# SEWE AI Extension · Build plan

Status (Nov 27, 2026): v2.0.1 shipped (fixes unreadable toast text on light pages). M4 assets ready: privacy policy page, STORE.md, screenshots, `scripts/package.sh`. Save job (LinkedIn, Handshake), autofill (Greenhouse, Lever, Workday), popup, CSV, AI matcher. 34/34 checks pass in `tests/e2e.py` on sample pages. **Not yet verified on real sites or with a real API key.**

Rules for every milestone:
- Never auto-submit an application. Fill only.
- Every change ships with new or updated checks in `tests/e2e.py`, and all checks must pass before pushing.
- Never put Claude session links (`claude.ai/code/session_...`) in commits, PRs or files. This repo is public.
- Bump `version` in `manifest.json` and add a line to the README roadmap for each release.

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

## M2 · v2.1 Resume upload + more ATS (Claude Code)
- Options page: store one resume PDF (≤ 5 MB) in `chrome.storage.local`. Add the `unlimitedStorage` permission if needed.
- Autofill attaches it to the resume `<input type="file">` using `DataTransfer`, and only when that input is empty.
- Add Ashby (`jobs.ashbyhq.com`) and SmartRecruiters (`jobs.smartrecruiters.com`) to the matches and rules.
- Per-site field counter in the toast ("Filled 9 of 12 fields").

Done when: tests cover the file attach and both new sites.

## M3 · v2.2 Gmail response matching (Claude Code, needs Jonathan for Google setup)
- Jonathan: create a Google Cloud project, enable the Gmail API, create a Chrome extension OAuth client ID, scope `gmail.readonly`.
- Extension: use `chrome.identity.getAuthToken` and search recent mail from each tracked company's domain or name.
- Claude classifies each email (rejection, interview request, offer, other) and suggests a stage change. The user confirms the change; it never moves a stage silently.

Done when: tests with mocked Gmail responses pass, and the stage change works only after the user confirms.

## M4 · v3.0 Chrome Web Store (Jonathan + Claude Code)
- Jonathan: register a Chrome Web Store developer account (one-time $5 fee).
- Claude Code: add a privacy policy page at `jonathansewe.com/sewe-ai/privacy.html`, 1280×800 screenshots, a store description and a release ZIP script.
- Update the homepage card link to point to the store listing.

Done when: the listing is submitted for review.
