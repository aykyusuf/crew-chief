"""Tests for the UI agents' skills: only the two generic skills are preloaded; scripts/subagent-start.sh names the rest by
the project's platform (scripts/ui-lib.sh ui_platform) and by the brief's keys that scripts/ui-brief-check.sh leaves.
Run: python3 tests/test_ui_skills.py (needs jq)."""
import json
import os
import re
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
START = os.path.join(ROOT, "scripts", "subagent-start.sh")
GATE = os.path.join(ROOT, "scripts", "ui-brief-check.sh")
LIB = os.path.join(ROOT, "scripts", "ui-lib.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "ui-skills")
WEB_MOTION = ("crew-chief:animate", "crew-chief:choreograph", "crew-chief:remove-animations", "crew-chief:web-3d-perf", "crew-chief:animation-performance")
failures = []

if not shutil.which("jq"):
    print("skip: jq not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {detail}"))
    if not ok:
        failures.append(name)


def env(home, data):
    return {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data, "GIT_CEILING_DIRECTORIES": SCRATCH}


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").write(text)


def platform(d, brief=""):
    r = subprocess.run(["/bin/sh", "-c", '. "$1"; ui_platform "$2" "$3"', "sh", LIB, d, brief], capture_output=True, text=True,
                       env={"PATH": os.environ["PATH"], "GIT_CEILING_DIRECTORIES": SCRATCH, "CLAUDE_PLUGIN_ROOT": ROOT, "HOME": SCRATCH})
    return r.stdout.strip()


class World:
    def __init__(self, name, profile=None, installed=()):
        base = os.path.join(SCRATCH, name)
        self.home, self.data, self.proj = (os.path.join(base, x) for x in ("home", "data", "proj"))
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


def skills_line(out):
    m = re.search(r"^Skills: .*$", out, re.M)
    return m.group(0) if m else ""


def flutter_app(d):
    write(os.path.join(d, "pubspec.yaml"), "name: app\nenvironment:\n  sdk: '>=3.0.0 <4.0.0'\ndependencies:\n  flutter:\n    sdk: flutter\n")


def swiftui_app(d):
    write(os.path.join(d, "Package.swift"), "// swift-tools-version:5.9\nimport PackageDescription\n")
    write(os.path.join(d, "Sources", "App", "ContentView.swift"), "import Foundation\nimport SwiftUI\nstruct ContentView: View { var body: some View { Text(\"hi\") } }\n")


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        # --- platform detection ---
        d = os.path.join(SCRATCH, "plat")
        flutter_app(os.path.join(d, "flutter"))
        check("flutter: a pubspec with flutter as sdk", platform(os.path.join(d, "flutter")) == "flutter")
        write(os.path.join(d, "dart", "pubspec.yaml"), "name: cli\ndependencies:\n  args: ^2.0.0\n")
        check("a pure Dart pubspec is not flutter", platform(os.path.join(d, "dart")) == "unknown", platform(os.path.join(d, "dart")))
        swiftui_app(os.path.join(d, "swiftui"))
        check("swiftui: Package.swift and an import SwiftUI file", platform(os.path.join(d, "swiftui")) == "swiftui")
        write(os.path.join(d, "uikit", "App.xcodeproj", "project.pbxproj"), "x")
        write(os.path.join(d, "uikit", "App", "AppDelegate.swift"), "import UIKit\n")
        check("an Xcode project without import SwiftUI is not swiftui", platform(os.path.join(d, "uikit")) == "unknown", platform(os.path.join(d, "uikit")))
        write(os.path.join(d, "xc", "App.xcodeproj", "project.pbxproj"), "x")
        write(os.path.join(d, "xc", "App", "V.swift"), "import SwiftUI\n")
        check("swiftui: an .xcodeproj with an import SwiftUI file", platform(os.path.join(d, "xc")) == "swiftui")
        write(os.path.join(d, "web", "package.json"), "{}")
        check("web: package.json", platform(os.path.join(d, "web")) == "web")
        write(os.path.join(d, "static", "index.html"), "<html></html>")
        check("web: index.html", platform(os.path.join(d, "static")) == "web")
        os.makedirs(os.path.join(d, "empty"))
        check("empty folder: unknown", platform(os.path.join(d, "empty")) == "unknown")
        mono = os.path.join(d, "mono")
        write(os.path.join(mono, "README.md"), "x")
        flutter_app(os.path.join(mono, "mobile"))
        write(os.path.join(mono, "node_modules", "x", "package.json"), "{}")
        check("monorepo: the Flutter app one level down", platform(mono) == "flutter", platform(mono))
        mono2 = os.path.join(d, "mono2")
        write(os.path.join(mono2, "site", "package.json"), "{}")
        swiftui_app(os.path.join(mono2, "ios"))
        check("no root marker, sub-projects of several platforms, no brief: unknown", platform(mono2) == "unknown", platform(mono2))
        check("no root marker, several sub-projects: the brief's platform word picks web", platform(mono2, "web") == "web")
        check("no root marker, several sub-projects: a brief platform none has stays unknown", platform(mono2, "flutter") == "unknown")
        mono3 = os.path.join(d, "mono3")
        flutter_app(os.path.join(mono3, "app"))
        swiftui_app(os.path.join(mono3, "pkg"))
        check("a flutter app dir and a swift package dir, no root marker, no brief: unknown", platform(mono3) == "unknown", platform(mono3))
        ws = os.path.join(d, "workspace")
        write(os.path.join(ws, "package.json"), "{}")
        flutter_app(os.path.join(ws, "mobile"))
        check("root package.json + mobile/ Flutter, no brief: the root's own marker (web)", platform(ws) == "web", platform(ws))
        check("root package.json + mobile/ Flutter, flutter brief: flutter from one level down", platform(ws, "flutter") == "flutter", platform(ws, "flutter"))
        mixed = os.path.join(d, "mixed")
        flutter_app(mixed)
        write(os.path.join(mixed, "package.json"), "{}")
        check("mixed folder: flutter first by order", platform(mixed) == "flutter")
        check("mixed folder: brief says web", platform(mixed, "web") == "web")
        hidden = os.path.join(d, "hidden")
        write(os.path.join(hidden, ".cache", "package.json"), "{}")
        check("hidden subfolders are not a monorepo app", platform(hidden) == "unknown")

        # --- web ---
        w = World("web-lively", {"profile": "lively", "motion": 3, "refs": []})
        write(os.path.join(w.proj, "package.json"), "{}")
        out = w.run("crew-chief:ui-implementer", "Build the pricing table in src/Pricing.tsx, profile lively.")
        line = skills_line(out)
        check("web lively: preloaded two named, platform web", line.startswith("Skills: crew-chief:frontend-design and crew-chief:ui-ux-pro-max are preloaded. Platform: web."), line)
        check("web lively: profile skill and animation-performance (lively) named", "crew-chief:animate" in line and "crew-chief:animation-performance" in line, line)
        check("web lively: no thesvg or design-taste without trigger words", "thesvg" not in line and "design-taste" not in line, line)
        check("web: the profile's extra skills line stays", "Extra skills for this profile: crew-chief:animate" in out, out)

        w = World("web-calm", {"profile": "calm", "motion": 0, "refs": [], "pages": {"index.html": {"profile": "immersive"}}})
        write(os.path.join(w.proj, "package.json"), "{}")
        line = skills_line(w.run("crew-chief:ui-implementer", "Fix the button padding in src/Button.tsx, profile calm."))
        check("web calm, plain brief: only remove-animations", "crew-chief:remove-animations" in line and "animation-performance" not in line and "thesvg" not in line and "design-taste" not in line, line)
        line = skills_line(w.start("crew-chief:ui-implementer"))
        check("web calm, no brief recorded: still the profile skill", "crew-chief:remove-animations" in line and "animation-performance" not in line, line)
        for brief in ("Profile: calm | motion 0 | perf budget: no animation beyond focus and state changes; no animation library. Fix the button padding.",
                      "Calm: quiet, content-first, fast to load. Effective profile calm, motion band 0-1. Fix src/Card.tsx.",
                      "Lively: visible but light motion, smooth transitions / Canlı: görünür ama hafif hareket, akıcı geçişler. Profile calm, hareket 2.",
                      "Lively (Cost: some extra build and test work; slightly heavier than calm / Bedeli: biraz ek yapım ve test işi; sakinden biraz daha ağır), profile calm. Fix the card.",
                      "Kartları animasyonsuz ve hareketsiz bırak, without animation, profil calm."):
            line = skills_line(w.run("crew-chief:ui-implementer", brief))
            check(f"web: the plugin's own words, motion N and negations do not trigger ({brief[:30]})", "animation-performance" not in line, line)
        line = skills_line(w.run("crew-chief:ui-implementer", "Fix padding, profile immersive."))
        w2 = World("web-calm-nopages", {"profile": "calm", "motion": 0, "refs": []})
        write(os.path.join(w2.proj, "package.json"), "{}")
        line2 = skills_line(w2.run("crew-chief:ui-implementer", "Fix padding, profile immersive."))
        check("the brief's profile is used only when the file has page overrides", "crew-chief:web-3d-perf" in line and "web-3d-perf" not in line2 and "crew-chief:remove-animations" in line2, (line, line2))
        for brief, lang in (("Add a hero animation to Hero.tsx, profile calm.", "EN animation"), ("Add smooth transitions to the menu, profile calm.", "EN transitions"),
                            ("Menüye yumuşak geçişler ekle, profil calm.", "TR geçişler"), ("KARTLARA GEÇİŞ EKLE, profil calm.", "TR upper GEÇİŞ"),
                            ("Sayfaya Animasyon ekle, profil calm.", "TR Animasyon"), ("Make the cards animated, profile calm.", "EN animated")):
            line = skills_line(w.run("crew-chief:ui-implementer", brief))
            check(f"web: animation words name animation-performance ({lang})", "crew-chief:animation-performance" in line, line)
        for brief, lang in (("Put the client logos in the footer, profile calm.", "EN logos"), ("Use an svg icon set, profile calm.", "EN svg icon"),
                            ("Footer'a markaların ikonlarını ekle, profil calm.", "TR markaların ikonları"), ("Logoyu header'a koy, profil calm.", "TR Logoyu")):
            line = skills_line(w.run("crew-chief:ui-implementer", brief))
            check(f"web: logo words name thesvg ({lang})", "crew-chief:thesvg" in line, line)
        for brief in ("Tidy the form spacing in src/Form.tsx, profile calm.", "Form aralıklarını düzelt, profil calm.", "Make the page motionless and static, profile calm."):
            line = skills_line(w.run("crew-chief:ui-implementer", brief))
            check(f"web: no trigger word, none of the three ({brief[:24]})", all(s not in line for s in ("animation-performance", "thesvg", "design-taste")), line)
        for brief, lang in (("Design a landing page for the cafe, profile calm.", "EN landing"), ("Bir portfolio sitesi tasarla, profil calm.", "TR portfolio"),
                            ("Yeni site için tanıtım sayfası tasarla, profil calm.", "TR tanıtım sayfası"), ("Arayüzü yeniden tasarla, profil calm.", "TR redesign word (catalog)"),
                            ("Plan the redesign of the dashboard, profile calm.", "EN redesign")):
            line = skills_line(w.run("crew-chief:ui-designer", brief))
            check(f"web designer: design-taste-frontend on {lang}", "crew-chief:design-taste-frontend" in line, line)
        line = skills_line(w.run("crew-chief:ui-implementer", "Build the landing page hero, profile calm."))
        check("web implementer: never design-taste-frontend (designer only)", "design-taste" not in line, line)
        line = skills_line(w.run("crew-chief:ui-designer", "Design the settings screen, profile calm."))
        check("web designer: no design-taste-frontend without the words", "design-taste" not in line, line)

        out = w.run("crew-chief:ui-implementer", "Build Hero.tsx, profile immersive, logo ZZQMARK-7731 strip.")
        line = skills_line(out)
        check("the brief's profile wins over the file's default (page override)", "crew-chief:web-3d-perf" in line and "crew-chief:animation-performance" in line, line)
        check("the brief's text is never echoed", "ZZQMARK" not in out, out)
        bdir = os.path.join(w.data, "ui-brief")
        w.brief("crew-chief:ui-implementer", "ZZQMARK-7731 logo, profile calm.")
        stored = "".join(open(os.path.join(bdir, f)).read() for f in os.listdir(bdir))
        check("the stored keys hold only fixed names, not the brief", "ZZQMARK" not in stored and "skill crew-chief:thesvg" in stored, stored)
        check("the keys are consumed by the next start", "thesvg" in skills_line(w.start("crew-chief:ui-implementer")) and "thesvg" not in skills_line(w.start("crew-chief:ui-implementer")))
        w.brief("crew-chief:ui-implementer", "Logo strip, profile calm.")
        old = time.time() - 20 * 60
        for f in os.listdir(bdir):
            os.utime(os.path.join(bdir, f), (old, old))
        check("keys older than ten minutes are ignored", "thesvg" not in skills_line(w.start("crew-chief:ui-implementer")))
        w.brief("crew-chief:ui-implementer", "Logo strip, profile calm.", session="other")
        check("another session's keys are not used", "thesvg" not in skills_line(w.start("crew-chief:ui-implementer", session="s1")))
        w.brief("crew-chief:ui-designer", "Logo strip, profile calm.")
        check("a designer's keys do not reach an implementer start", "thesvg" not in skills_line(w.start("crew-chief:ui-implementer")))
        r = w.brief("crew-chief:ui-implementer", "Logo strip, profile calm.")
        r2 = subprocess.run(["/bin/sh", GATE], input=json.dumps({"session_id": "s1", "cwd": w.proj, "tool_name": "Agent", "tool_input": {"subagent_type": "crew-chief:ui-implementer", "prompt": "logo"}}),
                            capture_output=True, text=True, env={**env(w.home, w.data), "CREW_CHIEF_UI_GATE": "off"})
        check("keys are recorded with the gate off too", r2.returncode == 0 and "thesvg" in skills_line(w.start("crew-chief:ui-implementer")))
        w.start("crew-chief:ui-implementer")  # the second of those two calls
        r = w.brief("crew-chief:ui-implementer", "Restyle Hero.tsx with the logo strip.", session="s1")
        check("a call the gate holds leaves no pending start", r.returncode == 2 and not os.path.exists(os.path.join(bdir, "s1-implementer")), (r.returncode, os.listdir(bdir)))
        w.brief("crew-chief:ui-implementer", "Add an animation, profile calm.")
        r = w.brief("crew-chief:ui-implementer", "Restyle Hero.tsx with the logo strip.", session="s1", desc="second held call")
        line = skills_line(w.start("crew-chief:ui-implementer"))
        check("a held call after a passed one restores the passed one's keys only", r.returncode == 2 and "animation-performance" in line and "thesvg" not in line and not os.path.exists(os.path.join(bdir, "s1-implementer")), (line, os.listdir(bdir)))

        # parallel calls of one type: both starts get the union, then the file is gone
        w.brief("crew-chief:ui-implementer", "Logo strip in the footer, profile calm.")
        w.brief("crew-chief:ui-implementer", "Add a hero animation, profile calm.")
        a, b = skills_line(w.start("crew-chief:ui-implementer")), skills_line(w.start("crew-chief:ui-implementer"))
        check("two parallel briefs, two starts: both notes have the union", all("crew-chief:thesvg" in x and "crew-chief:animation-performance" in x for x in (a, b)), (a, b))
        check("after the batch the keys are used up", "thesvg" not in skills_line(w.start("crew-chief:ui-implementer")))
        write(os.path.join(bdir, "s1-implementer"), "skill crew-chief:evil\nskill other:x\nskill crew-chief:thesvg\nstarts 1\n")
        line = skills_line(w.start("crew-chief:ui-implementer"))
        check("a tampered handoff file: only briefTriggered skills are named", "evil" not in line and "other:x" not in line and "crew-chief:thesvg" in line, line)

        # --- flutter ---
        w = World("flutter", {"profile": "immersive", "motion": 8, "refs": []}, installed=("flutter", "flutter-ui", "unrelated"))
        flutter_app(w.proj)
        for agent in ("crew-chief:ui-implementer", "crew-chief:ui-designer"):
            out = w.run(agent, "Animate the onboarding screens with a hero transition and the brand logo, profile immersive, landing.")
            line = skills_line(out)
            check(f"{agent} flutter: installed Flutter skills named", "Platform: Flutter." in line and "flutter, flutter-ui" in line and "flutter-apply-architecture" not in line, line)
            check(f"{agent} flutter: no web motion skill anywhere, even with animation words", all(s not in out for s in WEB_MOTION), [s for s in WEB_MOTION if s in out])
            check(f"{agent} flutter: no thesvg or design-taste in the skills line", "thesvg" not in line and "design-taste" not in line, line)
            check(f"{agent} flutter: the framework motion line", "Flutter's own animation APIs" in out and "motion band" in out, out)
            check(f"{agent} flutter: no profile skills line, no real-3D web rule, native every-band line", "Extra skills for this profile" not in out and "Profile rule:" not in out and "platform's reduce-motion setting" in out, out)
        r = w.brief("crew-chief:implementer", "Restyle the login screen widget in lib/login_screen.dart.", session="held")
        check("gate held message on Flutter: no web profile skills listed", r.returncode == 2 and "crew-chief:animate" not in r.stderr and "Profile: immersive" in r.stderr, r.stderr)
        w = World("flutter-none", {"profile": "lively", "motion": 3, "refs": []})
        flutter_app(w.proj)
        out = w.run("crew-chief:ui-implementer", "Build the login screen, profile lively.")
        line = skills_line(out)
        check("flutter, none installed: says so, names the recommendation and how the user gets it", "No Flutter skill is installed" in line and "dart-flutter" in line and "flutter/agent-plugins" in line and "claude plugin install dart-flutter@dart-flutter" in line and "Do not install it yourself" in line, line)
        check("flutter, none installed: no web motion skill", all(s not in out for s in WEB_MOTION), out)

        # --- swiftui ---
        w = World("swiftui", {"profile": "lively", "motion": 3, "refs": []}, installed=("swiftui-pro",))
        swiftui_app(w.proj)
        out = w.run("crew-chief:ui-implementer", "Build SettingsView with a transition, profile lively.")
        line = skills_line(out)
        check("swiftui: the installed SwiftUI skill named, the other not", "Platform: SwiftUI." in line and "swiftui-pro" in line and "swiftui-expert-skill" not in line, line)
        check("swiftui: no web motion skill, the SwiftUI motion line", all(s not in out for s in WEB_MOTION) and "SwiftUI's own animation APIs" in out, out)

        # --- unknown (nothing detected) ---
        w = World("unknown", {"profile": "calm", "motion": 0, "refs": []}, installed=("flutter", "swiftui-pro"))
        for agent in ("crew-chief:ui-implementer", "crew-chief:ui-designer"):
            out = w.run(agent, "Fix the button padding and the card spacing, profile calm.")
            line = skills_line(out)
            check(f"{agent} unknown, plain brief: only the generic skills", "Platform: not detected. No other skill to load" in line, line)
            check(f"{agent} unknown, plain brief: nothing extra named", all(s not in line for s in WEB_MOTION + ("thesvg", "design-taste", "flutter", "swiftui-pro")), line)
            check(f"{agent} unknown: web wording kept for motion (only skills are restricted)", "platform's reduce-motion setting" not in out and "Extra skills for this profile" not in out, out)
        line = skills_line(w.run("crew-chief:ui-designer", "Design a landing page for the cafe, profile calm."))
        check("unknown + landing brief: web, design-taste-frontend for ui-designer", "Platform: web." in line and "crew-chief:remove-animations" in line and "crew-chief:design-taste-frontend" in line, line)
        line = skills_line(w.run("crew-chief:ui-implementer", "Build the landing page, profile calm."))
        check("unknown + landing brief: web, no design-taste-frontend for ui-implementer", "Platform: web." in line and "design-taste" not in line, line)
        line = skills_line(w.run("crew-chief:ui-implementer", "Yeni bir tanıtım sayfası yap, profil calm."))
        check("unknown + Turkish web words: web", "Platform: web." in line, line)
        out = w.run("crew-chief:ui-implementer", "Build the onboarding screens in Flutter, landing style, profile calm.")
        check("unknown + flutter in the brief: flutter behaviour (wins over web words)", "Platform: Flutter." in skills_line(out) and "flutter" in skills_line(out) and all(s not in out for s in WEB_MOTION), out)
        line = skills_line(w.run("crew-chief:ui-implementer", "Build the settings view in SwiftUI, profile calm."))
        check("unknown + SwiftUI in the brief: swiftui behaviour", "Platform: SwiftUI." in line and "swiftui-pro" in line, line)
        for brief in ("Hero transition page, profile calm.", "Make the settings screen look right on iOS and Android, profile calm."):
            line = skills_line(w.run("crew-chief:ui-implementer", brief))
            check(f"unknown + everyday words only stays unknown ({brief[:28]})", "Platform: not detected." in line, line)
        w = World("unknown-immersive", {"profile": "immersive", "motion": 8, "refs": []})
        out = w.run("crew-chief:ui-implementer", "Fix the padding, profile immersive.")
        line = skills_line(out)
        check("unknown + immersive profile: web motion skills", "Platform: web." in line and "crew-chief:web-3d-perf" in line and "crew-chief:animation-performance" in line and "Profile rule: immersive" in out, line)
        w = World("unknown-lively", {"profile": "lively", "motion": 3, "refs": []})
        check("unknown + lively profile (no brief): web", "crew-chief:animate" in skills_line(w.start("crew-chief:ui-implementer")))

        # --- other agent types are unaffected ---
        w = World("others", {"profile": "lively", "motion": 3, "refs": []})
        write(os.path.join(w.proj, "package.json"), "{}")
        for agent in ("crew-chief:implementer", "crew-chief:reviewer", "implementer"):
            w.brief(agent, "Restyle Hero.tsx with an animation and the logo, profile lively.")
            out = w.start(agent)
            check(f"{agent}: only the progress rule", out.startswith("crew-chief progress rule:") and "Skills:" not in out.split("Skills report:")[0] and "UI rules" not in out, out)
        check("other agent types leave no brief keys", not os.path.isdir(os.path.join(w.data, "ui-brief")) or os.listdir(os.path.join(w.data, "ui-brief")) == [], os.listdir(w.data))

        # --- the agent files preload exactly the two generic skills ---
        for name in ("ui-designer.md", "ui-implementer.md"):
            for path in (os.path.join(ROOT, "agents", name), os.path.join(ROOT, "skills", "crew-setup", "assets", "agents", name)):
                text = open(path).read()
                m = re.search(r"\nskills:\n((?:  - .+\n)+)", text)
                got = [l.strip()[2:].strip() for l in m.group(1).strip().split("\n")] if m else None
                check(f"{os.path.relpath(path, ROOT)}: preloads exactly the two generic skills", got == ["crew-chief:frontend-design", "crew-chief:ui-ux-pro-max"], got)
                check(f"{os.path.relpath(path, ROOT)}: tells the agent to load what the start note names", "every skill it names" in text and "If it names none, work with the two preloaded ones" in text and "already loaded" not in text)

        # --- every skill the new policy sections name exists ---
        pol = json.load(open(os.path.join(ROOT, "data", "ui-policy.json")))
        names = {k for k in pol["briefTriggered"] if not k.startswith("_")}
        names |= set(pol["platforms"]["webMotionSkills"]) | set(pol["platforms"]["web"]["designerOnly"]) | set(pol["platforms"]["web"]["redesign"])
        for v in pol["platforms"]["web"]["byProfile"].values():
            names |= set(v)
        missing = [n for n in names if not os.path.isfile(os.path.join(ROOT, "skills", n.split(":", 1)[1], "SKILL.md"))]
        check("every skill in platforms and briefTriggered is a skill folder of this plugin", not missing, missing)
        cats = {c["id"] for c in json.load(open(os.path.join(ROOT, "data", "skill-catalog.json")))["categories"]}
        check("platform catalog ids exist in the skill catalog", all(pol["platforms"][p]["catalog"] in cats for p in ("flutter", "swiftui")))
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
