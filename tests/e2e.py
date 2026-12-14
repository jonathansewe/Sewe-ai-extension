"""End-to-end test: loads the unpacked extension in headless Chrome and drives it on sample job pages
and on the real SEWE AI web app (the one tracker the extension syncs into).

Nothing real is contacted: requests to linkedin.com, joinhandshake.com, greenhouse.io, lever.co and
myworkdayjobs.com are answered from tests/fixtures; api.anthropic.com gets a fake Claude stream;
https://jonathansewe.com/ is answered from a local checkout of the jonathansewe.com repo.

Run:  python3 tests/e2e.py
Needs: pip install playwright, Chrome/Chromium (set CHROME=/path/to/chrome if not on PATH),
and the web app checkout next to this repo (../jonathansewe.com) or SEWE_WEBAPP=/path/to/jonathansewe.com
"""
import json, os, sys, tempfile, shutil, time, mimetypes
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
WEBAPP = Path(os.environ.get("SEWE_WEBAPP", ROOT.parent / "jonathansewe.com")).resolve()
TRACKER = "https://jonathansewe.com/sewe-ai/"
CHROME = os.environ.get("CHROME", shutil.which("google-chrome") or shutil.which("chromium"))
PAGES = {
    "https://job-boards.greenhouse.io/trimco/": "greenhouse_jb.html",   # current Greenhouse layout, trimmed from a real page
    "https://jobs.lever.co/trimco/": "lever_real.html",                # real Lever question markup, trimmed
    "https://www.linkedin.com/jobs/": "linkedin.html",
    "https://app.joinhandshake.com/": "handshake.html",
    "https://boards.greenhouse.io/": "greenhouse.html",
    "https://jobs.lever.co/": "lever.html",
    "https://acme.wd5.myworkdayjobs.com/": "workday.html",
    "https://careers.example.com/embed": "embed.html",
    "https://careers.example.com/": "generic.html",        # unknown careers site (test copy has access, as after a click)
    "https://jobs.other-example.org/": "other.html",       # unknown site with no access granted
    "https://ads.other-example.org/": "other.html",        # cross-origin iframe inside generic.html, no access
    "https://jobs.ashbyhq.com/": "ashby.html",
}
# Headless tests can't click the toolbar icon, which is what grants activeTab. The test copy of the
# extension gets this one extra host instead, so the "any site" code path runs exactly as after a click.
TEST_GRANT = "https://careers.example.com/*"
FAKE_RESULT = {
    "match_score": 78, "verdict": "Apply with tailoring.", "strengths": ["TypeScript/React from the SIEM build"],
    "gaps": [{"requirement": "AWS", "severity": "moderate", "suggestion": "Ship one small AWS project."}],
    "missing_keywords": ["proptech"], "answers": [{"question": "Why us?", "answer": "Because..."}],
    "cover_letter": "Dear team,\n\nI build things.",
}
FAKE_GRADE = {"score": 74, "recommendation": "tailor", "summary": "Solid SIEM match; lacks Splunk.",
              "matches": ["Built a SIEM", "Python"], "concerns": ["No Splunk"], "blockers": []}
grade_reply = {"v": FAKE_GRADE}
LONG = "Monitor alerts in our SIEM, triage incidents and write up findings for the team. Splunk and Python experience preferred. "
BOARDS = {
    "https://boards-api.greenhouse.io/v1/boards/acme/jobs": {"jobs": [
        {"id": 1, "title": "Security Analyst", "absolute_url": "https://boards.greenhouse.io/acme/jobs/1", "location": {"name": "New York, NY"},
         "first_published": "2026-12-01T10:00:00Z", "content": "&lt;p&gt;" + LONG + "&lt;/p&gt;&lt;ul&gt;&lt;li&gt;GreenhouseEntityCheck&lt;/li&gt;&lt;/ul&gt;"},
        {"id": 2, "title": "Senior Security Engineer", "absolute_url": "https://boards.greenhouse.io/acme/jobs/2", "location": {"name": "Remote"}, "content": ""},
        {"id": 3, "title": "Office Manager", "absolute_url": "https://boards.greenhouse.io/acme/jobs/3", "location": {"name": "New York, NY"}, "content": ""},
        {"id": 4, "title": "Unsafe Link Analyst", "absolute_url": "javascript:alert(1)", "location": {"name": "New York, NY"}, "content": ""}]},
    "https://api.lever.co/v0/postings/globex": [
        {"id": "a", "text": "Data Analyst", "hostedUrl": "https://jobs.lever.co/globex/a", "categories": {"location": "New York, NY"},
         "createdAt": 1796000000000, "descriptionPlain": LONG, "lists": [], "additionalPlain": ""},
        {"id": "b", "text": "Data Engineer", "hostedUrl": "https://jobs.lever.co/globex/b", "categories": {"location": "Austin, TX"}, "createdAt": 1796000000000, "descriptionPlain": LONG}],
    "https://api.ashbyhq.com/posting-api/job-board/initech": {"jobs": [
        {"title": "SOC Analyst", "location": "Remote", "isRemote": True, "isListed": True, "jobUrl": "https://jobs.ashbyhq.com/initech/9",
         "publishedAt": "2026-12-05T00:00:00Z", "descriptionPlain": LONG},
        {"title": "Hidden Analyst", "location": "Remote", "isListed": False, "jobUrl": "https://jobs.ashbyhq.com/initech/10", "descriptionPlain": LONG}]},
}
board_hits = []
passed, failed = [], []


def check(name, cond, detail=""):
    (passed if cond else failed).append(name)
    print(("PASS " if cond else "FAIL ") + name + (f"  ({detail})" if detail and not cond else ""))


def sse(result, status=200):
    text = json.dumps(result)
    ev = [
        ("message_start", {"type": "message_start", "message": {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-haiku-5-5", "content": [], "stop_reason": None, "usage": {"input_tokens": 1200, "output_tokens": 1}}}),
        ("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        ("content_block_stop", {"type": "content_block_stop", "index": 0}),
        ("message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 400}}),
        ("message_stop", {"type": "message_stop"}),
    ]
    return "".join(f"event: {e}\ndata: {json.dumps(d)}\n\n" for e, d in ev)


def ext_get(sw, key, default=None):
    v = sw.evaluate(f"chrome.storage.local.get('{key}').then(r => r['{key}'])")
    return default if v is None else v


def app_jobs(page):
    return page.evaluate("JSON.parse(localStorage.getItem('sewe-ai:jobs:v1') || '[]')")


def shadow_click(page, el_id):
    page.evaluate(f"document.querySelector('#sewe-ai-host').shadowRoot.getElementById('{el_id}').click()")


def toast_text(page):
    page.wait_for_function("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast').textContent.length > 0")
    return page.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast').textContent")


def wait_until(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.15)
    return fn()


def main():
    if not (WEBAPP / "sewe-ai" / "bridge.js").is_file():
        print(f"Web app not found at {WEBAPP}. Clone jonathansewe/jonathansewe.com next to this repo or set SEWE_WEBAPP.")
        sys.exit(2)
    profile_dir = tempfile.mkdtemp()
    # F1.1 the real manifest asks for activeTab, not access to every site.
    man = json.loads((ROOT / "manifest.json").read_text())
    broad = [h for h in man.get("host_permissions", []) + man.get("optional_host_permissions", [])
             if h in ("<all_urls>", "*://*/*", "http://*/*", "https://*/*") or h.startswith("*://*")]
    check("manifest: activeTab + scripting, no all-sites permission",
          {"activeTab", "scripting"} <= set(man.get("permissions", [])) and not broad, json.dumps(man.get("host_permissions")))
    ext_dir = Path(tempfile.mkdtemp()) / "ext"
    shutil.copytree(ROOT, ext_dir, ignore=shutil.ignore_patterns(".git", "tests", "store", "dist"))
    man["host_permissions"].append(TEST_GRANT)
    (ext_dir / "manifest.json").write_text(json.dumps(man, indent=2))
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            profile_dir, executable_path=CHROME, headless=True,
            args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}", "--no-first-run"],
        )
        api_calls = []

        def route(r):
            url = r.request.url
            if not url.startswith("http"):
                return r.continue_()
            if url.startswith("https://api.anthropic.com/"):
                if r.request.method == "OPTIONS":
                    return r.fulfill(status=204, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST"})
                body = json.loads(r.request.post_data or "{}")
                api_calls.append({"url": url, "body": body, "headers": r.request.headers})
                key = r.request.headers.get("x-api-key") or r.request.headers.get("authorization", "").removeprefix("Bearer ")
                if key == "bad-key":
                    return r.fulfill(status=401, content_type="application/json", headers={"access-control-allow-origin": "*"},
                                     body=json.dumps({"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}}))
                is_grade = "grade job postings" in json.dumps(body.get("system", ""))
                return r.fulfill(status=200, content_type="text/event-stream", headers={"access-control-allow-origin": "*"},
                                 body=sse(grade_reply["v"] if is_grade else FAKE_RESULT))
            if url.startswith(("https://boards-api.greenhouse.io/", "https://api.lever.co/", "https://api.ashbyhq.com/")):
                board_hits.append(url)
                data = BOARDS.get(url.split("?")[0])
                if data is None:
                    return r.fulfill(status=404, headers={"access-control-allow-origin": "*"}, body="")
                return r.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"}, body=json.dumps(data))
            if url.startswith(("https://fonts.googleapis.com/", "https://fonts.gstatic.com/")):
                return r.fulfill(status=200, content_type="text/css", body="")
            if url.startswith("https://jonathansewe.com/"):
                path = urlparse(url).path
                if path.endswith("/"):
                    path += "index.html"
                f = (WEBAPP / path.lstrip("/")).resolve()
                if WEBAPP in f.parents and f.is_file():
                    ctype = "text/javascript" if f.suffix in (".js", ".mjs") else (mimetypes.guess_type(f.name)[0] or "application/octet-stream")
                    return r.fulfill(status=200, content_type=ctype, body=f.read_bytes())
                return r.fulfill(status=404, body="")
            for prefix, f in PAGES.items():
                if url.startswith(prefix):
                    return r.fulfill(status=200, content_type="text/html", body=(FIX / f).read_text())
            return r.fulfill(status=404, body="")
        ctx.route("**/*", route)

        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        ext_id = sw.url.split("/")[2]
        base = f"chrome-extension://{ext_id}/pages/"
        check("service worker loaded", bool(ext_id))
        # The options page opens itself on first install; close it.
        for pg in ctx.pages:
            if "options.html" in pg.url:
                pg.close()

        # ---- S2.5 Upgrade from v2.0.x: the old extension-only job list moves to the web app ----
        sw.evaluate("""chrome.storage.local.set({jobs: [{id: 'legacy1', company: 'Initech', title: 'QA Analyst', link: 'https://jobs.lever.co/initech/9',
            site: 'Lever', stage: 'Interview', notes: 'old note', date: '2026-11-20'}]})""")
        moved = wait_until(lambda: ext_get(sw, "jobs") is None and len(ext_get(sw, "outbox", [])) == 1)
        ob = ext_get(sw, "outbox", [])
        check("legacy job list queued for the web app, then deleted", bool(moved) and ob and ob[0]["type"] == "upsert"
              and ob[0]["job"]["company"] == "Initech" and ob[0]["job"]["stage"] == "Interview", json.dumps(ob))

        # ---- profile ----
        opt = ctx.new_page()
        opt.goto(base + "options.html")
        vals = {"firstName": "Test", "lastName": "User", "email": "test@example.com", "phone": "555-0100", "city": "New York",
                "zip": "10001", "linkedin": "https://linkedin.com/in/test", "github": "https://github.com/test",
                "website": "https://example.com", "currentCompany": "Fisher Labs", "workAuth": "Yes", "sponsorship": "No"}
        for k, v in vals.items():
            opt.fill(f"#{k}", v)
        opt.locator(".answer .kw").first.fill("why, company")
        opt.locator(".answer .ans").first.fill("Because your mission matches my work.")
        opt.fill("#resume", "Test User. TypeScript, React, Node, PostgreSQL, Python. Built a SIEM.")
        opt.fill("#apiKey", "sk-test")
        opt.select_option("#model", "claude-haiku-5-5")
        opt.click("button[type=submit]")
        opt.wait_for_selector("#status.ok")
        stored = sw.evaluate("chrome.storage.local.get(null)")
        check("profile saved", stored.get("profile", {}).get("email") == "test@example.com" and len(stored["profile"]["answers"]) == 1)
        opt.close()

        # ---- S2.1 LinkedIn save → queued for the tracker (no second job list) ----
        li = ctx.new_page()
        li.goto("https://www.linkedin.com/jobs/search/?currentJobId=4012345678")
        li.wait_for_selector("#sewe-ai-host")
        check("panel injected on LinkedIn", True)
        check("autofill hidden on LinkedIn", li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden"))
        shadow_click(li, "save")
        toast = toast_text(li)
        color = li.evaluate("getComputedStyle(document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast')).color")
        check("toast text is light on dark (readable on any site)", color == "rgb(233, 234, 236)", color)
        check("toast says it syncs when the tracker opens", "next time you open" in toast, toast)
        li_ops = [o for o in ext_get(sw, "outbox", []) if o["job"].get("site") == "LinkedIn"]
        j = li_ops[0]["job"] if li_ops else {}
        check("LinkedIn job queued as one upsert op", len(li_ops) == 1 and li_ops[0]["type"] == "upsert" and li_ops[0]["id"], json.dumps(li_ops))
        check("no extension-only job list", ext_get(sw, "jobs") is None)
        check("LinkedIn fields scraped", j.get("title") == "Applied AI Engineer" and j.get("company") == "Acme Capital"
              and j.get("location") == "New York, NY" and j.get("site") == "LinkedIn" and j.get("stage") == "Saved", json.dumps(j))
        check("LinkedIn canonical link", j.get("link") == "https://www.linkedin.com/jobs/view/4012345678/", j.get("link"))
        check("LinkedIn pay found in description", "$95,000" in j.get("pay", ""), j.get("pay"))
        check("LinkedIn date is today", j.get("date") == time.strftime("%Y-%m-%d", time.gmtime()), j.get("date"))
        shadow_click(li, "save")
        li.wait_for_timeout(500)
        li_ops = [o for o in ext_get(sw, "outbox", []) if o["job"].get("site") == "LinkedIn"]
        check("re-save does not queue a duplicate", len(li_ops) == 1, str(len(li_ops)))
        badge = sw.evaluate("chrome.action.getBadgeText({})")
        check("badge counts jobs waiting to sync", badge == "2", badge)

        # ---- Greenhouse: JSON-LD + autofill ----
        gh = ctx.new_page()
        gh.goto("https://boards.greenhouse.io/northwind/jobs/123")
        gh.wait_for_function("!document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=5000)
        check("autofill button shown on Greenhouse form", True)
        gh.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').click()")
        gh.wait_for_function("document.getElementById('email').value !== ''")
        got = gh.evaluate("""() => Object.fromEntries(['first_name','last_name','email','phone','q1','q2','q3','q4','q5','q6','q7']
              .map(id => [id, document.getElementById(id).value]))""")
        check("GH names/email/phone", got["first_name"] == "Test" and got["last_name"] == "User" and got["email"] == "test@example.com" and got["phone"] == "555-0100", json.dumps(got))
        check("GH links", got["q1"] == "https://linkedin.com/in/test" and got["q2"] == "https://example.com", json.dumps(got))
        check("GH 'company name' gets company, not my name", got["q3"] == "Fisher Labs", got["q3"])
        check("GH selects (work auth Yes, sponsorship No)", got["q4"] == "1" and got["q5"] == "0", json.dumps(got))
        check("GH saved answer used for 'why company'", got["q6"].startswith("Because your mission"), got["q6"])
        check("GH prefilled field left alone", got["q7"] == "Queens", got["q7"])
        check("GH form NOT submitted", gh.evaluate("!window.__submitted"))
        shadow_click(gh, "save")
        gh.wait_for_timeout(600)
        g = next((o["job"] for o in ext_get(sw, "outbox", []) if o["job"].get("site") == "Greenhouse"), {})
        check("GH JSON-LD scrape", g.get("title") == "Data Engineer" and g.get("company") == "Northwind" and g.get("location") == "Brooklyn, NY"
              and g.get("pay") == "$90,000–110,000/yr", json.dumps(g))

        # ---- Lever ----
        lv = ctx.new_page()
        lv.goto("https://jobs.lever.co/globex/abc/apply")
        lv.wait_for_function("!document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=5000)
        lv.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').click()")
        lv.wait_for_timeout(300)
        got = lv.evaluate("() => [...document.querySelectorAll('input')].map(i => i.value)")
        check("Lever fill", got == ["Test User", "test@example.com", "Fisher Labs", "https://github.com/test"], json.dumps(got))

        # ---- Workday (fields appear late) ----
        wd = ctx.new_page()
        wd.goto("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/apply")
        wd.wait_for_function("!document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=6000)
        wd.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').click()")
        wd.wait_for_timeout(300)
        got = wd.evaluate("() => [...document.querySelectorAll('input')].map(i => i.value)")
        check("Workday fill (late-loaded form)", got == ["Test", "User", "test@example.com", "New York", "10001"], json.dumps(got))

        # ---- S2.2 Open the tracker → queued jobs are delivered ----
        tr = ctx.new_page()
        tr.goto(TRACKER)
        empty = wait_until(lambda: ext_get(sw, "outbox", None) == [])
        aj = app_jobs(tr)
        companies = sorted(x["company"] for x in aj)
        check("opening the tracker delivers the queue", bool(empty) and companies == ["Acme Capital", "Initech", "Northwind"], json.dumps(companies))
        ini = next((x for x in aj if x["company"] == "Initech"), {})
        check("upgraded job keeps stage, notes, date", ini.get("stage") == "Interview" and ini.get("notes") == "old note" and ini.get("date") == "2026-11-20", json.dumps(ini))
        check("tracker shows 'Chrome extension connected'", tr.locator("#extStatus").is_visible())
        mirror = wait_until(lambda: len((ext_get(sw, "mirror", {}) or {}).get("jobs", [])) == 3 and ext_get(sw, "mirror"))
        check("extension gets a read-only copy (mirror)", bool(mirror) and "notes" not in mirror["jobs"][0], json.dumps(mirror)[:200])
        badge = sw.evaluate("chrome.action.getBadgeText({})")
        check("badge = active jobs in the tracker", badge == "3", badge)

        # ---- S2.3 + S2.6 Handshake save while the tracker is open → appears live ----
        hs = ctx.new_page()
        hs.goto("https://app.joinhandshake.com/stu/jobs/555")
        hs.wait_for_selector("#sewe-ai-host")
        shadow_click(hs, "save")
        toast = toast_text(hs)
        check("toast says added to tracker (tracker open)", "Added to your tracker" in toast, toast)
        live = wait_until(lambda: tr.locator("#jobRows tr").count() == 4)
        check("appears in the open tracker without a reload", bool(live), str(tr.locator("#jobRows tr").count()))
        h = next((x for x in app_jobs(tr) if x["site"] == "Handshake"), {})
        check("Handshake fields scraped", h.get("title") == "Cybersecurity Intern" and h.get("company") == "Globex" and h.get("location") == "Remote"
              and h.get("stage") == "Saved", json.dumps(h))

        # ---- S2.4 Stage edited in the web app is kept; re-save gives one row ----
        tr.locator("#jobRows tr", has_text="Acme Capital").locator("select.stage").select_option("Interview")
        synced = wait_until(lambda: any(x["company"] == "Acme Capital" and x["stage"] == "Interview" for x in (ext_get(sw, "mirror", {}) or {}).get("jobs", [])))
        check("stage change in web app reaches the extension", bool(synced))
        li.bring_to_front()
        shadow_click(li, "save")
        wait_until(lambda: ext_get(sw, "outbox", None) == [])
        acme = [x for x in app_jobs(tr) if x["company"] == "Acme Capital"]
        check("re-save keeps one row and the stage set in the web app", len(acme) == 1 and acme[0]["stage"] == "Interview", json.dumps(acme))

        # ---- S3.1 Popup reads the tracker, is not a second tracker ----
        pop = ctx.new_page()
        pop.set_viewport_size({"width": 400, "height": 600})
        pop.goto(base + "popup.html")
        pop.wait_for_selector(".job")
        check("popup lists the 4 tracker jobs", pop.locator(".job").count() == 4, str(pop.locator(".job").count()))
        check("popup has no stage/delete/CSV controls", pop.locator(".job select, .job button, #export, #importFile").count() == 0)
        tabs_before = len(ctx.pages)
        pop.click("#openTracker")
        pop.wait_for_timeout(500)
        check("Open tracker focuses the open tab (no new tab)", len(ctx.pages) == tabs_before, f"{tabs_before} -> {len(ctx.pages)}")

        # ---- tracker closed: save goes to the queue and shows as waiting ----
        tr.close()
        lv.bring_to_front()
        shadow_click(lv, "save")
        lv.wait_for_timeout(400)
        pop.reload()
        pop.wait_for_selector(".job.pending")
        check("popup shows a job waiting to sync", pop.locator(".job.pending").count() == 1)
        badge = sw.evaluate("chrome.action.getBadgeText({})")
        check("badge = tracker active + waiting", badge == "5", badge)
        pop.close()

        # ---- Matcher (Match with AI from LinkedIn tab) ----
        with ctx.expect_page() as newp:
            li.bring_to_front()
            shadow_click(li, "match")
        m = newp.value
        m.wait_for_load_state()
        m.wait_for_timeout(800)
        check("matcher prefilled from page", "real estate finance" in m.input_value("#jd"))
        m.click("#run")
        m.wait_for_selector("#out:not([hidden])", timeout=15000)
        check("matcher shows score", m.text_content("#score") == "78")
        check("matcher shows gaps", "AWS" in m.text_content("#gaps"))
        call = api_calls[-1] if api_calls else {}
        check("API called with chosen model + key", call.get("body", {}).get("model") == "claude-haiku-5-5" and "sk-test" in (call.get("headers", {}).get("x-api-key", "") + call.get("headers", {}).get("authorization", "")), json.dumps(call.get("headers", {})))
        check("Haiku has no fallback param", "fallbacks" not in call.get("body", {}))
        # ---- S3.2 Save score → note op → lands in the web app ----
        m.click("#saveScore")
        m.wait_for_timeout(300)
        notes = [o for o in ext_get(sw, "outbox", []) if o["type"] == "note"]
        check("score queued as a note op", len(notes) == 1 and "AI match 78/100" in notes[0]["text"], json.dumps(notes))
        tr = ctx.new_page()
        tr.goto(TRACKER)
        wait_until(lambda: ext_get(sw, "outbox", None) == [])
        aj = app_jobs(tr)
        acme = next((x for x in aj if x["company"] == "Acme Capital"), {})
        check("score saved to the job's notes in the web app", "AI match 78/100" in acme.get("notes", ""), acme.get("notes"))
        check("waiting job delivered on next open", len(aj) == 5, str(len(aj)))
        # bad key
        sw.evaluate("chrome.storage.local.set({apiKey: 'bad-key'})")
        m.bring_to_front()
        m.click("#run")
        m.wait_for_selector("#status.err", timeout=15000)
        check("invalid key message", "Invalid API key" in m.text_content("#status"), m.text_content("#status"))

        # ---- F1 Any site: popup "This page" actions ----
        def tab_id(url_glob):
            return sw.evaluate(f"chrome.tabs.query({{url: '{url_glob}'}}).then(t => t[0] && t[0].id)")

        def popup_for(tab, action):
            pp = ctx.new_page()
            pp.goto(base + f"popup.html?tab={tab}")
            pp.click({"autofill": "#fillPage", "save": "#savePage", "grade": "#gradePage"}[action])
            pp.wait_for_selector("#pageStatus.ok, #pageStatus.err", timeout=8000)
            if action == "grade":
                r_text = pp.text_content("#pageStatus")
            r = {"ok": "ok" in pp.get_attribute("#pageStatus", "class").split(), "text": pp.text_content("#pageStatus")}
            pp.close()
            return r

        gp = ctx.new_page()
        gp.goto("https://careers.example.com/jobs/42/apply")
        gp.wait_for_load_state()
        check("no panel on an unknown site until asked", gp.locator("#sewe-ai-host").count() == 0)
        res = popup_for(tab_id("https://careers.example.com/*"), "autofill")
        got = gp.evaluate("""() => ({
            first: document.querySelector('[name=f_a1]').value, last: document.querySelector('[name=f_a2]').value,
            email: document.getElementById('em').value, tel: document.querySelector('[name=f_c]').value,
            city: document.getElementById('ct').value, zip: document.querySelector('[name=f_d]').value,
            li: document.querySelector('sewe-test-field').shadowRoot.getElementById('li').value,
            cert: document.getElementById('cert').checked, submitted: !!window.__submitted, clicked: !!window.__clicked })""")
        check("any site: autofill by autocomplete + labels", [got[k] for k in ("first", "last", "email", "tel", "city", "zip")]
              == ["Test", "User", "test@example.com", "555-0100", "New York", "10001"], json.dumps(got))
        check("any site: field inside shadow DOM filled", got["li"] == "https://linkedin.com/in/test", got["li"])
        check("any site: not submitted, no button clicked, certification left unticked",
              not got["submitted"] and not got["clicked"] and not got["cert"], json.dumps(got))
        check("any site: result says 'Filled 7 of 9'", res["ok"] and "Filled 7 of 9" in res["text"], res["text"])
        check("any site: result names required fields left for you",
              all(x in res["text"] for x in ("security clearance", "incident you handled", "I certify")), res["text"])
        check("any site: panel appears with the same message", "Filled 7 of 9" in toast_text(gp), toast_text(gp))
        res = popup_for(tab_id("https://careers.example.com/*"), "save")
        check("any site: save says it was added", res["ok"] and "Security Analyst @ Contoso" in res["text"], res["text"])
        contoso = wait_until(lambda: next((x for x in app_jobs(tr) if x["company"] == "Contoso"), None))
        check("any site: JSON-LD job lands in the tracker with the host as site", bool(contoso) and contoso["title"] == "Security Analyst"
              and contoso["site"] == "careers.example.com" and contoso["location"] == "Jersey City, NJ", json.dumps(contoso))

        em = ctx.new_page()
        em.goto("https://careers.example.com/embed")
        em.wait_for_load_state()
        em.wait_for_timeout(500)
        res = popup_for(tab_id("https://careers.example.com/embed*"), "autofill")
        ghf = next((f for f in em.frames if "greenhouse.io" in f.url), None)
        check("any site: fills a Greenhouse form embedded in an iframe (inaccessible frame skipped)",
              res["ok"] and ghf is not None and ghf.evaluate("document.getElementById('email').value") == "test@example.com", res["text"])
        em.close()

        op = ctx.new_page()
        op.goto("https://jobs.other-example.org/data-analyst")
        op.wait_for_load_state()
        res = popup_for(tab_id("https://jobs.other-example.org/*"), "autofill")
        check("no access: clear message, nothing filled", not res["ok"] and "click the SEWE AI icon" in res["text"]
              and op.evaluate("document.getElementById('e').value") == "", res["text"])

        ab = ctx.new_page()
        ab.goto("https://jobs.ashbyhq.com/tailspin/123/application")
        ab.wait_for_function("document.querySelector('#sewe-ai-host') && !document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=5000)
        shadow_click(ab, "fill")
        ab.wait_for_timeout(300)
        got = ab.evaluate("() => [...document.querySelectorAll('input')].map(i => i.value)")
        check("Ashby: panel shows by itself and fills", got == ["Test User", "test@example.com", "555-0100"] and not ab.evaluate("!!window.__submitted"), json.dumps(got))

        # ---- v2.5.1 Fixes from real Greenhouse and Lever pages ----
        rg = ctx.new_page()
        rg.goto("https://job-boards.greenhouse.io/trimco/jobs/777")
        rg.wait_for_function("document.querySelector('#sewe-ai-host') && !document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=5000)
        shadow_click(rg, "save")
        rgj = wait_until(lambda: next((x for x in app_jobs(tr) if "/trimco/jobs/777" in x.get("link", "")), None)) or {}
        check("real Greenhouse: Save gets title, company and location (no JSON-LD on this layout)",
              rgj.get("title") == "Platform Analyst" and rgj.get("company") == "Trimco" and rgj.get("location") == "Remote, US", json.dumps(rgj))
        shadow_click(rg, "fill")
        rg.wait_for_timeout(400)
        got = rg.evaluate("""() => ({ first: first_name.value, last: last_name.value, email: email.value, phone: phone.value, li: q_li.value,
            country: country.value, auth: q_auth.value, sp: q_sp.value, boxes: [...document.querySelectorAll('[name="regions[]"]')].some(b => b.checked),
            submitted: !!window.__submitted, clicked: !!window.__clicked })""")
        check("real Greenhouse: plain fields filled", [got[k] for k in ("first", "last", "email", "phone", "li")]
              == ["Test", "User", "test@example.com", "555-0100", "https://linkedin.com/in/test"], json.dumps(got))
        check("real Greenhouse: dropdown text boxes (role=combobox) are never typed into",
              got["country"] == "" and got["auth"] == "" and got["sp"] == "", json.dumps(got))
        toast = toast_text(rg)
        check("real Greenhouse: result names the unanswered required dropdowns and the checkbox question once",
              "Country" in toast and "Are you authorized" in toast and "Which regions can you work in?" in toast
              and "Americas" not in toast and "sponsorship" not in toast, toast)
        check("real Greenhouse: nothing ticked, nothing submitted", not got["boxes"] and not got["submitted"] and not got["clicked"], json.dumps(got))
        rl = ctx.new_page()
        rl.goto("https://jobs.lever.co/trimco/abc/apply")
        rl.wait_for_function("document.querySelector('#sewe-ai-host') && !document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden", timeout=5000)
        shadow_click(rl, "fill")
        rl.wait_for_timeout(400)
        got = rl.evaluate("() => Object.fromEntries([...document.querySelectorAll('input[type=text],input[type=email]')].map(i => [i.name, i.value]))")
        check("real Lever: 'Preferred name' gets first name, 'Name pronunciation' is not given the full name",
              got["cards[aaa][field1]"] == "Test" and got["cards[aaa][field2]"] == "", json.dumps(got))
        toast = toast_text(rl)
        check("real Lever: required questions are named by their question text, once per question",
              "Language Skill(s) (Check all that apply)" in toast and toast.count("Language Skill") == 1 and "Which office would you work from?" in toast
              and "cards[" not in toast and "Current location" in toast and "No location found" not in toast, toast)
        check("real Lever: nothing ticked, nothing submitted", not rl.evaluate("[...document.querySelectorAll('[type=checkbox]')].some(b => b.checked) || !!window.__submitted || !!window.__clicked"))
        rg.close(); rl.close()

        # ---- F2 Job grading ----
        sw.evaluate("chrome.storage.local.set({apiKey: 'sk-test'})")
        opt = ctx.new_page()
        opt.goto(base + "options.html")
        opt.fill("#preferences", "Security analyst roles, NJ or NYC, $75k+, no overnight on-call")
        opt.click("button[type=submit]")
        opt.wait_for_selector("#status.ok")
        opt.close()
        check("profile keeps the 'What I want' text", "no overnight on-call" in ext_get(sw, "profile", {}).get("preferences", ""))
        n0 = len(api_calls)
        res = popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("grade: popup shows letter, score and recommendation", res["ok"] and "B · 74/100 · TAILOR" in res["text"]
              and "Solid SIEM match" in res["text"] and "No Splunk" in res["text"], res["text"])
        call = api_calls[-1]["body"] if len(api_calls) > n0 else {}
        user = json.dumps(call.get("messages", ""))
        check("grade: uses the cheap model by default", call.get("model") == "claude-haiku-5-5", str(call.get("model")))
        check("grade: sends posting, resume, profile facts and preferences",
              all(x in user for x in ("Security Analyst", "Contoso", "Built a SIEM", "Authorized to work", "no overnight on-call")), user[:300])
        check("grade: email, phone and address never sent", not any(x in user for x in ("test@example.com", "555-0100", "10001")), user[:300])
        check("grade: asks for a small, structured answer", call.get("max_tokens", 99999) <= 2000 and "json_schema" in json.dumps(call.get("output_config", {})))
        res = popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("grade: same posting again is served from cache, no second API call", res["ok"] and len(api_calls) == n0 + 1, str(len(api_calls) - n0))
        grade_reply["v"] = {**FAKE_GRADE, "score": 92, "recommendation": "apply", "blockers": ["Needs visa sponsorship, which you can't offer"]}
        sw.evaluate("chrome.storage.local.get('profile').then(r => chrome.storage.local.set({profile: {...r.profile, preferences: r.profile.preferences + ' (changed)'}}))")
        res = popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("grade: changing 'What I want' regrades", len(api_calls) == n0 + 2, str(len(api_calls) - n0))
        check("grade: a hard blocker caps the score and says SKIP", res["ok"] and "D · 45/100 · SKIP" in res["text"]
              and "Blockers: Needs visa sponsorship" in res["text"] and "capped" in res["text"], res["text"])
        grade_reply["v"] = FAKE_GRADE
        save = popup_for(tab_id("https://careers.example.com/*"), "save")
        pop = ctx.new_page()
        pop.goto(base + "popup.html")
        pop.wait_for_selector(".job")
        check("grade: popup job list shows the grade", "Grade D (45)" in pop.text_content("#jobs"), pop.text_content("#jobs"))
        pop.close()
        notes = [o for o in ext_get(sw, "outbox", []) if o.get("type") == "note"]
        check("grade: a tracked job gets the grade as a note", wait_until(lambda: any("AI grade" in o.get("text", "") for o in ext_get(sw, "outbox", []) + [{"text": (next((x for x in app_jobs(tr) if x["company"] == "Contoso"), {}) or {}).get("notes", "")}])), str(notes))
        # ---- F3 Model choice per step ----
        opt = ctx.new_page()
        opt.goto(base + "options.html")
        check("model choice: grading select defaults to Haiku, matcher to its saved value",
              opt.input_value("#gradeModel") == "claude-haiku-5-5" and opt.input_value("#model") == "claude-haiku-5-5")
        opt.select_option("#gradeModel", "claude-sonnet-5-5")
        opt.select_option("#model", "claude-opus-5-5")
        opt.click("button[type=submit]")
        opt.wait_for_selector("#status.ok")
        opt.close()
        n1 = len(api_calls)
        popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("model choice: changing the grading model regrades with that model",
              len(api_calls) == n1 + 1 and api_calls[-1]["body"].get("model") == "claude-sonnet-5-5", str(api_calls[-1]["body"].get("model")))
        check("model choice: the matcher model is saved separately", ext_get(sw, "model") == "claude-opus-5-5" and ext_get(sw, "gradeModel") == "claude-sonnet-5-5")
        sw.evaluate("chrome.storage.local.set({gradeModel: 'not-a-model'})")
        n2 = len(api_calls)
        popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("model choice: an unknown stored value falls back to the step default",
              len(api_calls) == n2 + 1 and api_calls[-1]["body"].get("model") == "claude-haiku-5-5", str(api_calls[-1]["body"].get("model")))

        # ---- F4 Job search over public company boards ----
        sw.evaluate("chrome.storage.local.set({gradeModel: 'claude-haiku-5-5'})")
        check("manifest: job boards added as exact hosts, nothing broad",
              {"https://boards-api.greenhouse.io/*", "https://api.lever.co/*", "https://api.ashbyhq.com/*"} <= set(man["host_permissions"]) and not broad)
        sp = ctx.new_page()
        sp.goto(base + "search.html")
        for u in ("https://boards.greenhouse.io/acme", "https://jobs.lever.co/globex/", "https://jobs.ashbyhq.com/initech"):
            sp.fill("#boardUrl", u); sp.click("#addBoard")
        sp.fill("#boardUrl", "https://www.linkedin.com/jobs/search/?keywords=analyst"); sp.click("#addBoard")
        check("search: LinkedIn and other unsupported links are refused", "not a Greenhouse, Lever or Ashby" in sp.text_content("#addStatus"), sp.text_content("#addStatus"))
        sp.fill("#boardUrl", "http://boards.greenhouse.io/acme"); sp.click("#addBoard")
        check("search: plain http links are refused", "not a Greenhouse" in sp.text_content("#addStatus"))
        sp.fill("#boardUrl", "https://job-boards.greenhouse.io/acme/jobs/123"); sp.click("#addBoard")
        check("search: three companies kept, a duplicate (new-style link) not added twice", sp.locator("#companies button").count() == 3 and "Already added" in sp.text_content("#addStatus"))
        check("search: nothing fetched until Search is clicked", len(board_hits) == 0, str(board_hits))
        sp.fill("#include", "analyst, engineer"); sp.fill("#exclude", "senior"); sp.fill("#location", "new york, remote")
        sp.click("#run")
        sp.wait_for_selector("#results .job")
        titles = sp.eval_on_selector_all("#results .job .t", "els => els.map(e => e.textContent)")
        check("search: filters by title, exclusion and location across all three boards",
              sorted(titles) == ["Data Analyst", "SOC Analyst", "Security Analyst"], str(titles))
        check("search: unlisted jobs and javascript: links are dropped", "Hidden Analyst" not in titles and "Unsafe Link Analyst" not in titles)
        check("search: newest first", titles == ["SOC Analyst", "Security Analyst", "Data Analyst"], str(titles))
        check("search: one request per board, only the three official API hosts", len(board_hits) == 3 and all("lever.co" in u or "greenhouse.io" in u or "ashbyhq.com" in u for u in board_hits), str(board_hits))
        n3 = len(api_calls)
        sp.locator("#results .job", has_text="Security Analyst").locator("text=Grade").first.click()
        wait_until(lambda: any(t.startswith("Grade ") for t in sp.locator("#results .job .stage").all_text_contents()))
        sent = json.dumps(api_calls[-1]["body"].get("messages", "")) if len(api_calls) > n3 else ""
        check("search: grading sends the job text, decoded from Greenhouse HTML, and no markup",
              "GreenhouseEntityCheck" in sent and "Monitor alerts" in sent and "&lt;" not in sent and "<p>" not in sent, sent[:300])
        check("search: grading never sends contact details", not any(x in sent for x in ("test@example.com", "555-0100")))
        sp.locator("#results .job", has_text="Security Analyst").locator("text=Save").first.click()
        acme = wait_until(lambda: next((x for x in app_jobs(tr) if x["company"] == "Acme" and x["title"] == "Security Analyst"), None))
        check("search: Save puts the job in the tracker", bool(acme) and acme["link"] == "https://boards.greenhouse.io/acme/jobs/1", json.dumps(acme))
        sp.click("#run")
        check("search: already-tracked jobs show 'In tracker'",
              bool(wait_until(lambda: "In tracker" in sp.locator("#results .job button").all_text_contents())))
        n4 = len(api_calls)
        sp.click("#gradeAll")
        wait_until(lambda: all(t.startswith("Grade ") for t in sp.locator("#results .job .stage").all_text_contents()), timeout=20)
        check("search: grade-all grades the rest and reuses the cached grade", len(api_calls) == n4 + 2, str(len(api_calls) - n4))
        sp.fill("#boardUrl", "https://boards.greenhouse.io/nope"); sp.click("#addBoard")
        sp.click("#run")
        wait_until(lambda: "Problems" in sp.text_content("#status"))
        check("search: a missing board is reported without hiding the other results", "No Greenhouse board called" in sp.text_content("#status") and sp.locator("#results .job").count() == 3, sp.text_content("#status"))
        sp.close()

        sw.evaluate("chrome.storage.local.remove('resume')")
        res = popup_for(tab_id("https://careers.example.com/*"), "grade")
        check("grade: without a resume, says to set up Profile", not res["ok"] and "resume" in res["text"].lower(), res["text"])
        sw.evaluate("chrome.storage.local.set({resume: 'Test User. TypeScript, React, Node, PostgreSQL, Python. Built a SIEM.'})")
        check("grade: no 'Submit' or button was clicked on the page", not gp.evaluate("!!window.__submitted || !!window.__clicked"))

        ctx.close()
    shutil.rmtree(profile_dir, ignore_errors=True)
    shutil.rmtree(ext_dir.parent, ignore_errors=True)
    print(f"\n{len(passed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
