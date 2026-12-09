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
    "https://www.linkedin.com/jobs/": "linkedin.html",
    "https://app.joinhandshake.com/": "handshake.html",
    "https://boards.greenhouse.io/": "greenhouse.html",
    "https://jobs.lever.co/": "lever.html",
    "https://acme.wd5.myworkdayjobs.com/": "workday.html",
}
FAKE_RESULT = {
    "match_score": 78, "verdict": "Apply with tailoring.", "strengths": ["TypeScript/React from the SIEM build"],
    "gaps": [{"requirement": "AWS", "severity": "moderate", "suggestion": "Ship one small AWS project."}],
    "missing_keywords": ["proptech"], "answers": [{"question": "Why us?", "answer": "Because..."}],
    "cover_letter": "Dear team,\n\nI build things.",
}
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
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            profile_dir, executable_path=CHROME, headless=True,
            args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}", "--no-first-run"],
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
                return r.fulfill(status=200, content_type="text/event-stream", headers={"access-control-allow-origin": "*"}, body=sse(FAKE_RESULT))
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

        ctx.close()
    shutil.rmtree(profile_dir, ignore_errors=True)
    print(f"\n{len(passed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
