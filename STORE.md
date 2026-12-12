# Chrome Web Store listing · SEWE AI

Copy these fields into the Chrome Web Store Developer Dashboard. Limits are noted in brackets.

## Name [45 chars]
SEWE AI: Job Application Tracker & Autofill

## Summary [132 chars]
Save jobs from any job site, autofill application forms from your profile, and match postings to your resume with Claude.

## Category
Workflow & Planning (alternative: Tools)

## Language
English (United States)

## Description
SEWE AI is a job-search sidekick that lives in your browser.

SAVE JOBS IN ONE CLICK
• On any job posting, click the SEWE AI icon and "Save this job" (or press Alt+Shift+S). SEWE AI records the title, company, location, pay, link and date. On LinkedIn and Handshake a Save button sits right on the page.
• Saving the same posting twice never creates a duplicate.

AUTOFILL APPLICATION FORMS (YOU STILL SUBMIT)
• On any application form, "Autofill this page" (or Alt+Shift+F) fills empty fields from your profile: name, email, phone, address, links, school, current company, and work authorization and sponsorship answers. On Greenhouse, Lever, Workday, Ashby, SmartRecruiters, Workable, Jobvite and iCIMS the button sits right on the page.
• It tells you how many fields it filled and which required questions are still yours to answer.
• Save answers to common long questions ("Why this company?") and reuse them.
• Every filled field gets a gold outline so you can check it. SEWE AI never clicks Submit or any other button, and never ticks checkboxes.

ONE TRACKER
• Saved jobs go straight into the free SEWE AI web app (jonathansewe.com/sewe-ai): stages, notes, CSV export and pipeline charts, all in one list.
• If the tracker isn't open, saves wait in the extension and arrive the next time you open it.
• The toolbar popup shows your tracker at a glance and what's still waiting to sync.

MATCH YOUR RESUME WITH AI
• "Match with AI" sends the posting and your resume to Claude and returns a 0–100 fit score, strengths, gaps with fixes, missing keywords, answers to application questions and a cover letter draft.
• Uses your own Anthropic API key. There's no subscription.

PRIVATE BY DESIGN
• No account, no server, no analytics. Your data stays in your browser.
• The only network request is the AI match you start, sent directly to Anthropic.

Open source: github.com/jonathansewe/sewe-ai-extension

## Screenshots (1280×800, in this order)
1. `store/screenshots/1-save-job.png`
2. `store/screenshots/2-autofill.png`
3. `store/screenshots/3-tracker.png`
4. `store/screenshots/4-ai-match.png`
5. `store/screenshots/5-profile.png`

Regenerate with `python3 store/screenshots.py`. They use demo data and demo pages; no real site is shown.

## Icon
`icons/icon128.png`

## Privacy tab

**Single purpose:**
Help the user track job applications and fill job application forms from their own saved profile.

**Permission justifications:**
- `storage`: stores the user's profile and settings, jobs waiting to be added to the tracker, and a read-only copy of the tracker list, on their own computer.
- Host permission and content script on `https://jonathansewe.com/sewe-ai/*`: hands saved jobs to the user's SEWE AI tracker page in the same browser, and finds an already open tracker tab. Nothing is sent to a server.
- Host permission `https://api.anthropic.com/*`: sends the job description and resume to Claude, only when the user clicks "Analyze match" or "Grade", using the user's own API key. Grading also sends a few profile facts (education, location, work authorization) but never contact details.
- Host permissions `https://boards-api.greenhouse.io/*`, `https://api.lever.co/*`, `https://api.ashbyhq.com/*`: read the public job listings of companies the user adds to Job search, only when the user clicks Search. No login, cookies or personal data are sent.
- `activeTab` and `scripting`: when the user clicks the toolbar icon (or presses a SEWE AI shortcut) on a job page, read that page to save the job or fill its form. Access ends when the user leaves the page. This replaces asking for access to all websites.
- Content scripts and host permissions on LinkedIn Jobs, Handshake, Greenhouse, Lever, Workday, Ashby, SmartRecruiters, Workable, Jobvite and iCIMS: show the Save / Match / Autofill panel, and read or fill the page only when the user clicks one of its buttons. The host permissions let Autofill reach these forms when a company's careers page embeds them in an iframe.

**Remote code:** No. All code ships inside the package. The Anthropic SDK is bundled in `vendor/`.

**Data usage (check these boxes):**
- Personally identifiable information: yes (name, email, phone, address that the user enters for autofill)
- Website content: yes (job posting text, only when the user saves a job or runs a match)
- Everything else: no

**Certify:**
- Data is not sold to third parties.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

**Privacy policy URL:** https://jonathansewe.com/sewe-ai/privacy.html

## Before you submit (checklist)
- [ ] M0 and M1 done: verified on real LinkedIn, Handshake, Greenhouse, Lever and Workday pages, and a real API call works.
- [ ] `python3 tests/e2e.py` passes.
- [ ] `bash scripts/package.sh` → upload `dist/sewe-ai-<version>.zip`.
- [ ] Developer account registered (one-time $5 fee) and email verified.
- [ ] Privacy policy URL loads.
