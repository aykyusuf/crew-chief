"""Tests for scripts/agent-tier-check.sh (the PreToolUse Agent gate: research and reading briefs go to researcher or
deep-reader, not to general-purpose). Run: python3 tests/test_agent_tier_check.py (needs jq)."""
import json
import os
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOOK = os.path.join(ROOT, "scripts", "agent-tier-check.sh")
UI_GATE = os.path.join(ROOT, "scripts", "ui-brief-check.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "agent-tier-check")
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


def run(world_, prompt, desc="research", agent="general-purpose", sid="s1", env_extra=None, raw=None, script=HOOK, with_data=True):
    home, data, proj = world_
    env = {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "GIT_CEILING_DIRECTORIES": SCRATCH}
    if with_data:
        env["CLAUDE_PLUGIN_DATA"] = data
    env.update(env_extra or {})
    tool_input = {"prompt": prompt, "description": desc}
    if agent is not None:
        tool_input["subagent_type"] = agent
    payload = raw if raw is not None else json.dumps({"session_id": sid, "cwd": proj, "tool_name": "Agent", "tool_input": tool_input})
    return subprocess.run(["/bin/sh", script], input=payload, capture_output=True, text=True, env=env)


WEB = "Research which three.js loaders support Draco compression. Use WebSearch, quote the official docs with the URL. Output docs/research/draco.md"
READ = "Read all files under lib/ and count how many call the payment API; summarise per module."


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        w = world("basic")
        r = run(w, WEB)
        check("a web research brief to general-purpose is held once: exit 2", r.returncode == 2, f"{r.returncode} {r.stderr!r}")
        check("the message names crew-chief:researcher", "crew-chief:researcher" in r.stderr, r.stderr)
        check("the message says how to convert the JSON to the project's .md", "research-export.mjs" in r.stderr and "reports folder" in r.stderr, r.stderr)
        check("the message says a reason in the description is accepted and the same call passes", "description" in r.stderr and "send the same call again" in r.stderr, r.stderr)
        check("a state file is written", len(os.listdir(os.path.join(w[1], "tier-gate"))) == 1)
        check("a research brief that does not mention a browser does not name browser-researcher", "browser-researcher" not in r.stderr, r.stderr)
        for label, brief in (("Chrome", "Open https://example.com/search in Chrome and quote the results table with its source."),
                             ("tarayıcı", "Bu sayfayı tarayıcı ile aç ve kaynak olarak alıntıla: https://example.com/x"),
                             ("JavaScript-only", "The page https://example.com/app is JavaScript-only; research its pricing and quote it.")):
            wb = world("browser-" + label.replace("ı", "i"))
            rb = run(wb, brief)
            check(f"a {label} research brief is held and names crew-chief:browser-researcher and ui-tester",
                  rb.returncode == 2 and "crew-chief:browser-researcher" in rb.stderr and "crew-chief:ui-tester" in rb.stderr and "crew-chief:researcher" in rb.stderr, f"{rb.returncode} {rb.stderr!r}")
        r = run(w, WEB)
        check("the identical retry passes", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        r = run(w, WEB + " Reworded.")
        check("same description and cwd, reworded brief: passes (held only once)", r.returncode == 0, f"{r.returncode}")
        r = run(w, WEB, desc="other research")
        check("another description is held again", r.returncode == 2, f"{r.returncode}")
        log = os.path.join(w[1], "gate-log")
        lines = []
        for base, _, files in os.walk(log):
            for f in files:
                with open(os.path.join(base, f)) as fh:
                    lines += [l.split("\t")[1:4] for l in fh.read().splitlines()]
        check("the gate log has held and passed-retry lines", ["agent-tier-check", "held", "general-purpose:web"] in lines and ["agent-tier-check", "passed-retry", "general-purpose:web"] in lines, lines)

        w = world("read")
        r = run(w, READ)
        check("a reading and counting brief is held once and names crew-chief:deep-reader", r.returncode == 2 and "crew-chief:deep-reader" in r.stderr, f"{r.returncode} {r.stderr!r}")

        for i, agent in enumerate((None, "", "claude")):
            w = world(f"type{i}")
            r = run(w, WEB, agent=agent)
            check(f"subagent_type {agent!r} is gated too", r.returncode == 2, f"{r.returncode}")

        w = world("tiers")
        for agent in ("crew-chief:researcher", "crew-chief:deep-reader", "crew-chief:scanner", "Explore", "crew-chief:implementer"):
            r = run(w, WEB, agent=agent)
            check(f"{agent} passes", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")

        w = world("build")
        for i, text in enumerate((
            "Implement the Draco loader in src/loaders/draco.ts; check the three.js docs at https://threejs.org/docs for the API.",
            "Fix the retry bug in api/client.py; the source of the error is in the logs.",
            "Refactor the research export: read the web docs first, then rewrite scripts/export.mjs.",
            "Build the CLI; quote the error message in the README.",
            "Kaynaklara bak ve hatayı düzelt: lib/sepet.dart",
            "Kodu yaz: web istemcisi için yeniden deneme ekle.",
        )):
            r = run(w, text, desc=f"build {i}")
            check(f"a general-purpose brief that builds code passes: {text[:50]!r}", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        for i, text in enumerate((
            "Research the Draco loaders. Do not write code. Output docs/research/draco.md",
            "Web araştırması yap, kaynakları alıntıla. Kod yazma, hiçbir şeyi düzeltme.",
            "Read the source code and the open source licence of the parser; research whether its claims hold.",
        )):
            r = run(w, text, desc=f"neg {i}")
            check(f"a negated or non-research use of a work word does not count as building: {text[:50]!r}", r.returncode == 2, f"{r.returncode}")
        for i, text in enumerate((
            "Rename the variable in the config.",
            "Look at the source code of the parser and tell me where the loop is.",
            "Run the test suite and tell me what failed.",
        )):
            r = run(w, text, desc=f"plain {i}")
            check(f"a brief with no research or reading signal passes: {text[:50]!r}", r.returncode == 0, f"{r.returncode} {r.stderr!r}")

        w = world("reason")
        for i, (desc, text) in enumerate((
            ("Research (general-purpose because it needs the docx skill)", WEB),
            ("Research", WEB + " general-purpose: the researcher cannot load the pdf skill."),
            ("Araştırma", WEB + " Genel amaçlı ajan çünkü xlsx becerisi gerekiyor."),
        )):
            r = run(w, text, desc=desc)
            check(f"a stated reason for general-purpose passes at once ({i})", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")

        w = world("solo")
        os.makedirs(os.path.join(w[1], "modes"))
        with open(os.path.join(w[1], "modes", "s1"), "w") as f:
            f.write("solo\n")
        r = run(w, WEB)
        check("solo mode passes (mode-guard.sh blocks the call instead)", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr!r}")
        r = run(w, WEB, sid="s2")
        check("another session without a mode record (auto) is gated", r.returncode == 2, f"{r.returncode}")
        r = run(w, WEB, sid="", desc="no session")
        check("no session id counts as auto and is gated", r.returncode == 2, f"{r.returncode}")

        # The incident brief (2026-12-01): research with sources, docs/…/X1.md output, the front face of a charm.
        with open(os.path.join(ROOT, "tests", "fixtures", "ui-gate-research-x1.txt"), encoding="utf-8") as f:
            x1 = f.read()
        w = world("x1")
        r = run(w, x1, desc="X1 araştırma")
        check("the saved X1 brief is held once by the tier gate", r.returncode == 2 and "crew-chief:researcher" in r.stderr, f"{r.returncode} {r.stderr[:200]!r}")
        r = run(w, x1, desc="X1 araştırma")
        check("and its identical retry passes", r.returncode == 0, f"{r.returncode}")
        r = run(w, x1, desc="X1 araştırma", script=UI_GATE)
        check("the X1 brief is NOT held by the UI gate", r.returncode == 0 and r.stderr == "", f"{r.returncode} {r.stderr[:200]!r}")

        w = world("off")
        r = run(w, WEB, env_extra={"CREW_CHIEF_TIER_GATE": "off"})
        check("CREW_CHIEF_TIER_GATE=off lets it through", r.returncode == 0 and r.stderr == "")
        check("and remembers nothing", not os.path.exists(os.path.join(w[1], "tier-gate")))
        r = run(w, WEB, env_extra={"CREW_CHIEF_TIER_GATE": "on"})
        check("=on still gates", r.returncode == 2)

        w = world("old")
        run(w, WEB)
        f = os.path.join(w[1], "tier-gate", os.listdir(os.path.join(w[1], "tier-gate"))[0])
        old = time.time() - 5 * 3600
        os.utime(f, (old, old))
        r = run(w, WEB)
        check("a hold older than four hours is forgotten (held again)", r.returncode == 2)

        w = world("broken")
        for label, raw in (("empty input", ""), ("not JSON", "nope"), ("a JSON list", "[1]"), ("no tool_input", "{}"),
                           ("a numeric prompt", json.dumps({"tool_input": {"prompt": 5, "subagent_type": "general-purpose"}}))):
            r = run(w, WEB, raw=raw)
            check(f"{label}: lets the call through", r.returncode == 0, f"{r.returncode} {r.stderr!r}")
        r = run(w, WEB, with_data=False)
        check("without CLAUDE_PLUGIN_DATA it lets the call through", r.returncode == 0)
        r = run(w, WEB, env_extra={"PATH": "/nonexistent"})
        check("without jq it lets the call through", r.returncode == 0)

        with open(os.path.join(ROOT, "hooks", "hooks.json")) as f:
            hooks = json.load(f)
        cmds = [h["command"] for e in hooks["hooks"]["PreToolUse"] if e.get("matcher") == "Agent" for h in e["hooks"]]
        names = [c.split("/scripts/")[-1].split('"')[0] for c in cmds]
        check("registered in the Agent chain right after ui-brief-check.sh",
              "agent-tier-check.sh" in names and names.index("agent-tier-check.sh") == names.index("ui-brief-check.sh") + 1, names)
        check("the script is executable", os.access(HOOK, os.X_OK))
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
