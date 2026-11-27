"""End-to-end test: loads the unpacked extension in headless Chrome and drives it on sample job pages.

Real job sites are never contacted: every request to linkedin.com, greenhouse.io, lever.co,
myworkdayjobs.com and api.anthropic.com is answered from tests/fixtures or a fake Claude stream.

Run:  python3 tests/e2e.py   (needs: pip install playwright, and Chrome/Chromium for Testing)
"""
import json, os, sys, tempfile, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
CHROME = os.environ.get("CHROME", shutil.which("google-chrome") or shutil.which("chromium"))
PAGES = {
    "https://www.linkedin.com/jobs/": "linkedin.html",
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


def main():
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

        # ---- LinkedIn save ----
        li = ctx.new_page()
        li.goto("https://www.linkedin.com/jobs/search/?currentJobId=4012345678")
        li.wait_for_selector("#sewe-ai-host")
        check("panel injected on LinkedIn", True)
        check("autofill hidden on LinkedIn", li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('fill').hidden"))
        li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('save').click()")
        li.wait_for_function("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast').textContent.length > 0")
        toast = li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast').textContent")
        color = li.evaluate("getComputedStyle(document.querySelector('#sewe-ai-host').shadowRoot.getElementById('toast')).color")
        check("toast text is light on dark (readable on any site)", color == "rgb(233, 234, 236)", color)
        jobs = sw.evaluate("chrome.storage.local.get('jobs').then(r => r.jobs)")
        j = jobs[0] if jobs else {}
        check("LinkedIn job saved", len(jobs) == 1, toast)
        check("LinkedIn fields scraped", j.get("title") == "Applied AI Engineer" and j.get("company") == "Acme Capital"
              and j.get("location") == "New York, NY" and j.get("site") == "LinkedIn", json.dumps(j))
        check("LinkedIn canonical link", j.get("link") == "https://www.linkedin.com/jobs/view/4012345678/", j.get("link"))
        check("LinkedIn pay found in description", "$95,000" in j.get("pay", ""), j.get("pay"))
        # save again → no duplicate
        li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('save').click()")
        li.wait_for_timeout(500)
        jobs = sw.evaluate("chrome.storage.local.get('jobs').then(r => r.jobs)")
        check("re-save does not duplicate", len(jobs) == 1, str(len(jobs)))
        badge = sw.evaluate("chrome.action.getBadgeText({})")
        check("badge shows active count", badge == "1", badge)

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
        gh.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('save').click()")
        gh.wait_for_timeout(600)
        jobs = sw.evaluate("chrome.storage.local.get('jobs').then(r => r.jobs)")
        g = next((x for x in jobs if x["site"] == "Greenhouse"), {})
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

        # ---- Popup ----
        pop = ctx.new_page()
        pop.set_viewport_size({"width": 400, "height": 600})
        pop.goto(base + "popup.html")
        pop.wait_for_selector(".job")
        check("popup lists 2 jobs", pop.locator(".job").count() == 2, str(pop.locator(".job").count()))
        pop.locator(".job select").first.select_option("Applied")
        pop.wait_for_timeout(300)
        jobs = sw.evaluate("chrome.storage.local.get('jobs').then(r => r.jobs)")
        check("stage change persisted", any(x["stage"] == "Applied" for x in jobs))
        with pop.expect_download() as dl:
            pop.click("#export")
        csv = Path(dl.value.path()).read_text(encoding="utf-8-sig")
        check("CSV header matches web app", csv.splitlines()[0] == "id,company,title,link,site,location,pay,date,stage,notes,createdAt,updatedAt", csv.splitlines()[0])
        check("CSV has 2 rows", len(csv.strip().splitlines()) == 3)
        # import a CSV from another tracker
        imp = Path(tempfile.mktemp(suffix=".csv"))
        imp.write_text("Company,Position,Status,Salary\nInitech,QA Analyst,Interview,$70k\n")
        pop.set_input_files("#importFile", str(imp))
        pop.locator(".job").nth(2).wait_for()
        check("CSV import merges", True)
        pop.close()

        # ---- Matcher (Match with AI from LinkedIn tab) ----
        with ctx.expect_page() as newp:
            li.bring_to_front()
            li.evaluate("document.querySelector('#sewe-ai-host').shadowRoot.getElementById('match').click()")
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
        m.click("#saveScore")
        m.wait_for_timeout(300)
        jobs = sw.evaluate("chrome.storage.local.get('jobs').then(r => r.jobs)")
        lij = next(x for x in jobs if x["site"] == "LinkedIn")
        check("score saved to job notes", "AI match 78/100" in lij["notes"], lij["notes"])
        # bad key
        sw.evaluate("chrome.storage.local.set({apiKey: 'bad-key'})")
        m.click("#run")
        m.wait_for_selector("#status.err", timeout=15000)
        check("invalid key message", "Invalid API key" in m.text_content("#status"), m.text_content("#status"))

        errors = []
        ctx.close()
    shutil.rmtree(profile_dir, ignore_errors=True)
    print(f"\n{len(passed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
