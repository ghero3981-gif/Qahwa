"""Browser test of the built site. Each player is an isolated browser context (its own storage).
Run:  npm run build && python3 tests/e2e.py   (needs Playwright with Chromium)"""
import os, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "test-shots"; SHOTS.mkdir(exist_ok=True)
PORT = "4700"; URL = f"http://localhost:{PORT}/"
env = {**os.environ, "WAITER_ARRIVE_MS": "15000", "SHUFFLE_MS": "1500", "PORT": PORT, "DATA_FILE": str(Path(tempfile.mkdtemp()) / "db.json")}
env.pop("DATABASE_URL", None)
server = subprocess.Popen(["node", "build/server.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL)
for _ in range(50):
    try: urllib.request.urlopen(URL + "healthz"); break
    except Exception: time.sleep(0.1)

errors, results = [], []
def check(name, cond):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name, flush=True)

PHONE = dict(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=1)
DESK = dict(viewport={"width": 1100, "height": 680})

def person(browser, name, device, path=""):
    ctx = browser.new_context(**device)
    p = ctx.new_page()
    p.set_default_timeout(int(os.getenv('WAIT_MS', '90000')))
    p.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
    p.on("console", lambda m: m.type == "error" and errors.append(f"{name}: {m.text}"))
    p.goto(URL + path)
    p.fill("input[aria-label='اسمك']", name)
    p.click("text=ادخل القهوة")
    return p

def make_room(p, mode_label, cafe="shams", single=True):
    p.click("nav >> text=اعمل روم")
    p.click(f".segmented >> text='{mode_label}'")
    p.select_option("label:has-text('القهوة') select", cafe)
    if single:
        p.click(".segmented >> text=دور واحد")
    p.click("text=افتح الروم")
    p.wait_for_selector(".lobby")
    return p.inner_text(".lobby .code").strip()

def join(browser, name, device, code, watch=False):
    p = person(browser, name, device, f"?room={code}")
    p.click(f"dialog, .modal >> button:text-is('{'اتفرج' if watch else 'العب'}')")
    p.wait_for_selector(".bar")
    return p

def start(host, other):
    host.click("text=ابدأ اللعب")
    other.click("text=سيّق البلاطات")
    other.wait_for_function("() => window.__scene.view.game && !window.__scene.view.shuffle")

def can_draw(p):
    return p.evaluate("() => window.__scene.view.you.can.draw")

def status(p):
    return p.inner_text(".status") if p.locator(".status").count() else ""

def who_is_on(players):
    for _ in range(100):
        for p in players:
            if p.locator(".status.mine").count(): return p
        if any(p.locator(".scorecard, .banner.domina").count() for p in players): return None
        time.sleep(0.05)
    return None

def screen(p, kind, ident):
    return p.evaluate("([k,i]) => window.__scene.screenOf(k,i)", [kind, ident])

def playable(p):
    return p.evaluate("() => window.__scene.view.you.playable")

def hand(p):
    return p.evaluate("() => window.__scene.view.you.hand.map(t => t.id)")

def version(p):
    return p.evaluate("() => window.__scene.view.game.version")

def take_turn(p, raz3=False, drag=False):
    """Act through the real UI: tap or drag tiles on the canvas, or press the buttons."""
    v = version(p)
    if p.locator("button.magalli").count():
        p.click("button.magalli"); kind = "pass"
    elif can_draw(p):
        side = p.evaluate("() => window.__scene.view.game.drawSide")
        if not side:                                   # first draw of the round: look, then take
            pos = screen(p, "bone", "top" if v % 2 else "bottom")
            p.mouse.click(pos["x"], pos["y"]); p.click("text=خد دي")
        else:
            pos = screen(p, "bone", side); p.mouse.click(pos["x"], pos["y"])
        kind = "draw"
    else:
        m = playable(p)[0]; end = m["ends"][0]
        if raz3: p.click("button.raz3")
        pos = screen(p, "tile", m["id"])
        if drag:
            p.mouse.move(pos["x"], pos["y"]); p.mouse.down(); p.mouse.move(pos["x"], pos["y"] - 40, steps=4)
            target = screen(p, "end", end)
            p.mouse.move(target["x"], target["y"], steps=8); p.mouse.up(); kind = "drag"
        else:
            p.mouse.click(pos["x"], pos["y"])
            p.wait_for_function("e => !!window.__scene.screenOf('end', e)", arg=end)
            target = screen(p, "end", end)
            p.mouse.click(target["x"], target["y"]); kind = "tap"
    try:
        p.wait_for_function("v => window.__scene.view.game.version > v", arg=v)
    except Exception:
        p.screenshot(path=SHOTS / "failure.png")
        print("stuck:", kind, status(p), playable(p), hand(p), flush=True)
        raise
    return kind

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"])

    if not os.getenv("SKIP_1V1"):
        # ---- 1v1: phone against desktop -------------------------------------
        a = person(browser, "مينا", PHONE)
        a.screenshot(path=SHOTS / "01-home-phone.png")
        code = make_room(a, "١ ضد ١")
        b = join(browser, "كريم", DESK, code)
        start(a, b)
        time.sleep(1)
        check("1v1: phone and desktop in one room, 7 tiles each", len(hand(a)) == 7 and len(hand(b)) == 7)
        a.screenshot(path=SHOTS / "02-1v1-phone-holding.png"); b.screenshot(path=SHOTS / "03-1v1-desktop.png")
        a.click("text=على الترابيزة"); time.sleep(0.6)
        a.screenshot(path=SHOTS / "04-1v1-phone-table-mode.png")
        a.click("text=في إيدي")

        used, raz_ok, drawn, one_tile_waited, magalli_hidden = set(), None, 0, None, True
        for turn in range(120):
            p = who_is_on([a, b])
            if p is None: break
            moves = playable(p)
            if moves:
                if p.locator("button.magalli").count(): magalli_hidden = False
                if len(moves) == 1 and one_tile_waited is None:
                    v = version(p); time.sleep(1.2); one_tile_waited = version(p) == v
            raz = bool(moves) and turn >= 1 and raz_ok is None
            kind = take_turn(p, raz3=raz, drag=bool(moves) and turn % 4 == 2)
            used.add(kind)
            if raz:
                other = b if p is a else a
                other.wait_for_function("() => window.__sounds.includes('raz3')")
                raz_ok = "raz3" in p.evaluate("window.__sounds") or p.wait_for_function("() => window.__sounds.includes('raz3')") is not None
                time.sleep(0.1); other.screenshot(path=SHOTS / "05-after-raz3.png")
            if turn == 7:
                time.sleep(0.7); a.screenshot(path=SHOTS / "06-midgame-phone.png"); b.screenshot(path=SHOTS / "07-midgame-desktop.png")
        time.sleep(1)
        res = a.evaluate("window.__scene.view.game.result")
        check("1v1: round finished through the UI and both devices agree", res and res == b.evaluate("window.__scene.view.game.result"))
        check("tiles placed by tapping", "tap" in used)
        check("tiles placed by dragging", "drag" in used)
        check("RAZ3 chosen and heard on both devices", raz_ok)
        a.screenshot(path=SHOTS / "08-result.png")
        print("   actions used:", sorted(used), "| result:", res["kind"], "| single-tile wait observed:", one_tile_waited)
        a.context.close(); b.context.close()

        # ---- drawing from the boneyard ends ---------------------------------
        drew = False
        for attempt in range(12):
            a = person(browser, f"سيد{attempt}", DESK); code = make_room(a, "١ ضد ١")
            b = join(browser, f"علي{attempt}", PHONE, code); start(a, b)
            for _ in range(60):
                p = who_is_on([a, b])
                if p is None: break
                if can_draw(p):
                    time.sleep(0.5); p.screenshot(path=SHOTS / "09-draw.png")
                    before = len(hand(p)); take_turn(p); drew = len(hand(p)) == before + 1
                    break
                take_turn(p)
            a.context.close(); b.context.close()
            if drew: break
        check("1v1: drew by clicking an exposed end of the boneyard", drew)

    # ---- 2v2 with a spectator and private reveal ------------------------
    ps = [person(browser, "حسن", PHONE)]
    code = make_room(ps[0], "٢ ضد ٢", "khediwy")
    ps += [join(browser, n, DESK, code) for n in ("عمرو", "نور", "يوسف")]
    s = join(browser, "متفرج", DESK, code, watch=True)
    s2 = join(browser, "متفرج تاني", PHONE, code, watch=True)
    start(ps[0], ps[1]); s.wait_for_function("() => window.__scene.view.game"); time.sleep(1.2)
    check("2v2: four players with exactly 7 tiles, no boneyard", all(len(hand(p)) == 7 for p in ps) and s.evaluate("window.__scene.view.game.boneyard") == 0)
    check("spectator sees no hands", hand(s) == [] and s.evaluate("window.__scene.view.you.revealed.length") == 0)
    check("spectator camera looks straight down", abs(s.evaluate("window.__scene.camera.position.x")) < 0.1 and s.evaluate("window.__scene.camera.position.z") < 0.5)
    check("player camera is seated, not top-down", ps[1].evaluate("window.__scene.camera.position.z") > 8)
    s.click(".plate:has-text('حسن') >> text=اطلب تشوف بلاطه")
    ps[0].wait_for_selector(".notice"); ps[0].screenshot(path=SHOTS / "10-reveal-request.png")
    ps[0].click(".notice >> text=موافق")
    s.wait_for_function("() => window.__scene.view.you.revealed.length === 1")
    time.sleep(0.6); s.screenshot(path=SHOTS / "11-spectator-reveal.png")
    check("only the approved spectator sees that hand", s2.evaluate("window.__scene.view.you.revealed.length") == 0)
    ps[0].click(".watching button")
    s.wait_for_function("() => window.__scene.view.you.revealed.length === 0")
    check("player can revoke the reveal", True)
    s.click("button[aria-label='الشات']"); s.fill(".drawer input", "دور حلو"); s.click(".drawer >> text=ابعت"); s.click(".drawer button[aria-label='اقفل']")

    for turn in range(80):
        p = who_is_on(ps)
        if p is None: break
        take_turn(p, raz3=(turn == 5 and bool(playable(p))))
        if turn == 11:
            time.sleep(0.8); ps[0].screenshot(path=SHOTS / "12-2v2-phone.png"); s.screenshot(path=SHOTS / "13-spectator-topdown.png")
    s.wait_for_function("() => window.__scene.view.game.result")
    kind = s.evaluate("window.__scene.view.game.result.kind")
    time.sleep(1.2)
    if kind == "domino":
        check("دومنة! announced to all players and spectators", all("voice:domina" in p.evaluate("window.__sounds") for p in ps + [s, s2]))
    else:
        check("blocked round announces no دومنة", all("voice:domina" not in p.evaluate("window.__sounds") for p in ps + [s]))
    a0 = s.evaluate("JSON.stringify(window.__scene.view.game.chain)")
    check("2v2: every device shows the same table", all(p.evaluate("JSON.stringify(window.__scene.view.game.chain)") == a0 for p in ps + [s2]))
    for p in ps + [s, s2]: p.context.close()

    # ---- three players ---------------------------------------------------
    ps = [person(browser, "A", DESK)]
    code = make_room(ps[0], "١ ضد ١ ضد ١", "ahmedy")
    ps += [join(browser, "B", PHONE, code), join(browser, "C", PHONE, code)]
    start(ps[0], ps[1]); ps[2].wait_for_function("() => window.__scene.view.game"); time.sleep(1.2)
    tiles = sum((hand(p) for p in ps), [])
    check("1v1v1: 9 tiles each and no 0|0", len(tiles) == 27 == len(set(tiles)) and "0-0" not in tiles)
    ps[0].screenshot(path=SHOTS / "14-3p-desktop.png"); ps[1].screenshot(path=SHOTS / "15-3p-phone.png")
    ps[1].reload(); ps[1].wait_for_function("() => window.__scene?.view?.game")
    check("reload keeps the same seat and hand", len(hand(ps[1])) == 9)

    # ---- settings shown only where they apply ------------------------------
    p = person(browser, "D", PHONE); p.click("nav >> text=اعمل روم")
    hidden = p.locator("text=تلات لعيبة").count() == 0
    p.click(".segmented >> text='٢ ضد ٢'")
    check("2v2 counting options appear only for 2v2", hidden and p.locator("text=تلات لعيبة").count() == 1)
    p.click(".segmented >> button:text-is('رفع')")
    check("rafa rafa offers 100 / 150 / 200", all(p.locator(f".segmented >> button:text-is('{n} بنط')").count() == 1 for n in (100, 150, 200)))
    p.wait_for_function("() => [...document.querySelectorAll('.previews img')].every(i => i.complete && i.naturalWidth)")
    check("both lighting previews load", p.locator(".previews img").count() == 2)
    p.screenshot(path=SHOTS / "16-create-room.png")
    check("no browser errors", not errors)
    for e in errors[:10]: print("  ", e)
    browser.close()

server.terminate()
failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed else 0)
