"""Tests for the platform registry of the UI rules (data/ui-policy.json "platforms"): detection per platform, the start
note's polish, check and motion text per platform, the user policy override, and the web output staying byte for byte
what it was before the registry (tests/fixtures/ui-web-golden.json, recorded from the code of commit 4f796c2).
Run: python3 tests/test_ui_platforms.py (needs jq). python3 tests/test_ui_platforms.py --record rewrites the golden file:
only do that on purpose, after a web text change you meant to make."""
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
START = os.path.join(ROOT, "scripts", "subagent-start.sh")
GATE = os.path.join(ROOT, "scripts", "ui-brief-check.sh")
LIB = os.environ.get("CREW_TEST_UI_LIB") or os.path.join(ROOT, "scripts", "ui-lib.sh")  # a scratch copy, to prove a test fails
SCRATCH = os.path.join(ROOT, ".test-tmp", "ui-platforms")
GOLDEN = os.path.join(ROOT, "tests", "fixtures", "ui-web-golden.json")
failures = []

if not shutil.which("jq"):
    print("skip: jq not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {str(detail)[:1500]}"))
    if not ok:
        failures.append(name)


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").write(text)


def env(home, data):
    return {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data, "GIT_CEILING_DIRECTORIES": SCRATCH}


class World:
    def __init__(self, name, profile=None, installed=()):
        self.base = os.path.join(SCRATCH, name)
        self.home, self.data, self.proj = (os.path.join(self.base, x) for x in ("home", "data", "proj"))
        for d in (self.home, self.data, self.proj):
            os.makedirs(d)
        for s in installed:
            write(os.path.join(self.home, ".claude", "skills", s, "SKILL.md"), "x")
        if profile is not None:
            write(os.path.join(self.proj, ".crew-chief", "ui-profile.json"), json.dumps(profile))

    def brief(self, agent, prompt, session="s1", desc="ui work"):
        payload = json.dumps({"session_id": session, "cwd": self.proj, "tool_name": "Agent", "tool_input": {"subagent_type": agent, "prompt": prompt, "description": desc}})
        return subprocess.run(["/bin/sh", GATE], input=payload, capture_output=True, text=True, env=env(self.home, self.data))

    def start(self, agent, session="s1"):
        payload = json.dumps({"session_id": session, "agent_type": agent, "agent_id": "a1", "cwd": self.proj})
        r = subprocess.run(["/bin/sh", START], input=payload, capture_output=True, text=True, env=env(self.home, self.data))
        if r.returncode != 0 or r.stderr:
            check(f"{agent}: exit 0, no stderr", False, f"rc={r.returncode} {r.stderr!r}")
        return json.loads(r.stdout)["hookSpecificOutput"]["additionalContext"] if r.stdout.strip() else ""

    def run(self, agent, prompt=None, session="s1"):
        if prompt is not None:
            self.brief(agent, prompt, session)
        return self.start(agent, session)

    def main_text(self):
        r = subprocess.run(["/bin/sh", "-c", '. "$1"; ui_main_text "$2" "$(ui_policy "$3")"', "sh", LIB, self.proj, ROOT],
                           capture_output=True, text=True, env=env(self.home, self.data))
        return r.stdout

    def norm(self, text):
        for p in (os.path.realpath(self.base), self.base):
            text = text.replace(p, "<W>")
        for p in (os.path.realpath(ROOT), ROOT):
            text = text.replace(p, "<ROOT>")
        return text


def web_cases():
    """The web (and web-like unknown) outputs whose text must not change. Each case builds its own world."""
    out = {}
    w = World("g-web-lively", {"profile": "lively", "motion": 3, "refs": [".crew-chief/refs/a.png"]})
    write(os.path.join(w.proj, "package.json"), "{}")
    out["implementer web lively, animation and logo brief"] = w.norm(w.run("crew-chief:ui-implementer", "Build the pricing table in src/Pricing.tsx with an animation and the client logos, profile lively."))
    out["designer web lively, landing brief"] = w.norm(w.run("crew-chief:ui-designer", "Design a landing page for the cafe, profile lively."))
    out["scout web"] = w.norm(w.start("crew-chief:ui-scout"))
    out["main text web with profile"] = w.norm(w.main_text())
    r = w.brief("crew-chief:implementer", "Restyle Hero.tsx with the logo strip.", session="held")
    out["gate held web (writer)"] = w.norm(r.stderr) + f"\nexit {r.returncode}"
    w = World("g-web-immersive", {"profile": "calm", "motion": 0, "refs": [], "notes": "n", "pages": {"index.html": {"profile": "immersive", "motion": 9}}})
    write(os.path.join(w.proj, "index.html"), "<html></html>")
    out["implementer web pages, immersive brief"] = w.norm(w.run("crew-chief:ui-implementer", "Build index.html hero, profile immersive, motion 9."))
    r = w.brief("crew-chief:ui-implementer", "Fix the header in index.html.", session="held2", desc="no profile named")
    out["gate held web (no profile)"] = w.norm(r.stderr) + f"\nexit {r.returncode}"
    w = World("g-unknown-lively", {"profile": "lively", "motion": 3, "refs": []})
    out["implementer unknown + lively"] = w.norm(w.start("crew-chief:ui-implementer"))
    w = World("g-unknown-calm", {"profile": "calm", "motion": 0, "refs": []})
    out["implementer unknown + calm, plain brief"] = w.norm(w.run("crew-chief:ui-implementer", "Fix the button padding, profile calm."))
    out["designer unknown + calm, plain brief"] = w.norm(w.run("crew-chief:ui-designer", "Fix the card spacing, profile calm."))
    out["main text unknown with profile"] = w.norm(w.main_text())
    w = World("g-noprofile")
    write(os.path.join(w.proj, "package.json"), "{}")
    out["main text web without profile"] = w.norm(w.main_text())
    out["implementer web without profile"] = w.norm(w.run("crew-chief:ui-implementer", "Build the footer, profile lively."))
    w = World("g-next", {"profile": "immersive", "motion": 8, "refs": []})
    write(os.path.join(w.proj, "package.json"), json.dumps({"name": "site", "dependencies": {"next": "15.0.0", "react": "19.0.0", "react-dom": "19.0.0", "three": "0.170.0"}, "devDependencies": {"vite": "6.0.0"}}))
    write(os.path.join(w.proj, "index.html"), "<html></html>")
    out["implementer next+index.html immersive"] = w.norm(w.run("crew-chief:ui-implementer", "Build the hero scene in app/page.tsx, profile immersive."))
    out["designer next+index.html redesign"] = w.norm(w.run("crew-chief:ui-designer", "Plan the redesign of the dashboard, profile immersive."))
    out["main text next"] = w.norm(w.main_text())
    w = World("g-mixed", {"profile": "lively", "motion": 4, "refs": []})
    write(os.path.join(w.proj, "pubspec.yaml"), "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n")
    write(os.path.join(w.proj, "package.json"), "{}")
    out["implementer mixed flutter+package.json, web brief"] = w.norm(w.run("crew-chief:ui-implementer", "Fix the tailwind classes of the website header, profile lively."))
    w = World("g-gate-unknown", {"profile": "immersive", "motion": 8, "refs": []})
    r = w.brief("crew-chief:mechanic", "Restyle the settings screen buttons.", session="held3")
    out["gate held unknown (writer)"] = w.norm(r.stderr) + f"\nexit {r.returncode}"
    w = World("g-user-checklist", {"profile": "calm", "motion": 1, "refs": []})
    write(os.path.join(w.proj, "package.json"), "{}")
    write(os.path.join(w.home, ".claude", "crew-chief-ui.json"), json.dumps({"polishChecklist": {"items": ["USERITEM one", "USERITEM two"]}, "bannedDefaults": ["Comic Sans"]}))
    out["implementer web, user policy overrides the checklist"] = w.norm(w.run("crew-chief:ui-implementer", "Fix the footer links, profile calm."))
    return out


WEB_ONLY = ("text-wrap", "tabular-nums", "-webkit-font-smoothing", "transition: all", "ui-shot.mjs", "scroll reveal", "parallax", "WebGL", "prefers-reduced-motion")


def platform(d, brief="", home=None):
    r = subprocess.run(["/bin/sh", "-c", '. "$1"; ui_platform "$2" "$3"', "sh", LIB, d, brief], capture_output=True, text=True,
                       env={"PATH": os.environ["PATH"], "GIT_CEILING_DIRECTORIES": SCRATCH, "CLAUDE_PLUGIN_ROOT": ROOT, "HOME": home or SCRATCH})
    if r.stderr:
        check(f"ui_platform {os.path.basename(d)}: no stderr", False, r.stderr)
    return r.stdout.strip()


def pkg(d, deps):
    write(os.path.join(d, "package.json"), json.dumps({"name": "x", "dependencies": deps}))


def flutter_app(d):
    write(os.path.join(d, "pubspec.yaml"), "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n")


def swiftui_app(d):
    write(os.path.join(d, "App.xcodeproj", "project.pbxproj"), "x")
    write(os.path.join(d, "App", "ContentView.swift"), "import SwiftUI\nstruct ContentView: View { var body: some View { Text(\"hi\") } }\n")


def android_compose(d):
    write(os.path.join(d, "settings.gradle.kts"), 'include(":app")\n')
    write(os.path.join(d, "build.gradle.kts"), "plugins {\n  alias(libs.plugins.android.application) apply false\n}\n")
    write(os.path.join(d, "gradle", "libs.versions.toml"), '[plugins]\nandroid-application = { id = "com.android.application", version.ref = "agp" }\n[libraries]\ncompose-bom = { group = "androidx.compose", name = "compose-bom" }\n')
    write(os.path.join(d, "app", "build.gradle.kts"), "plugins { alias(libs.plugins.android.application) }\nandroid { buildFeatures { compose = true } }\n")
    write(os.path.join(d, "app", "src", "main", "AndroidManifest.xml"), "<manifest/>\n")


def android_xml(d):
    write(os.path.join(d, "settings.gradle"), "include ':app'\n")
    write(os.path.join(d, "app", "build.gradle"), "apply plugin: 'com.android.application'\n")
    write(os.path.join(d, "app", "src", "main", "AndroidManifest.xml"), "<manifest/>\n")
    write(os.path.join(d, "app", "src", "main", "res", "layout", "main.xml"), "<LinearLayout/>\n")


def expo_app(d):
    pkg(d, {"expo": "~52.0.0", "expo-router": "~4.0.0", "react-native": "0.76.0", "react": "18.3.1"})
    write(os.path.join(d, "app.json"), json.dumps({"expo": {"name": "x"}}))


def kmp_app(d):
    write(os.path.join(d, "settings.gradle.kts"), 'include(":composeApp")\n')
    write(os.path.join(d, "gradle", "libs.versions.toml"), '[plugins]\nkotlinMultiplatform = { id = "org.jetbrains.kotlin.multiplatform", version.ref = "kotlin" }\ncomposeMultiplatform = { id = "org.jetbrains.compose", version.ref = "cmp" }\nandroidApplication = { id = "com.android.application", version.ref = "agp" }\n')
    write(os.path.join(d, "composeApp", "build.gradle.kts"), "plugins { alias(libs.plugins.kotlinMultiplatform) }\n")
    write(os.path.join(d, "composeApp", "src", "androidMain", "AndroidManifest.xml"), "<manifest/>\n")
    write(os.path.join(d, "iosApp", "iosApp", "ContentView.swift"), "import SwiftUI\n")


def detection():
    d = os.path.join(SCRATCH, "plat")
    cases = [("flutter", flutter_app, "flutter"), ("swiftui", swiftui_app, "swiftui"), ("compose", android_compose, "android"),
             ("xmlviews", android_xml, "android"), ("expo", expo_app, "expo"),
             ("expo-appjson-only", lambda p: (pkg(p, {"react-native": "0.76.0"}), write(os.path.join(p, "app.json"), '{"expo": {}}')), "expo"),
             ("bare-rn", lambda p: (pkg(p, {"react-native": "0.76.0", "react": "18.3.1"}), write(os.path.join(p, "metro.config.js"), "")), "react-native"),
             ("rn-web-only", lambda p: pkg(p, {"react-native-web": "0.19.0", "react": "18.3.1"}), "web"),
             ("expo-router-not-expo", lambda p: pkg(p, {"next": "15", "expo-router-docs": "1"}), "web"),
             ("capacitor", lambda p: (pkg(p, {"@capacitor/core": "6.0.0", "react": "18"}), write(os.path.join(p, "capacitor.config.ts"), "export default {}")), "capacitor"),
             ("ionic", lambda p: pkg(p, {"@ionic/react": "8.0.0"}), "capacitor"),
             ("kmp", kmp_app, "kmp"),
             ("web", lambda p: pkg(p, {"next": "15", "react": "19"}), "web"),
             ("web-with-app-config", lambda p: (pkg(p, {"vite": "6"}), write(os.path.join(p, "app.config.ts"), "export const port = 3000\n")), "web"),
             ("expo-app-config", lambda p: (pkg(p, {"react": "18"}), write(os.path.join(p, "app.config.ts"), "export default { expo: { name: 'x' } }\n")), "expo"),
             ("static", lambda p: write(os.path.join(p, "index.html"), "<html/>"), "web")]
    for name, make, want in cases:
        p = os.path.join(d, name)
        os.makedirs(p, exist_ok=True)
        make(p)
        got = platform(p)
        check(f"detect {name}: {want}", got == want, got)
    os.makedirs(os.path.join(d, "empty"))
    check("detect empty folder: unknown", platform(os.path.join(d, "empty")) == "unknown")
    p = os.path.join(d, "gradle-server")
    write(os.path.join(p, "build.gradle.kts"), 'plugins { kotlin("jvm") ; id("org.springframework.boot") }\n')
    check("a Kotlin server (gradle, no Android plugin) is not android", platform(p) == "unknown", platform(p))
    # a monorepo: no root marker, an Expo app and a web site one level down
    mono = os.path.join(d, "mono")
    write(os.path.join(mono, "README.md"), "x")
    expo_app(os.path.join(mono, "mobile"))
    pkg(os.path.join(mono, "site"), {"next": "15"})
    check("monorepo expo + web, no brief: ambiguous, unknown", platform(mono) == "unknown", platform(mono))
    check("monorepo expo + web, brief names expo: expo", platform(mono, "expo") == "expo", platform(mono, "expo"))
    check("monorepo expo + web, brief names react native and react (web): expo is not named, the web word picks web", platform(mono, "react-native web") == "web", platform(mono, "react-native web"))
    solo = os.path.join(d, "solo")
    expo_app(os.path.join(solo, "app"))
    check("one expo app one level down (its package.json is not also web): expo", platform(solo) == "expo", platform(solo))
    ws = os.path.join(d, "ws")
    pkg(ws, {"turbo": "2"})
    pkg(os.path.join(ws, "native"), {"react-native": "0.76.0"})
    check("root web + bare RN one level down, brief 'react native' (also the web word react): react-native by priority", platform(ws, "web react-native") == "react-native", platform(ws, "web react-native"))
    check("root web + bare RN one level down, no brief: the root's web", platform(ws) == "web", platform(ws))
    mixed = os.path.join(d, "mixed")
    flutter_app(mixed)
    pkg(mixed, {"vite": "6"})
    check("mixed flutter + package.json: flutter first", platform(mixed) == "flutter")
    # a symlinked marker that points at a device is not read (no hang), a regular one is
    link = os.path.join(d, "link")
    os.makedirs(link)
    try:
        os.symlink("/dev/zero", os.path.join(link, "pubspec.yaml"))
        check("a pubspec.yaml symlinked to /dev/zero: not read, not flutter", platform(link) == "unknown", platform(link))
    except OSError:
        pass


def skills_line(out):
    m = re.search(r"^Skills: .*$", out, re.M)
    return m.group(0) if m else ""


NATIVE = [
    # name, maker, label, platform polish, check words, reduce-motion words, installed-skill demo, recommendation words
    ("flutter", flutter_app, "Flutter", ["48x48 dp", "44x44 pt", "SDK 35"], ["flutter test", "matchesGoldenFile", "flutter screenshot -d <id> --out=.crew-chief/check/<name>.png", "not a desktop or Chrome target"],
     ["MediaQuery.disableAnimations", "AccessibilityFeatures.reduceMotion"], "flutter-ui", ["dart-flutter", "claude plugin install dart-flutter@dart-flutter"]),
    ("swiftui", swiftui_app, "SwiftUI", ["44x44 pt"], ["xcrun simctl list devices booted", "xcrun simctl io <udid> screenshot"],
     ["reduce-motion environment value (check its exact name", "zooming, scaling and peripheral motion"], "swiftui-pro",
     ["npx skills add https://github.com/twostraws/swiftui-agent-skill --skill swiftui-pro", "swiftui-expert-skill"]),
    ("compose", android_compose, "Android (Jetpack Compose or XML views)", ["48x48 dp", "8 dp", "SDK 35", " sp "], ["adb devices", "exec-out screencap -p", "Paparazzi or Roborazzi", "do not add either library"],
     ["animator duration scale", "not verified"], "jetpack-compose-performance", ["android skills add <name>", "Android CLI", "basic Compose practice is not covered"]),
    ("xmlviews", android_xml, "Android (Jetpack Compose or XML views)", ["48x48 dp"], ["exec-out screencap -p"], ["animator duration scale"], None, ["android skills add <name>"]),
    ("expo", expo_app, "React Native (Expo)", ["48x48 dp", "44x44 pt"], ["maestro", "takeScreenshot", "xcrun simctl io <udid> screenshot", "exec-out screencap -p"],
     ["AccessibilityInfo.isReduceMotionEnabled()", "reduceMotionChanged"], "expo-router",
     ["npx skills@latest add expo/skills --skill '*'", "npx skills@latest add callstackincubator/agent-skills --skill react-native-best-practices"]),
    ("bare-rn", lambda p: pkg(p, {"react-native": "0.76.0"}), "React Native", ["48x48 dp"], ["maestro", "takeScreenshot"], ["AccessibilityInfo.isReduceMotionEnabled()"],
     "react-native-best-practices", ["react-native-best-practices"]),
    ("kmp", kmp_app, "Kotlin or Compose Multiplatform (Android and iOS)", ["48x48 dp", "44x44 pt", "Android and the iOS hints"], ["exec-out screencap -p", "xcrun simctl io <udid> screenshot"],
     ["animator duration scale", "Reduce Motion"], None, ["android skills add <name>"]),
]
MOBILE_SHARED = ("safe area", "200 percent", "hard-coded colour", "back follow the platform's own conventions", "check them on the platform")
CHECK_SHARED = ("mkdir -p .crew-chief/check", "never a physical device unless the brief says so", "adb -s <serial>", "flutter -d <id>", "never uninstall the app or clear its data", "adb uninstall", "pm clear", "report the error instead", "visual check NOT run: <reason>", "never claim a visual check you did not do", ".crew-chief/check/", "never into the project source", "open each with Read", "do not record or update reference images", "band check")


def notes():
    for name, make, label, polish, checks, reduce, demo, rec in NATIVE:
        w = World(f"n-{name}", {"profile": "lively", "motion": 5, "refs": []})
        make(w.proj)
        out = w.run("crew-chief:ui-implementer", "Build the settings screen with an animation and the brand logo, profile lively, landing.")
        line = skills_line(out)
        check(f"{name}: platform label in the start note", f"Platform: {label}." in line, line)
        check(f"{name}: its polish checklist", f"Polish checklist for {label} (native" in out and all(x in out for x in polish), [x for x in polish if x not in out])
        check(f"{name}: the shared mobile polish items", all(x in out for x in MOBILE_SHARED), [x for x in MOBILE_SHARED if x not in out])
        check(f"{name}: its check method", f"Visual check on {label} before you report done (mandatory" in out and all(x in out for x in checks), [x for x in checks if x not in out])
        check(f"{name}: the shared check rules, 'visual check NOT run' included", all(x in out for x in CHECK_SHARED), [x for x in CHECK_SHARED if x not in out])
        check(f"{name}: native motion bands and its reduce-motion rule", f"Motion bands for {label}" in out and "shared-element transitions" in out and "platform's reduce-motion setting" in out
              and all(x in out for x in reduce) and "50 ms (short1) to 1000 ms (extraLong4)" in out, [x for x in reduce if x not in out])
        check(f"{name}: the native ban list, not the web font bans", "the platform's system font is fine" in out and "system font stack" not in out and "Inter as the font" not in out and "hard-coded colours" in out, out)
        check(f"{name}: none of the web-only items", not any(x in out for x in WEB_ONLY), [x for x in WEB_ONLY if x in out])
        check(f"{name}: no web skills named", all(s not in line for s in ("crew-chief:animate", "animation-performance", "thesvg", "design-taste", "web-3d-perf")), line)
        check(f"{name}: none installed: one recommendation line with the install command", "skill is installed. Recommended: " in line and all(x in line for x in rec) and "Do not install it yourself" in line, line)
        out = w.run("crew-chief:ui-designer", "Design the settings screen, profile lively.")
        check(f"{name} designer: native bands and polish, no visual check, nothing web-only", "Motion bands for " in out and "Polish checklist for " in out and "Visual check" not in out
              and not any(x in out for x in WEB_ONLY), [x for x in WEB_ONLY if x in out])
        r = w.brief("crew-chief:implementer", "Restyle the settings screen buttons.", session="held")
        check(f"{name}: the gate's held message names the platform, no web profile skills", r.returncode == 2 and f"Platform: {label}." in r.stderr
              and "Extra skills for this profile" not in r.stderr and "crew-chief:animate" not in r.stderr, r.stderr)
        w0 = World(f"n-{name}-noprofile")
        make(w0.proj)
        r = w0.brief("crew-chief:implementer", "Restyle the settings screen buttons.", session="held")
        check(f"{name}: the gate's no-profile message has no web profile inference", r.returncode == 2 and "There is no UI profile yet" in r.stderr and "react-three" not in r.stderr and "gsap" not in r.stderr, r.stderr)
        check(f"{name}: the main session text names the platform", f"Platform: {label}. The UI agents get its own polish checklist" in w.main_text())
        if demo:
            w2 = World(f"n-{name}-installed", {"profile": "lively", "motion": 5, "refs": []}, installed=(demo, "unrelated"))
            make(w2.proj)
            line = skills_line(w2.start("crew-chief:ui-implementer"))
            check(f"{name}: an installed skill is named, no recommendation", f"Load now with the Skill tool: {demo}" in line and "Recommended" not in line and "unrelated" not in line, line)

    # the generic native fallback: nothing detected, a brief that says mobile app
    w = World("n-generic", {"profile": "lively", "motion": 5, "refs": []})
    out = w.run("crew-chief:ui-implementer", "Build the onboarding of our mobile app, profile lively.")
    line = skills_line(out)
    check("generic: a mobile-app brief on an empty folder gives the generic native text", "Platform: native app (platform not recognised). No other skill to load" in line
          and "Polish checklist for native app" in out and "Visual check on native app" in out and "visual check NOT run" in out and not any(x in out for x in WEB_ONLY), line)
    out = w.run("crew-chief:ui-implementer", "Make the settings screen look right on iOS and Android, profile lively.")
    check("generic: everyday words only keep the old unknown behaviour", "Platform: web." in skills_line(out) and "ui-shot.mjs" in out, skills_line(out))
    w = World("n-generic-calm", {"profile": "calm", "motion": 0, "refs": []})
    out = w.run("crew-chief:ui-implementer", "Fix the card spacing, profile calm.")
    check("unknown + calm, plain brief: the old unknown behaviour (web wording, no native text)", "Platform: not detected." in skills_line(out) and "Polish checklist (" in out and "Visual check on" not in out)
    for brief, want in (("Build the settings screen in Jetpack Compose, profile calm.", "Android"), ("Build it with React Native, profile calm.", "React Native"),
                        ("Use expo-router for the tabs, profile calm.", "React Native (Expo)"), ("A Compose Multiplatform screen, profile calm.", "Kotlin or Compose")):
        line = skills_line(w.run("crew-chief:ui-implementer", brief))
        check(f"unknown + an explicit framework word picks it ({want})", f"Platform: {want}" in line, line)
    for brief in ("Docker compose up, then fix the login form, profile calm.", "A landing page for the tech expo, profile calm.", "Kotlin backend admin form, profile calm."):
        line = skills_line(w.run("crew-chief:ui-implementer", brief))
        check(f"everyday words do not pick a native platform ({brief[:24]})", "Android" not in line and "Expo" not in line, line)

    # capacitor: web texts plus the app-shell items
    w = World("n-capacitor", {"profile": "lively", "motion": 3, "refs": []})
    pkg(w.proj, {"@capacitor/core": "6.0.0"})
    out = w.run("crew-chief:ui-implementer", "Build the settings page, profile lively.")
    check("capacitor: web skills, web checklist and ui-shot, plus the touch and safe-area items", "Platform: web (Capacitor or Ionic app)." in skills_line(out) and "crew-chief:animate" in skills_line(out)
          and "text-wrap" in out and "ui-shot.mjs" in out and "in the app shell (Capacitor or Ionic on a phone): touch targets are at least 48x48 dp" in out and "safe area" in out, out)


def macos():
    """review fix 2026-11-28: a SwiftUI app for the Mac only is swiftui-macos (window screenshot, Mac polish, no phone items);
    iOS only and both targets stay swiftui, unless the brief says Mac."""
    d = os.path.join(SCRATCH, "mac")
    def app(name, files):
        p = os.path.join(d, name)
        write(os.path.join(p, "App", "ContentView.swift"), "import SwiftUI\n")
        for rel, text in files.items():
            write(os.path.join(p, rel), text)
        return p
    MAC_PBX = "SDKROOT = macosx;\nMACOSX_DEPLOYMENT_TARGET = 14.0;\n"
    IOS_PBX = "SDKROOT = iphoneos;\nIPHONEOS_DEPLOYMENT_TARGET = 17.0;\n"
    cases = [
        ("mac pbxproj", {"App.xcodeproj/project.pbxproj": MAC_PBX}, "swiftui-macos"),
        ("mac SUPPORTED_PLATFORMS", {"App.xcodeproj/project.pbxproj": "SUPPORTED_PLATFORMS = macosx;\n"}, "swiftui-macos"),
        ("mac project.yml (XcodeGen, LSUIElement)", {"project.yml": "targets:\n  Adalmon:\n    type: application\n    platform: macOS\n    info:\n      properties:\n        LSUIElement: true\n"}, "swiftui-macos"),
        ("mac project.yml deployment target", {"project.yml": "options:\n  deploymentTarget:\n    macOS: \"14.0\"\n"}, "swiftui-macos"),
        ("mac Package.swift", {"Package.swift": "let p = Package(name: \"A\", platforms: [.macOS(.v14)])\n"}, "swiftui-macos"),
        ("ios pbxproj", {"App.xcodeproj/project.pbxproj": IOS_PBX}, "swiftui"),
        ("ios Package.swift", {"Package.swift": "let p = Package(name: \"A\", platforms: [.iOS(.v17)])\n"}, "swiftui"),
        ("both pbxproj", {"App.xcodeproj/project.pbxproj": IOS_PBX + MAC_PBX}, "swiftui"),
        ("both Package.swift", {"Package.swift": "let p = Package(name: \"A\", platforms: [.iOS(.v17), .macOS(.v14)])\n"}, "swiftui"),
        ("both project.yml", {"project.yml": "targets:\n  A:\n    type: application\n    platform: [macOS, iOS]\n"}, "swiftui"),
        ("mac without a SwiftUI import", {"App.xcodeproj/project.pbxproj": MAC_PBX, "App/ContentView.swift": "import AppKit\n"}, "unknown"),
    ]
    for name, files, want in cases:
        got = platform(app(name.replace(" ", "-"), files))
        check(f"macOS detect {name}: {want}", got == want, got)
    both = app("both-brief", {"App.xcodeproj/project.pbxproj": IOS_PBX + MAC_PBX})
    w = World("mac-brief", {"profile": "calm", "motion": 2, "refs": []})
    for rel, text in {"App.xcodeproj/project.pbxproj": IOS_PBX + MAC_PBX, "App/ContentView.swift": "import SwiftUI\n"}.items():
        write(os.path.join(w.proj, rel), text)
    line = skills_line(w.run("crew-chief:ui-implementer", "Restyle the settings window of the macOS app, profile calm."))
    check("both targets + a Mac brief: swiftui-macos", "Platform: SwiftUI (macOS)." in line, line)
    line = skills_line(w.run("crew-chief:ui-implementer", "Restyle the settings screen, profile calm."))
    check("both targets + a plain brief: swiftui (iOS)", "Platform: SwiftUI." in line, line)
    w = World("mac-note", {"profile": "lively", "motion": 5, "refs": []})
    for rel, text in {"App.xcodeproj/project.pbxproj": MAC_PBX, "App/ContentView.swift": "import SwiftUI\n"}.items():
        write(os.path.join(w.proj, rel), text)
    out = w.run("crew-chief:ui-implementer", "Build the preferences window, profile lively.")
    label = "SwiftUI (macOS)"
    check("macOS: label, Mac polish, window screenshot, NOT run rule",
          f"Platform: {label}." in out and f"Polish checklist for {label} (native" in out and f"Visual check on {label}" in out
          and all(x in out for x in ("screencapture -x -o -l <windowid>", "Screen Recording permission", "visual check NOT run: <reason>", "menu bar", "minimum size",
                                       "toolbar", "sidebar", "focus ring", "hover", "dark mode", "VoiceOver", "keyboard", f"Motion bands for {label}")), out)
    phone = ("xcrun simctl", "44x44 pt", "48x48 dp", "touch target", "safe area", "notch", "Dynamic Island", "on a phone", "emulator", "adb", "Material")
    check("macOS: no phone items", not any(x in out for x in phone), [x for x in phone if x in out])
    check("macOS: none of the web-only items", not any(x in out for x in WEB_ONLY), [x for x in WEB_ONLY if x in out])
    check("macOS: the swiftui skills stay (recommendation of swiftui-pro)", "swiftui-pro" in skills_line(out), skills_line(out))
    check("macOS: the main session text names the Mac platform", f"Platform: {label}. The UI agents get its own polish checklist" in w.main_text())
    out = w.run("crew-chief:ui-designer", "Design the preferences window, profile lively.")
    check("macOS designer: Mac bands and polish, no phone items", f"Motion bands for {label}" in out and "menu bar" in out and not any(x in out for x in phone), [x for x in phone if x in out])


def review_fixes():
    # M1: a react native prompt with both a React Native and a web React skill installed keeps the UI main text
    w = World("r-hint", {"profile": "lively", "motion": 3, "refs": []}, installed=("react-native-best-practices", "vercel-react-best-practices"))
    pkg(w.proj, {"react-native": "0.76.0"})
    r = subprocess.run(["/bin/sh", os.path.join(ROOT, "scripts", "skill-hint.sh")], input=json.dumps({"session_id": "h1", "cwd": w.proj, "prompt": "build the react native settings screen with a button", "hook_event_name": "UserPromptSubmit"}),
                       capture_output=True, text=True, env=env(w.home, w.data))
    check("M1: the UI main text survives two other skill hints", "UI task." in r.stdout and "react-native-best-practices" in r.stdout, r.stdout + r.stderr)
    # M2: every npx skills install command installs at user level, without a prompt
    cat = json.load(open(os.path.join(ROOT, "data", "skill-catalog.json")))
    pol = json.load(open(os.path.join(ROOT, "data", "ui-policy.json")))
    cmds = [x["install"] for c in cat["categories"] for x in c.get("recommend", [])]
    cmds += [x["install"] for k, v in pol["platforms"].items() if isinstance(v, dict) for x in v.get("skills", {}).get("recommend", [])]
    bad = [c for c in cmds for part in c.split("` or `") if "npx skills" in part and not part.rstrip().endswith("-g -a claude-code -y")]
    check("M2: no npx skills install command lacks -g -a claude-code -y", cmds and not bad, bad)
    # L3: android-compose is informational, never offered with a command to run
    ac = [c for c in cat["categories"] if c["id"] == "android-compose"][0]
    check("L3: android-compose has no recommend (not offered at session start), only info naming the Android CLI", "recommend" not in ac and "android skills add <name>" in ac["info"], ac)
    check("L3: no install command anywhere runs android skills add --all", not any("--all" in c for c in cmds), cmds)
    # L4a: a root package.json with react-native, a web brief picks web; a bare React brief keeps react-native
    w = World("r-rnroot", {"profile": "calm", "motion": 0, "refs": []})
    pkg(w.proj, {"react-native": "0.76.0"})
    line = skills_line(w.run("crew-chief:ui-implementer", "Build the landing page with css, profile calm."))
    check("L4a: RN root + a web brief (landing page, css): web", "Platform: web." in line, line)
    line = skills_line(w.run("crew-chief:ui-implementer", "Build the React settings component, profile calm."))
    check("L4a: RN root + 'React component' only: react-native", "Platform: React Native." in line, line)
    # L4b: mobile app words pick the generic native text only where there are no markers at all
    w = World("r-mono", {"profile": "calm", "motion": 0, "refs": []})
    expo_app(os.path.join(w.proj, "mobile"))
    pkg(os.path.join(w.proj, "site"), {"next": "15"})
    line = skills_line(w.run("crew-chief:ui-implementer", "Build the onboarding of our mobile app, profile calm."))
    check("L4b: an ambiguous monorepo + 'mobile app': not the generic native app", "Platform: not detected." in line, line)


def user_policy():
    home = os.path.join(SCRATCH, "user-home")
    write(os.path.join(home, ".claude", "crew-chief-ui.json"), json.dumps({"platforms": {
        "unity": {"label": "Unity", "detect": {"priority": 5, "any": [{"file": "ProjectSettings/ProjectVersion.txt"}]},
                  "polish": ["UNITYPOLISH item"], "check": ["UNITYCHECK run the play mode test"], "reduceMotion": "UNITYREDUCE", "motion": "Motion: UNITYMOTION."},
        "flutter": {"polish": ["MYFLUTTERITEM"]},
        "bad1": "a string", "bad2": {"label": "Bad2", "detect": {"any": "not a list", "priority": "x"}},
        "bad3": {"label": "Bad3", "detect": {"priority": 1, "any": [{"file": "/etc/passwd"}, {"file": "../x"}, {"file": "a", "grep": "(["}, {"file": 5}]}},
        "sneaky": {"label": "Sneaky", "detect": {"priority": 0, "any": [{"file": ".?/SIBLING-MARKER"}]}},
        "web": None, "evil id!": {"label": "E", "detect": {"priority": 0, "any": [{"file": "*"}]}},
        "briefWords": {"unity": ["unity"]}}}))
    d = os.path.join(SCRATCH, "user-plat")
    write(os.path.join(d, "unity", "ProjectSettings", "ProjectVersion.txt"), "m_EditorVersion: 6000.0\n")
    check("user policy: a made-up platform is detected by its markers", platform(os.path.join(d, "unity"), home=home) == "unity", platform(os.path.join(d, "unity"), home=home))
    write(os.path.join(d, "bad", "a"), "x")
    write(os.path.join(d, "SIBLING-MARKER"), "x")  # reachable as bad/../SIBLING-MARKER through the .? glob
    write(os.path.join(d, "x"), "x")  # reachable as bad/../x
    write(os.path.join(d, "bad", "package.json"), "{}")
    check("user policy: malformed entries (bad regex, absolute or .. paths, a bad id, web: null) are ignored, web stays", platform(os.path.join(d, "bad"), home=home) == "web", platform(os.path.join(d, "bad"), home=home))
    w = World("u-unity", {"profile": "lively", "motion": 5, "refs": []})
    w.home = home
    write(os.path.join(w.proj, "ProjectSettings", "ProjectVersion.txt"), "x")
    out = w.run("crew-chief:ui-implementer", "Build the pause menu, profile lively.")
    check("user policy: the start note uses the made-up platform's texts", "Platform: Unity." in skills_line(out) and all(x in out for x in ("UNITYPOLISH item", "UNITYCHECK", "UNITYREDUCE", "Motion: UNITYMOTION.", "visual check NOT run"))
          and not any(x in out for x in WEB_ONLY), out)
    w = World("u-unity-brief", {"profile": "lively", "motion": 5, "refs": []})
    w.home = home
    check("user policy: the user's brief word picks the platform when nothing is detected", "Platform: Unity." in skills_line(w.run("crew-chief:ui-implementer", "Build the Unity menu, profile lively.")))
    w = World("u-flutter", {"profile": "lively", "motion": 5, "refs": []})
    w.home = home
    flutter_app(w.proj)
    out = w.start("crew-chief:ui-implementer")
    check("user policy: overriding one field of a shipped platform", "MYFLUTTERITEM" in out and "200 percent" in out and "MediaQuery.disableAnimations" in out, out)
    a = World("u-web", {"profile": "lively", "motion": 3, "refs": []})
    b = World("u-web-plain", {"profile": "lively", "motion": 3, "refs": []})
    a.home = home
    for x in (a, b):
        pkg(x.proj, {"react": "19"})
    oa, ob = a.norm(a.run("crew-chief:ui-implementer", "Build the footer, profile lively.")), b.norm(b.run("crew-chief:ui-implementer", "Build the footer, profile lively."))
    check("user policy with malformed entries: the web note is the same as without the file", oa == ob, _diff(ob, oa))


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        if "--record" not in sys.argv:
            detection()
            notes()
            user_policy()
            macos()
            review_fixes()
        cases = web_cases()
        if "--record" in sys.argv:
            os.makedirs(os.path.dirname(GOLDEN), exist_ok=True)
            with open(GOLDEN, "w") as f:
                json.dump(cases, f, indent=1, ensure_ascii=False, sort_keys=True)
                f.write("\n")
            print(f"recorded {len(cases)} cases to {GOLDEN}")
            return
        golden = json.load(open(GOLDEN))
        check("web golden: the same cases", sorted(golden) == sorted(cases), (sorted(golden), sorted(cases)))
        for k in sorted(golden):
            check(f"web golden unchanged: {k}", cases.get(k) == golden[k], _diff(golden[k], cases.get(k, "")))
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


def _diff(a, b):
    import difflib
    return "\n".join(difflib.unified_diff(a.splitlines(), b.splitlines(), "golden", "now", lineterm="", n=1))


main()
