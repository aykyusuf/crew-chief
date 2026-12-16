"""Tests for the false-alarm fixes in the UI gates: write outside the project (UIGATE-OUTSIDE-40), the hold-once key of
the Agent gate (UIGATE-KEY-41), docs-only briefs (UIGATE-NONCODE-42) and briefs for non-UI work that only mention UI
words (the uiGate trigger, 2026-11-27). Run: python3 tests/test_ui_gate_false_alarms.py (needs jq)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WRITE = os.path.join(ROOT, "scripts", "ui-write-check.sh")
BRIEF = os.path.join(ROOT, "scripts", "ui-brief-check.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "ui-gate-false-alarms")
failures = []

if not shutil.which("jq"):
    print("skip: jq not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {detail}"))
    if not ok:
        failures.append(name)


def world(name):
    base = os.path.join(SCRATCH, name)
    home, data, proj = (os.path.join(base, x) for x in ("home", "data", "proj"))
    for d in (home, data, proj):
        os.makedirs(d)
    return home, data, proj


def hook(script, home, data, proj, tool_input, tool, env_extra=None):
    env = {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data, "GIT_CEILING_DIRECTORIES": SCRATCH}
    env.update(env_extra or {})
    payload = json.dumps({"session_id": "s1", "cwd": proj, "tool_name": tool, "tool_input": tool_input})
    return subprocess.run(["/bin/sh", script], input=payload, capture_output=True, text=True, env=env)


def write(h, d, p, path, env_extra=None):
    return hook(WRITE, h, d, p, {"file_path": path, "content": "<h1>x</h1>"}, "Write", env_extra)


def agent(h, d, p, prompt, desc="", atype="implementer"):
    return hook(BRIEF, h, d, p, {"subagent_type": atype, "prompt": prompt, "description": desc}, "Agent")


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    outside = tempfile.mkdtemp(prefix="uigate-outside-")
    try:
        # 1) write outside the project
        h, d, p = world("outside")
        out_page = os.path.join(outside, "scratch.html")
        r = write(h, d, p, out_page)
        check("outside-project .html passes", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        check("outside-project write remembers nothing", not os.path.exists(os.path.join(d, "ui-gate")))
        check("a /tmp path outside the project passes", write(h, d, p, "/tmp/uigate-x/a.html").returncode == 0)
        check("a path outside the project and outside TMPDIR passes too", write(h, d, p, "/custom-tmp/a.html", {"TMPDIR": "/custom-tmp"}).returncode == 0)
        # a project that itself lives in a temp folder is still gated
        tproj = os.path.join(outside, "repo")
        os.makedirs(tproj)
        subprocess.run(["git", "init", "-q", tproj], check=True, env={k: v for k, v in os.environ.items() if k != "GIT_CEILING_DIRECTORIES"})
        other = tempfile.mkdtemp(prefix="uigate-other-")
        try:
            tenv = {"GIT_CEILING_DIRECTORIES": os.path.dirname(outside)}
            r = write(h, d, tproj, os.path.join(tproj, "a.html"), tenv)
            check("a UI file in a git repo created under the temp dir is held", r.returncode == 2, f"{r.returncode} {r.stderr!r}")
            check("a file in another temp folder outside that repo passes", write(h, d, tproj, os.path.join(other, "a.html"), tenv).returncode == 0)
        finally:
            shutil.rmtree(other, ignore_errors=True)
        page = os.path.join(p, "index.html")
        r = write(h, d, p, page)
        check("inside-project .html without a profile is still held", r.returncode == 2 and "no UI profile yet" in r.stderr, f"{r.returncode} {r.stderr!r}")
        r = write(h, d, p, page)
        check("identical retry inside the project passes", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        check("a relative path is inside the project (held)", write(*world("rel"), "src/a.html").returncode == 2)
        h2, d2, p2 = world("gitroot")
        sub = os.path.join(p2, "web")
        os.makedirs(sub)
        subprocess.run(["git", "init", "-q", p2], check=True)
        check("git root, cwd below it: a file at the root is inside (held)", write(h2, d2, sub, os.path.join(p2, "a.html")).returncode == 2)
        check("git root, cwd below it: a sibling folder outside the repo passes", write(h2, d2, sub, os.path.join(outside, "a.html")).returncode == 0)

        # 2) the hold-once key: agent type + description + cwd
        UI = "Restyle src/components/Hero.tsx and src/styles/app.css: bigger heading."
        h, d, p = world("key")
        r = agent(h, d, p, UI, desc="Restyle hero")
        check("key: first call held", r.returncode == 2, f"{r.returncode}")
        r = agent(h, d, p, UI + " Reworded: also the footer, different text entirely.", desc="Restyle hero")
        check("key: same description, different prompt -> passes (held only once)", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        r = agent(h, d, p, UI, desc="Restyle the footer")
        check("key: different description -> held again", r.returncode == 2, f"{r.returncode}")
        r = agent(h, d, p, UI, desc="Restyle hero", atype="mechanic")
        check("key: different agent type -> held again", r.returncode == 2, f"{r.returncode}")
        h4, d4, p4 = world("key3")
        a = agent(h4, d4, p4, UI, desc="Restyle hero")
        p4b = os.path.join(SCRATCH, "key3", "proj-b")
        os.makedirs(p4b)
        b = agent(h4, d4, p4b, UI, desc="Restyle hero")
        check("key: same call from another cwd is held separately", a.returncode == 2 and b.returncode == 2, f"{a.returncode} {b.returncode}")

        # 3) docs-only briefs
        h, d, p = world("docs")
        notui = [
            "Research the UI/UX of three competitors. Do not write code. Write the findings to docs/research/ui-notes.md",
            "Araştırma yap: ekran akışları ve gezinme. Kod yazma. Sonucu docs/ekranlar.md dosyasına yaz.",
            "Plan the settings screen redesign, no code. Output only reports/settings-plan.md",
            "Kaynak kod değiştirme. Dashboard için arayüz önerilerini docs/NOTES.md içine yaz.",
            "Research the login screen of three apps. Do not write code. Output: docs/PLAN.md",
            "Research only: how do other apps lay out the login screen? Do not modify source. Put it in docs/login.md",
        ]
        for i, text in enumerate(notui):
            r = agent(h, d, p, text, desc="notes %d" % i)
            check(f"docs-only brief is not UI: {text[:50]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode}")
        ui = [
            "Build the settings screen in Settings.tsx",
            "Ayarlar ekranını yap, Settings.vue dosyasında. Yeni bir buton ekle.",
            "Redesign the landing page and update docs/changelog.md afterwards.",
            "Do not write code in docs; build the dashboard in Dashboard.tsx and update docs/ui.md",
            "Research the settings screen UX. Do not write code. Write docs/PLAN.md and also src/App.tsx",
            "Research the settings screen UX. Do not write code. Write docs/PLAN.md and README.md",
            "Research the settings screen UX. Do not write code. Summarise the findings for the dashboard design.",
            "Kaynak kod değiştirme. Dashboard için arayüz önerilerini NOTES.md içine yaz.",
            "Araştırma yap: ekran akışları ve ui-profile.json yapısı. Kod yazma. Sonucu docs/ekranlar.md dosyasına yaz.",
            "No code review needed. Restyle the login screen: src/styles/login.css",
        ]
        for i, text in enumerate(ui):
            r = agent(h, d, p, text, desc="ui %d" % i)
            check(f"genuine UI brief is still UI: {text[:50]!r}", r.returncode == 2, f"{r.returncode}")

        # 4) non-UI work that mentions UI words: held 16 times on implementer-hard before the uiGate trigger (2026-11-27)
        h, d, p = world("words")
        notui = [
            "Add stack entries for Vue, Svelte, Tailwind, Electron and Tauri to data/stacks.json, detect them in scripts/stack-lib.sh and extend tests/test_stacks.py. Run python3 tests/test_stacks.py.",
            "React Native and Expo notes: update data/stacks.json and docs/guide/stacks.md, keep docs/rehber/stacks.md in parity. No UI code.",
            "Fix the UI registry lookup in scripts/ui-lib.sh (ui_platform_order) and add a case to tests/test_ui_platforms.py for a Tauri plus Electron monorepo.",
            "Update docs/guide/ui.md and docs/rehber/ui.md for the new Tailwind and Vue stack notes, then run tests/test_docs_links.py.",
            "Extend scripts/ui-lib.sh so a brief that lists .svelte and .vue extensions in prose is not a UI file; tests in tests/test_ui_brief_check.py.",
            "In Sources/Engine/Renderer.swift fix the frame pacing; the SwiftUI layer stays untouched. Run swift test in Packages/Engine/.",
            "Electron main process: move the IPC handlers in src/main/ipc.ts to src/main/handlers/ and add tests in test/main/ipc.test.ts.",
            "Svelte, Vue and Tailwind detection: edit data/skill-catalog.json and tools/build_assets.py, then run node --test tests/*.test.mjs.",
            "Stack notes: add Vue, Tailwind, Electron, Tauri and React Native to data/stacks.json and scripts/stack-lib.sh, extend tests/test_stacks.py, update docs/guide/stacks.md and docs/rehber/stacks.md, and add a line to CHANGELOG.md and CHANGELOG.tr.md.",
            # review of 2026-11-27: a UI noun used as a measure or an API is not UI work; root .md files are not UI files
            "Create the screen size constants in tests/helpers/devices.py",
            "Make sure the page count in api/report.py is correct",
            "Build the screen recording feature in src/recorder/capture.ts",
            "Update docs/guide/ui.md and README.md for the new stack notes",
            "Add an entry to CHANGELOG.md for the stack notes",
        ]
        for i, text in enumerate(notui):
            r = agent(h, d, p, text, desc="impl %d" % i, atype="crew-chief:implementer-hard")
            check(f"non-UI work with UI words passes: {text[:50]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        ui = [
            "Build the settings page for the Electron app in src/renderer/Settings.vue and add its store in src/store/settings.ts.",
            "Redesign the landing page hero; the copy lives in data/copy.json and the build in scripts/build.sh.",
            "Restyle src/styles/app.scss and run tests/test_build.py.",
            "Ayarlar ekranını yeniden tasarla; veriler data/settings.json içinde.",
            "Port the settings screen to SwiftUI: Sources/App/SettingsView.swift.",
            "Add the onboarding UI in lib/onboarding/onboarding_screen.dart and its tests in test/onboarding_test.dart.",
            "Make the dashboard darker.",
            # review of 2026-11-27: real UI briefs whose files are .js/.ts/.dart/.swift/.kt in UI or plain folders
            "Fix the layout bug on mobile in components/Header.js",
            "Update lib/main.dart: change the app theme colours and the AppBar style",
            "Add a settings screen in Flutter at lib/screens/settings.dart",
            "Create a SwiftUI view for the profile at Sources/App/Profile.swift",
            "Change the button colour in ios/App/Settings.swift",
            "Android: add a Compose ProfileScreen in app/src/main/java/com/x/ui/Profile.kt",
            "Implement the onboarding carousel in src/components/Onboarding.js",
            "Add a hover effect to the cards in src/styles/cards.ts (styled-components)",
            "Implement the onboarding flow UI in app/onboarding/index.ts",
            "Make the dashboard responsive and update src/lib/format.ts for the dates",
            "Ekrana bir buton ekle: lib/ui/profil.dart",
            "Giriş ekranına koyu tema ekle (lib/auth/login.dart)",
            "Ayarlar sayfasındaki butonların rengini değiştir, kod lib/settings/settings.dart",
        ]
        for i, text in enumerate(ui):
            r = agent(h, d, p, text, desc="uiw %d" % i, atype="crew-chief:implementer-hard")
            check(f"UI work is still held: {text[:50]!r}", r.returncode == 2, f"{r.returncode}")
        # 5) review of 2026-11-28 (46 briefs run, 17 misjudged; wording rewritten here): view words inside non-view file
        # names, database and Django views, Turkish pagination and page count, test files, an explicit "no UI", and
        # missed UI briefs (a far noun, form, flow, Turkish verbs)
        h, d, p = world("review3")
        notui = [
            'Fix the N+1 query in ReviewRepository.kt and add a unit test.',
            'Add retry logic to InterviewScheduler.swift when the calendar API times out.',
            'Fix the off-by-one in lib/src/pager.dart so the last page of results loads.',
            'Add a computed isAdult property to Sources/App/UserViewModel.swift.',
            'Move the order total calculation into lib/viewmodels/order_vm.dart.',
            'Create a Postgres view for monthly order totals in db/migrations/0042_monthly_totals.sql.',
            'Add a SQL view that joins orders and customers for the reporting job.',
            'Update the order list view in orders/views.py to filter by status and add pagination.',
            'Sipariş listesine sayfalama ekle (api/orders.py içinde).',
            'Rapor sayfası sayısını hesaplayan fonksiyonu düzelt: services/report.py.',
            'Update the widget tests for the cart bloc in test/cart_bloc_test.dart.',
            'Refactor the checkout service to retry failed payments; no UI involved.',
            'Ödeme servisine yeniden deneme ekle, UI olmadan.',
            'Kuyruk işleyicisini hızlandır; arayüzle ilgisi yok.',
            'Add form validation to api/signup.py for the email field.',
            'Update the auth flow in server/auth.py to refresh tokens.',
            'Refactor ReviewRepository.kt to use Kotlin Flow.',
        ]
        for i, text in enumerate(notui):
            r = agent(h, d, p, text, desc="r3n %d" % i, atype="crew-chief:implementer-hard")
            check(f"review 3, not UI, passes: {text[:60]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        ui = [
            'Add a dark mode toggle to the settings screen.',
            'Restyle the login form.',
            'Polish the checkout flow.',
            'Temasını koyu renge çevir.',
            'Sayfa başlığını büyüt.',
            'Ayarlar ekranındaki butonları küçült.',
            'Port the settings screen to SwiftUI: Sources/App/SettingsView.swift.',
            'Add the onboarding UI in lib/onboarding/onboarding_screen.dart and its tests in test/onboarding_test.dart.',
            'Fix the spacing in lib/features/home/home_page.dart.',
            'Wire the save button in app/src/main/java/com/x/ProfileScreen.kt.',
            'Update the profile header in Sources/App/ProfileView.swift.',
            'Restyle the order list view in orders/templates/list.html.',
            'Build the settings screen; no UI tests needed.',
        ]
        for i, text in enumerate(ui):
            r = agent(h, d, p, text, desc="r3u %d" % i, atype="crew-chief:implementer-hard")
            check(f"review 3, UI, held: {text[:60]!r}", r.returncode == 2, f"{r.returncode}")
        # 6) 2026-12-01: a pure research brief to general-purpose was held as UI. "ön yüz" (frontend, but here the front
        # face of a charm) alone was a UI keyword, and a notes or data file in a folder that is not a nonUiFolders one
        # (arastirma/, research/, notes/) did not count as non-UI.
        h, d, p = world("research")
        with open(os.path.join(ROOT, "tests", "fixtures", "ui-gate-research-x1.txt"), encoding="utf-8") as f:
            x1 = f.read()
        r = agent(h, d, p, x1, desc="X1 araştırma", atype="general-purpose")
        check("research brief X1 (ön yüz of a charm, docs/…/X1.md) is not UI", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        notui = [
            "Araştırma: three.js ile font konturlarından 3D mesh üretme yolları ve render maliyeti; bileşen başına üçgen bütçesi. "
            "Birincil kaynaklarla karşılaştır. Çıktı: arastirma/2026-12-01/R1.md, kaynak listesi arastirma/2026-12-01/R1-kaynaklar.json. Kod yazma.",
            "Research how silhouette inflation (silüet şişirme) turns a 2D outline into a mesh for real-time render in three.js; compare "
            "animation-free approaches and responsive LOD. Sources only, no code. Write research/inflation/notes.md and research/inflation/sources.csv.",
            "Survey font rendering for 3D text: SDF vs mesh glyphs, kerning, CSS-like outlines. Read notes/fonts/W2.md first; put the result "
            "in notes/fonts/W3.md and the table in notes/fonts/W3.yaml.",
        ]
        for i, text in enumerate(notui):
            r = agent(h, d, p, text, desc="research %d" % i, atype="general-purpose")
            check(f"research brief naming notes files in a plain folder passes: {text[:50]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        r = agent(h, d, p, "Charm'ın ön yüzeyini oluştur; src/mesh/front.ts", desc="surface", atype="crew-chief:implementer-hard")
        check("ön yüzey (front surface) with a work verb is not UI", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        ui = [
            "Uygulamanın ön yüzünü geliştir: giriş akışı ve profil.",
            "Build the ön yüz page for the shop.",
            "Landing sayfası yap.",
            "Ön yüz tarafında yeni bir ayarlar sayfası oluştur.",
            "Redesign the landing page; the copy lives in content/copy.json and notes in notes/plan.md.",
        ]
        for i, text in enumerate(ui):
            r = agent(h, d, p, text, desc="rui %d" % i, atype="general-purpose")
            check(f"UI brief with ön yüz or a notes file is still held: {text[:50]!r}", r.returncode == 2, f"{r.returncode}")
        # 7) 2026-12-02: pure research and browser verification briefs that write docs/…/*.json were held: "ekran
        # görüntüsü" (screenshot) put ekran next to a verb, and "open the page ... add/update the result" put page next to
        # a weak verb. A brief that says it is not UI work passes (noUi); in browser context (named files all non-UI, a
        # browser word) the browser words drop out and a weak verb counts with page only in its object position.
        h, d, p = world("browser")
        notui = [
            "Web araştırma: Chrome'da (mcp__claude-in-chrome__navigate) bu sayfaları aç, arama kutusuna sorguyu yaz, ekran görüntüsü al; "
            "sonuçları docs/research-2026-12-02/r1.json dosyasına yaz. UI geliştirme değil, kod yazma yok.",
            "This is not UI work: open each URL with mcp__claude-in-chrome__get_page_text and record whether the quote appears in "
            "docs/research-2026-12-02/check.json.",
            "Research only: compare the pricing pages of three vendors and update docs/research/pricing.json.",
            "UI işi değil: tarayıcıda sayfaları gez, bulguları docs/arastirma/bulgular.json içine güncelle.",
            "Use mcp__claude-in-chrome__find to read the pricing page and add each plan to docs/pricing/plans.json.",
            "Open the browser tab, take a screenshot of the page, update docs/verify/results.json.",
            "Ekran görüntüsü ekle: docs/verify/sonuc.json",
            "Tarayıcıda her sayfayı aç ve bulguları docs/verify/sonuc.json dosyasına ekle.",
        ]
        for i, text in enumerate(notui):
            for atype in ("general-purpose", "crew-chief:implementer-hard"):
                r = agent(h, d, p, text, desc="browser-n %d %s" % (i, atype), atype=atype)
                check(f"research or browser check brief passes ({atype}): {text[:60]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")
        ui = [
            "Build the settings page and test it in Chrome.",
            "Build the settings page, check it in Chrome, log the result in docs/qa/results.json.",
            "Add a settings page and check it in the browser; notes in docs/plan.md.",
            "Ayarlar sayfasını güncelle, Chrome'da kontrol et; notlar docs/qa/notlar.md içinde.",
            "Ayarlar sayfasını oluştur, Chrome'da ekran görüntüsü al, sonucu docs/qa/r.json dosyasına yaz.",
            "Fix the page header and verify it in Chrome; record it in docs/qa/r.json.",
        ]
        for i, text in enumerate(ui):
            r = agent(h, d, p, text, desc="browser-u %d" % i, atype="general-purpose")
            check(f"UI brief that mentions a browser is still held: {text[:60]!r}", r.returncode == 2, f"{r.returncode}")
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
        shutil.rmtree(outside, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
