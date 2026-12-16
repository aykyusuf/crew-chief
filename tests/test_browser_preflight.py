"""Tests for scripts/browser-preflight.sh (Chrome profiles with Claude in Chrome, open, remember, set-ask) against a
fake Chrome folder and fake open/pgrep/uname on PATH. Run: python3 tests/test_browser_preflight.py (needs jq, bash)."""
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "scripts", "browser-preflight.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "browser-preflight")
EXT = "fcoeoabgfenejglbffodgkkbkcdhcgfn"
failures = []

if not shutil.which("jq") or not shutil.which("bash"):
    print("skip: jq or bash not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {detail}"))
    if not ok:
        failures.append(name)


def fake_bin(os_name="Darwin", running=True):
    b = os.path.join(SCRATCH, "bin")
    shutil.rmtree(b, ignore_errors=True)
    os.makedirs(b)
    tools = {
        "uname": f'#!/bin/sh\necho {os_name}\n',
        "pgrep": "#!/bin/sh\nexit 0\n" if running else "#!/bin/sh\nexit 1\n",
        # Records each argv element on its own line, NUL-free; a newline inside an argument shows up as an extra line.
        "open": f'#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done > "{SCRATCH}/open-argv"\n',
    }
    for name, body in tools.items():
        p = os.path.join(b, name)
        open(p, "w").write(body)
        os.chmod(p, 0o755)
    return b


def chrome(profiles, with_ext, last_used=None, local_state=True):
    c = os.path.join(SCRATCH, "chrome")
    shutil.rmtree(c, ignore_errors=True)
    os.makedirs(c)
    if local_state:
        ls = {"profile": {"info_cache": {d: {"name": n} for d, n in profiles}}}
        if last_used:
            ls["profile"]["last_used"] = last_used
        open(os.path.join(c, "Local State"), "w").write(json.dumps(ls))
    for d in with_ext:
        os.makedirs(os.path.join(c, d, "Extensions", EXT, "1.0.0_0"))
    return c


def run(*args, data=True, os_name="Darwin", running=True):
    b = fake_bin(os_name, running)
    env = {"PATH": b + os.pathsep + os.environ["PATH"], "HOME": SCRATCH,
           "CREW_CHIEF_CHROME_ROOT": os.path.join(SCRATCH, "chrome")}
    if data:
        env["CLAUDE_PLUGIN_DATA"] = os.path.join(SCRATCH, "data")
    r = subprocess.run([SCRIPT, *args], capture_output=True, text=True, env=env)
    try:
        j = json.loads(r.stdout)
    except ValueError:
        j = None
    return r.returncode, j, r


def argv():
    p = os.path.join(SCRATCH, "open-argv")
    if not os.path.exists(p):
        return None
    lines = open(p).read().split("\n")
    os.remove(p)
    return lines[:-1]


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        # Filtering: no extension folder = not a candidate; an extension folder without an info_cache entry = not one;
        # an info_cache key that fails the pattern (Guest Profile) = not one, even with the extension.
        chrome([("Default", "Home"), ("Profile 1", "Work"), ("Profile 2", "Plain"), ("Guest Profile", "Guest")],
               ["Default", "Profile 1", "Profile 9", "Guest Profile"], last_used="Profile 1")
        rc, j, r = run("candidates")
        dirs = [c["dir"] for c in (j or {}).get("candidates", [])]
        check("candidates: only profiles with the extension and a valid info_cache entry", rc == 0 and sorted(dirs) == ["Default", "Profile 1"], r.stdout + r.stderr)
        check("candidates: last_used first when nothing is remembered", dirs == ["Profile 1", "Default"], dirs)
        check("candidates: names from Local State, ask on by default, Chrome running",
              j and j["candidates"][1]["name"] == "Home" and j["ask"] == "on" and j["chrome_running"] is True and j["remembered"] == "", j)
        # The last info_cache key is a valid profile without the extension: the loop must not end the script (set -e).
        chrome([("Default", "Home"), ("Profile 1", "Work"), ("Profile 3", "Plain")], ["Default", "Profile 1"], last_used="Profile 1")
        rc, j, r = run("candidates")
        check("candidates: a last profile without the extension still gives a full list",
              rc == 0 and j and [c["dir"] for c in j["candidates"]] == ["Profile 1", "Default"], r.stdout + r.stderr)
        chrome([("Default", "Home"), ("Profile 1", "Work"), ("Profile 2", "Plain"), ("Guest Profile", "Guest")],
               ["Default", "Profile 1", "Profile 9", "Guest Profile"], last_used="Profile 1")
        rc, j, _ = run("candidates", running=False)
        check("candidates: chrome_running false when pgrep finds nothing", j and j["chrome_running"] is False, j)
        rc, j, _ = run("candidates", data=False)
        check("candidates: works without CLAUDE_PLUGIN_DATA", rc == 0 and j and len(j["candidates"]) == 2, j)

        # remember -> state file, and the remembered profile goes first.
        rc, j, r = run("remember", "Default")
        state = os.path.join(SCRATCH, "data", "browser-preflight", "state.json")
        check("remember: writes the state file", rc == 0 and json.load(open(state)).get("last") == "Default", r.stdout + r.stderr)
        rc, j, _ = run("candidates")
        check("candidates: remembered profile first and marked",
              j and [c["dir"] for c in j["candidates"]] == ["Default", "Profile 1"] and j["candidates"][0]["remembered"] is True
              and j["candidates"][1]["remembered"] is False and j["remembered"] == "Default", j)
        rc, j, r = run("remember", "Profile 1", data=False)
        check("remember: fails without CLAUDE_PLUGIN_DATA", rc == 1 and j and j["ok"] is False, r.stdout)

        # set-ask
        rc, j, _ = run("set-ask", "off")
        rc2, j2, _ = run("candidates")
        st = json.load(open(state))
        check("set-ask off: stored next to last, candidates reports it", rc == 0 and j2["ask"] == "off" and st == {"last": "Default", "ask": "off"}, (j2, st))
        rc, j, _ = run("set-ask", "maybe")
        check("set-ask: refuses anything but on/off", rc == 1 and json.load(open(state))["ask"] == "off", j)
        run("set-ask", "on")

        # open: exact argv on success.
        argv()
        rc, j, r = run("open", "Profile 1")
        check("open: runs open -na with the constant app name and one --profile-directory argument",
              rc == 0 and argv() == ["-na", "Google Chrome", "--args", "--profile-directory=Profile 1"] and j == {"ok": True, "opened": "Profile 1"},
              r.stdout + r.stderr)

        # open / remember: rejects; open never runs, the state file never changes.
        before = open(state).read()
        bad = ["Profile 1 --remote-debugging-port=9222", "../x", "Default\n", "Profile 7", "Guest Profile", "Profile 1234",
               "default", " Default", "Profile 2", "Profile 9", "--profile-directory=Default", "", "Default;id"]
        for d in bad:
            for verb in ("open", "remember"):
                rc, j, r = run(verb, d)
                check(f"{verb}: rejects {d!r}", rc == 1 and j and j["ok"] is False and argv() is None, r.stdout + r.stderr)
        rc, j, _ = run("open", "Default", "--remote-debugging-port=9222")
        check("open: rejects a second argument", rc == 1 and argv() is None, j)
        rc, j, _ = run("open")
        check("open: rejects no argument", rc == 1 and argv() is None, j)
        rc, j, _ = run("bogus")
        check("unknown verb fails", rc == 1 and j and j["ok"] is False, j)
        check("rejects left the state file alone", open(state).read() == before)

        # Unsupported OS: every verb prints supported false, exit 0, open never runs.
        for args in (("candidates",), ("open", "Default"), ("remember", "Default")):
            rc, j, r = run(*args, os_name="Linux")
            check(f"unsupported OS: {args[0]} prints supported false and exits 0",
                  rc == 0 and j and j["supported"] is False and "macOS" in j["reason"] and argv() is None, r.stdout + r.stderr)

        # Missing Local State: no candidates, open refused.
        chrome([], [], local_state=False)
        rc, j, r = run("candidates")
        check("missing Local State: empty candidates, exit 0", rc == 0 and j and j["candidates"] == [] and "Local State" in j["reason"], r.stdout)
        rc, j, _ = run("open", "Default")
        check("missing Local State: open refused", rc == 1 and argv() is None, j)

        # A broken Local State fails closed.
        c = chrome([], [])
        open(os.path.join(c, "Local State"), "w").write("{not json")
        rc, j, r = run("open", "Default")
        check("broken Local State: open refused", rc == 1 and argv() is None, r.stdout)
        rc, j, r = run("candidates")
        check("broken Local State: candidates fails, no crash output", rc == 1 and j and j["ok"] is False, r.stdout + r.stderr)
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
