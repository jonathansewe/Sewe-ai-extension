"""Generate 1280x800 Chrome Web Store screenshots with demo data (no real sites, no real API).

Run:  python3 store/screenshots.py    → store/screenshots/*.png
"""
import json, time, shutil, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "store" / "demo"
OUT = ROOT / "store" / "screenshots"
OUT.mkdir(exist_ok=True)
sys.path.insert(0, str(ROOT / "tests"))
from e2e import sse, CHROME  # reuse the fake Claude stream

FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
FONT_R = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
W, H = 1280, 800

PROFILE = {"firstName": "Alex", "lastName": "Rivera", "email": "alex.rivera@example.com", "phone": "(555) 010-2030",
           "city": "New York", "state": "NY", "linkedin": "https://linkedin.com/in/alex-rivera-demo",
           "website": "https://alexrivera.example.com", "workAuth": "Yes", "sponsorship": "No",
           "answers": [{"keywords": "why, company", "answer": "Northwind's data platform powers decisions for thousands of stores. I want to build pipelines that people rely on every day."}]}
JOBS = [
    ("Acme Capital", "Applied AI Engineer", "New York, NY", "$95k–$120k", "LinkedIn", "Interview"),
    ("Northwind", "Data Engineer", "Brooklyn, NY", "$90k–$110k", "Greenhouse", "Applied"),
    ("Globex", "Junior Software Developer", "Remote", "$85k", "Lever", "Screening"),
    ("Initech", "AI Product Analyst", "Jersey City, NJ", "$40/hr", "Handshake", "Saved"),
    ("Umbrella Health", "Cloud Engineer I", "New York, NY", "$100k–$125k", "Workday", "Applied"),
]
RESULT = {
    "match_score": 82, "verdict": "Apply with tailoring: strong full-stack and LLM evidence; lead with the shipped AI features and close the AWS gap.",
    "strengths": ["Shipped a TypeScript/React/Node app with PostgreSQL", "Built LLM features end to end", "Finance coursework and customer-facing finance experience"],
    "gaps": [{"requirement": "AWS in production", "severity": "moderate", "suggestion": "Deploy one small project on AWS and add it to the resume."},
             {"requirement": "Proptech background", "severity": "minor", "suggestion": "Mention any real estate or lending exposure in the summary."}],
    "missing_keywords": ["AWS", "underwriting", "document extraction"],
    "answers": [{"question": "Why Acme Capital?", "answer": "Acme is applying LLMs to real estate finance, where small accuracy gains move real money..."}],
    "cover_letter": "Dear Acme Capital team,\n\nI build AI products that people actually use...",
}


def frame(img_path, title, subtitle, out_name):
    """Place a small screenshot (popup) on a branded 1280x800 canvas."""
    canvas = Image.new("RGB", (W, H), (11, 12, 14))
    d = ImageDraw.Draw(canvas)
    d.text((80, 300), title, font=ImageFont.truetype(FONT, 46), fill=(233, 234, 236))
    d.text((80, 370), subtitle, font=ImageFont.truetype(FONT_R, 22), fill=(155, 161, 171))
    d.rectangle([80, 430, 200, 434], fill=(203, 162, 76))
    shot = Image.open(img_path)
    x, y = W - shot.width - 110, (H - shot.height) // 2
    d.rounded_rectangle([x - 2, y - 2, x + shot.width + 1, y + shot.height + 1], radius=12, outline=(38, 42, 48), width=2)
    canvas.paste(shot, (x, y))
    canvas.save(OUT / out_name)


def main():
    pdir = tempfile.mkdtemp()
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            pdir, executable_path=CHROME, headless=True, viewport={"width": W, "height": H}, device_scale_factor=1,
            args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"])

        def route(r):
            u = r.request.url
            if not u.startswith("http"):
                return r.continue_()
            if u.startswith("https://api.anthropic.com/"):
                return r.fulfill(status=200, content_type="text/event-stream", headers={"access-control-allow-origin": "*"}, body=sse(RESULT))
            if u.startswith("https://www.linkedin.com/jobs/"):
                return r.fulfill(status=200, content_type="text/html", body=(DEMO / "job.html").read_text())
            if u.startswith("https://boards.greenhouse.io/"):
                return r.fulfill(status=200, content_type="text/html", body=(DEMO / "form.html").read_text())
            return r.fulfill(status=404, body="")
        ctx.route("**/*", route)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        base = f"chrome-extension://{sw.url.split('/')[2]}/pages/"
        for pg in list(ctx.pages):
            if "options.html" in pg.url:
                pg.close()
        jobs = [{"id": f"demo{i}", "company": c, "title": t, "link": f"https://example.com/{i}", "site": s, "location": l, "pay": pay,
                 "date": f"2026-11-{20 + i:02d}", "stage": st, "notes": "", "createdAt": f"2026-11-{20 + i:02d}T12:00:00Z",
                 "updatedAt": f"2026-11-{26 - i:02d}T12:00:00Z"} for i, (c, t, l, pay, s, st) in enumerate(JOBS)]
        sw.evaluate(f"chrome.storage.local.set({json.dumps({'profile': PROFILE, 'mirror': {'jobs': jobs, 'syncedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}, 'apiKey': 'sk-demo', 'model': 'claude-haiku-5-5', 'resume': 'Alex Rivera. TypeScript, React, Node, PostgreSQL, Python.'})})")

        shadow = "document.querySelector('#sewe-ai-host').shadowRoot"

        # 3. Popup, framed
        pop = ctx.new_page()
        pop.set_viewport_size({"width": 400, "height": 600})
        pop.goto(base + "popup.html")
        pop.wait_for_selector(".job")
        pop.wait_for_timeout(300)
        tmp = Path(pdir) / "popup.png"
        pop.screenshot(path=str(tmp))
        pop.close()
        frame(tmp, "Every application, one list", "Saves land in your SEWE AI tracker. Stages, notes and CSV live there.", "3-tracker.png")

        # 1. Save job
        pg = ctx.new_page()
        pg.goto("https://www.linkedin.com/jobs/search/?currentJobId=4012345678")
        pg.wait_for_selector("#sewe-ai-host")
        pg.evaluate(f"{shadow}.getElementById('save').click()")
        pg.wait_for_timeout(600)
        pg.screenshot(path=str(OUT / "1-save-job.png"))

        # 2. Autofill
        pg.goto("https://boards.greenhouse.io/northwind/jobs/123")
        pg.wait_for_function(f"!{shadow}.getElementById('fill').hidden")
        pg.evaluate(f"{shadow}.getElementById('fill').click()")
        pg.wait_for_timeout(600)
        pg.screenshot(path=str(OUT / "2-autofill.png"))

        # 4. Matcher result
        pg.goto("https://www.linkedin.com/jobs/search/?currentJobId=4012345678")
        pg.wait_for_selector("#sewe-ai-host")
        with ctx.expect_page() as np_:
            pg.evaluate(f"{shadow}.getElementById('match').click()")
        m = np_.value
        m.set_viewport_size({"width": W, "height": H})
        m.wait_for_load_state()
        m.wait_for_timeout(500)
        m.click("#run")
        m.wait_for_selector("#out:not([hidden])")
        m.evaluate("window.scrollTo(0, document.getElementById('out').offsetTop - 24)")
        m.wait_for_timeout(200)
        m.screenshot(path=str(OUT / "4-ai-match.png"))

        # 5. Profile
        o = ctx.new_page()
        o.goto(base + "options.html")
        o.wait_for_timeout(500)
        o.screenshot(path=str(OUT / "5-profile.png"))
        ctx.close()
    shutil.rmtree(pdir, ignore_errors=True)
    for f in sorted(OUT.glob("*.png")):
        im = Image.open(f)
        print(f.name, im.size)
        assert im.size == (W, H), f


if __name__ == "__main__":
    main()
