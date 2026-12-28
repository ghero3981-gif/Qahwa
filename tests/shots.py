"""Screenshots of the six cafe/lighting combinations (also used as room-creation previews) and the waiter.
Run after `npm run build`:  python3 tests/shots.py [previews|waiter]"""
import os, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

PORT = "4810"; URL = f"http://localhost:{PORT}/"
env = {**os.environ, "PORT": PORT, "DATA_FILE": tempfile.mktemp(), "SHUFFLE_MS": os.getenv("SHUFFLE_MS", "2500"),
       "WAITER_ARRIVE_MS": "3000", "WAITER_DELIVER_MS": "4000", "WAITER_COLLECT_MS": "14000"}
server = subprocess.Popen(["node", "build/server.js"], env=env, stdout=subprocess.DEVNULL)
for _ in range(50):
    try: urllib.request.urlopen(URL + "healthz"); break
    except Exception: time.sleep(0.1)
CAFES = ["قهوة شمس", "الأحمدي", "الخديوي"]; IDS = {"قهوة شمس": "shams", "الأحمدي": "ahmedy", "الخديوي": "khediwy"}
errors = []

def person(b, name, w, h, path=""):
    p = b.new_context(viewport={"width": w, "height": h}).new_page(); p.set_default_timeout(90000)
    p.on("pageerror", lambda e: errors.append(str(e))); p.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p.goto(URL + path); p.fill("input[aria-label='اسمك']", name); p.click("text=ادخل القهوة"); return p

def room(b, cafe, light, size_a=(390, 844), size_b=(900, 640)):
    a = person(b, "مينا", *size_a)
    a.click("nav >> text=اعمل روم"); a.select_option("label:has-text('القهوة') select", IDS[cafe])
    a.click(f".previews >> text={'قعدة عصاري' if light == 'asri' else 'قعدة سهرانين'}")
    a.click("text=افتح الروم"); a.wait_for_selector(".lobby"); code = a.inner_text(".lobby .code").strip()
    return a, code

def join(b, name, code, w, h, watch=False):
    p = person(b, name, w, h, f"?room={code}")
    p.click(f".modal >> button:text-is('{'اتفرج' if watch else 'العب'}')"); p.wait_for_selector(".bar"); return p

phase = lambda p, name: p.wait_for_function("n => window.__scene.view.waiter?.phase === n", arg=name)

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    if "previews" in sys.argv:
        for cafe in CAFES:
            for light in ["asri", "sahranin"]:
                a, _ = room(b, cafe, light, (800, 600)); time.sleep(2.5)
                a.add_style_tag(content=".bar,.lobby,.toast,.plate{display:none!important}"); time.sleep(0.5)
                a.screenshot(path=f"client/public/preview/{IDS[cafe]}-{light}.jpg", type="jpeg", quality=72)
                a.context.close()
    if "waiter" in sys.argv:
        a, code = room(b, "قهوة شمس", "asri")
        c = join(b, "كريم", code, 1100, 680); s = join(b, "متفرج", code, 1100, 680, True)
        a.click("text=ابدأ اللعب"); a.wait_for_selector("text=سيّق البلاطات")
        a.screenshot(path="test-shots/v2/shuffle-ready.png")
        c.click("text=سيّق البلاطات"); time.sleep(float(os.getenv("MID", "1"))); s.screenshot(path="test-shots/v2/shuffle-running.png")
        a.wait_for_function("() => window.__scene.view.game && !window.__scene.view.shuffle")
        phase(a, "ordering"); time.sleep(1); a.screenshot(path="test-shots/v2/menu.png"); c.screenshot(path="test-shots/v2/waiter-arrived.png")
        a.click("text=اطلب مشروبك"); c.click("text=اطلب مشروبك"); a.click("text=شاي سكر بره"); a.click("text=أكّد الطلب")
        c.click("text=قهوة كراميل"); c.click("text=أكّد الطلب")
        phase(a, "serving"); time.sleep(7); s.screenshot(path="test-shots/v2/serving.png")
        phase(a, "drinking"); time.sleep(6); a.screenshot(path="test-shots/v2/drinking-phone.png"); s.screenshot(path="test-shots/v2/drinking-top.png")
        phase(a, "collecting"); a.wait_for_function("() => !window.__scene.view.waiter")
        print("sounds:", sorted(set(c.evaluate("window.__sounds"))))
    print("errors:", errors[:8])
    b.close()
server.terminate()
