#!/usr/bin/env python3
"""Tests for scripts/gate-log.sh (the gates' private decision log) and its calls in the four gates.
Run: python3 tests/test_gate_log.py (needs jq and git)."""
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, "scripts", "gate-log.sh")
SCRIPTS = os.path.join(ROOT, "scripts")
SHELLS = ["/bin/sh"] + (["dash"] if shutil.which("dash") else [])
failures, count = [], 0


def check(label, ok, detail=""):
    global count
    count += 1
    if not ok:
        failures.append(f"{label}: {detail}"[:600])


def lines(data):
    out = []
    for f in sorted(glob.glob(os.path.join(data, "gate-log", "*", "*.tsv"))):
        out += [(os.path.basename(f), l.rstrip("\n").split("\t")) for l in open(f) if l.strip()]
    return out


def raw_text(data):
    return "".join(open(f).read() for f in glob.glob(os.path.join(data, "gate-log", "*", "*.tsv")))


def lib_call(shell, data, *args, env_extra=None):
    env = dict(os.environ, **(env_extra or {}))
    env.pop("CLAUDE_PLUGIN_DATA", None)
    if data is not None:
        env["CLAUDE_PLUGIN_DATA"] = data
    script = '. "$1"; shift; gate_log "$@"; echo "rc=$?"'
    return subprocess.run([shell, "-c", script, "x", LIB, *args], capture_output=True, text=True, env=env)


def hook(name, payload, data, home, env_extra=None, arg=None):
    env = {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data}
    env.update(env_extra or {})
    cmd = ["/bin/sh", os.path.join(SCRIPTS, name)] + ([arg] if arg else [])
    return subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True, env=env)


def git(proj, *a):
    subprocess.run(["git", "-C", proj, *a], check=True, capture_output=True)


def repo(base, name):
    proj = os.path.join(base, name)
    os.makedirs(proj)
    git(proj, "init", "-q"); git(proj, "config", "user.email", "t@example.com"); git(proj, "config", "user.name", "t")
    open(os.path.join(proj, "README.md"), "w").write("hi\n")
    git(proj, "add", "-A"); git(proj, "commit", "-q", "-m", "init")
    return proj


def main():
    base = os.path.realpath(tempfile.mkdtemp(prefix="crew-chief-gatelog-"))
    try:
        home = os.path.join(base, "home"); os.makedirs(home)

        # 1) the library: one line, the expected fields, no path or command text; never prints; always 0.
        for sh in SHELLS:
            data = os.path.join(base, "lib-" + os.path.basename(sh))
            r = lib_call(sh, data, "security-gate", "held", "auth,payments:new", "abcdef1234567890")
            check(f"{sh}: returns 0 and prints nothing", r.stdout == "rc=0\n" and r.stderr == "", (r.stdout, r.stderr))
            got = lines(data)
            check(f"{sh}: one line in a file named by the first 8 of the session id", len(got) == 1 and got[0][0] == "abcdef12.tsv", got)
            f = got[0][1] if got else []
            check(f"{sh}: five fields: time, hook, decision, kind, fingerprint",
                  len(f) == 5 and f[0].isdigit() and abs(int(f[0]) - time.time()) < 60 and f[1:4] == ["security-gate", "held", "auth,payments:new"] and f[4].isdigit(), f)
            month = os.path.basename(os.path.dirname(glob.glob(os.path.join(data, "gate-log", "*", "*.tsv"))[0]))
            check(f"{sh}: month folder is yyyy-mm", month == time.strftime("%Y-%m"), month)
            lib_call(sh, data, "security-gate", "held", "auth,payments:new", "abcdef1234567890")
            got = lines(data)
            check(f"{sh}: same hook+kind -> same fingerprint", len(got) == 2 and got[0][1][4] == got[1][1][4], got)
            # Hostile kinds are reduced to a short safe label (no slashes, spaces or quotes).
            lib_call(sh, data, "ui-write-check", "held", "/Users/me/secret proj/index.html; rm -rf ~", "abcdef12")
            k = lines(data)[-1][1][3]
            check(f"{sh}: kind is sanitised (no path separators, spaces or quotes)", "/" not in k and " " not in k and ";" not in k and len(k) <= 48, k)

        # 2) two sessions -> two files.
        data2 = os.path.join(base, "two")
        lib_call("/bin/sh", data2, "verify-gate", "held", "observe", "sessionA-1111")
        lib_call("/bin/sh", data2, "verify-gate", "held", "observe", "sessionB-2222")
        files = sorted(os.path.basename(p) for p in glob.glob(os.path.join(data2, "gate-log", "*", "*.tsv")))
        check("two sessions write two files", files == ["sessionA.tsv", "sessionB.tsv"], files)

        # 3) no CLAUDE_PLUGIN_DATA, or no session id: nothing written, 0 returned.
        r = lib_call("/bin/sh", None, "verify-gate", "held", "observe", "s1", env_extra={"HOME": home})
        check("no CLAUDE_PLUGIN_DATA: returns 0, prints nothing", r.stdout == "rc=0\n" and r.stderr == "", (r.stdout, r.stderr))
        check("no CLAUDE_PLUGIN_DATA: nothing written anywhere under HOME", not glob.glob(os.path.join(home, "**", "*.tsv"), recursive=True))
        data3 = os.path.join(base, "nosid")
        r = lib_call("/bin/sh", data3, "verify-gate", "held", "observe", "")
        check("no session id: returns 0 and writes nothing", r.stdout == "rc=0\n" and not os.path.exists(os.path.join(data3, "gate-log")), r.stdout)
        # An unwritable data folder: still 0 and silent.
        ro = os.path.join(base, "ro"); os.makedirs(ro); os.chmod(ro, 0o500)
        r = lib_call("/bin/sh", ro, "verify-gate", "held", "observe", "s1")
        check("unwritable data folder: returns 0, prints nothing", r.stdout == "rc=0\n" and r.stderr == "", (r.stdout, r.stderr))
        os.chmod(ro, 0o700)

        # 4) the line cap: a full file stops growing.
        data4 = os.path.join(base, "cap")
        d = os.path.join(data4, "gate-log", time.strftime("%Y-%m")); os.makedirs(d)
        with open(os.path.join(d, "capsess1.tsv"), "w") as fh:
            fh.write("1\tverify-gate\theld\tobserve\t1\n" * 2000)
        lib_call("/bin/sh", data4, "verify-gate", "held", "observe", "capsess1")
        check("a file at 2000 lines is not appended to", sum(1 for _ in open(os.path.join(d, "capsess1.tsv"))) == 2000)

        # 5) prune: an old month folder goes, at most once a day (the marker).
        data5 = os.path.join(base, "prune")
        old = os.path.join(data5, "gate-log", "2020-01"); os.makedirs(old)
        open(os.path.join(old, "x.tsv"), "w").write("1\tverify-gate\theld\tobserve\t1\n")
        t = time.time() - 120 * 86400
        os.utime(old, (t, t))
        lib_call("/bin/sh", data5, "verify-gate", "held", "observe", "prunes1")
        for _ in range(50):
            if not os.path.exists(old):
                break
            time.sleep(0.1)
        check("a month folder older than 90 days is removed", not os.path.exists(old))
        check("the prune marker is written", os.path.exists(os.path.join(data5, "gate-log", ".pruned")))
        os.makedirs(old); os.utime(old, (t, t))
        lib_call("/bin/sh", data5, "verify-gate", "held", "observe", "prunes1")
        time.sleep(0.5)
        check("not pruned twice in a day", os.path.exists(old))

        # 6) summary on a fixture.
        data6 = os.path.join(base, "sum")
        d = os.path.join(data6, "gate-log", time.strftime("%Y-%m")); os.makedirs(d)
        now = int(time.time())
        rows_a = [("security-gate", "held", "auth", "11"), ("security-gate", "held", "auth", "11"), ("security-gate", "held", "payments:small", "22"),
                  ("security-gate", "passed-retry", "auth", "11"), ("ui-write-check", "held", "html", "33"), ("ui-write-check", "exempt", "outside:html", "44"),
                  ("verify-gate", "noted", "observe", "55"), ("verify-gate", "noted", "observe", "55")]
        rows_b = [("security-gate", "held", "auth", "11"), ("security-gate", "passed-retry", "auth", "11"), ("security-gate", "passed-retry", "payments:small", "22")]
        with open(os.path.join(d, "sessA.tsv"), "w") as fh:
            for h, dec, k, fp in rows_a:
                fh.write(f"{now}\t{h}\t{dec}\t{k}\t{fp}\n")
            fh.write(f"{now - 30 * 86400}\tsecurity-gate\theld\tstalekind\t99\n")  # outside a 14-day window
        with open(os.path.join(d, "sessB.tsv"), "w") as fh:
            for h, dec, k, fp in rows_b:
                fh.write(f"{now}\t{h}\t{dec}\t{k}\t{fp}\n")
        r = subprocess.run(["sh", LIB, "summary"], capture_output=True, text=True, env=dict(os.environ, CLAUDE_PLUGIN_DATA=data6))
        out = r.stdout
        check("summary exits 0", r.returncode == 0, r.stderr)
        check("summary: security-gate counts, ratio and sessions",
              "security-gate: held 4, passed-retry 3, exempt 0; retry ratio 0.75; sessions 2" in out, out)
        check("summary: ui-write-check counts", "ui-write-check: held 1, passed-retry 0, exempt 1; retry ratio 0.00; sessions 1" in out, out)
        check("summary: observe notes are their own column, not holds", "verify-gate: held 0, passed-retry 0, exempt 0, noted 2; retry ratio -; sessions 1" in out, out)
        sec = out.split("security-gate:")[1].split("ui-write-check:")[0]
        tops = [l.split() for l in sec.splitlines() if " held " in l and "(fp" in l]
        check("summary: top fingerprints by holds, most first, with kind", [t[0] for t in tops] == ["3", "1"] and tops[0][2] == "auth" and tops[1][2] == "payments:small", tops)
        check("summary: the 30-day-old line is outside the 14-day window", "stalekind" not in out, out)
        check("summary: says numbers are only as good as the logging points", "only as good as the logging points" in out, out)
        r = subprocess.run(["sh", LIB, "summary", "60"], capture_output=True, text=True, env=dict(os.environ, CLAUDE_PLUGIN_DATA=data6))
        check("summary 60: the old line counts", "security-gate: held 5," in r.stdout, r.stdout)
        r = subprocess.run(["sh", LIB, "summary"], capture_output=True, text=True, env=dict(os.environ, CLAUDE_PLUGIN_DATA=os.path.join(base, "empty")))
        check("summary with no records: says so, exits 0", r.returncode == 0 and "No records" in r.stdout, r.stdout)

        # L2: sourcing the library under bash or zsh, with any arguments, defines functions only: no output, status 0.
        for sh in ["bash"] + (["zsh"] if shutil.which("zsh") else []):
            for args in ([], ["foo"], ["gate"], ["record"]):
                r = subprocess.run([sh, "-c", '. "$0"; echo "rc=$?"; type gate_log >/dev/null 2>&1 && echo fn', LIB, *args], capture_output=True, text=True)
                check(f"{sh}: sourcing with {args} prints nothing and returns 0", r.stdout == "rc=0\nfn\n" and r.stderr == "", (r.stdout, r.stderr))
            r = subprocess.run([sh, LIB, "summary"], capture_output=True, text=True, env=dict(os.environ, CLAUDE_PLUGIN_DATA=os.path.join(base, "empty")))
            check(f"{sh}: summary with no records runs cleanly", r.returncode == 0 and "No records" in r.stdout and r.stderr == "", (r.stdout, r.stderr))
        r = subprocess.run(["sh", LIB], capture_output=True, text=True)
        check("run without arguments: silent, exit 0", (r.returncode, r.stdout, r.stderr) == (0, "", ""), (r.returncode, r.stdout, r.stderr))
        # L5: without CLAUDE_PLUGIN_DATA the summary finds the logs under a home folder with a space in its name.
        shome = os.path.join(base, "my home")
        sd = os.path.join(shome, ".claude", "plugins", "data", "crew-chief-crew-chief", "gate-log", time.strftime("%Y-%m"))
        os.makedirs(sd)
        open(os.path.join(sd, "spaceses.tsv"), "w").write(f"{now}\tsecurity-gate\theld\tauth\t11\n")
        env = {k: v for k, v in os.environ.items() if k != "CLAUDE_PLUGIN_DATA"}
        env["HOME"] = shome
        r = subprocess.run(["sh", LIB, "summary"], capture_output=True, text=True, env=env)
        check("summary under a HOME with a space finds the records", "security-gate: held 1," in r.stdout, r.stdout)

        # 7) the gates write records at their decision points, and never the path or command.
        sid = "gatesess-0001-xyz"
        # security-gate: held, then passed-retry on the identical command.
        proj = repo(base, "secproj")
        os.makedirs(os.path.join(proj, "src", "auth"))
        open(os.path.join(proj, "src", "auth", "login_secretname.ts"), "w").write("export function login(u, p) { return bcrypt.compare(p, u.hash) }\n")
        git(proj, "add", "-A")
        cmd = 'git commit -m "add the very-unique-commit-message"'
        dsec = os.path.join(base, "dsec")
        p = {"tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": proj, "session_id": sid}
        r1 = hook("security-gate.sh", p, dsec, home)
        r2 = hook("security-gate.sh", p, dsec, home)
        got = [f for _, f in lines(dsec)]
        check("security-gate: still exit 2 then 0", (r1.returncode, r2.returncode) == (2, 0), (r1.returncode, r1.stderr[:200]))
        check("security-gate: held then passed-retry logged with the category and 'new'",
              [(f[1], f[2]) for f in got] == [("security-gate", "held"), ("security-gate", "passed-retry")] and "auth" in got[0][3] and got[0][3].endswith(":new") and got[0][3] == got[1][3], got)
        text = raw_text(dsec)
        for s in ["login_secretname", "very-unique-commit-message", "git commit", proj, "src/auth", base]:
            check(f"security-gate log has no {s!r}", s not in text, text)
        check("security-gate log file named by the session's first 8", [n for n, _ in lines(dsec)][:1] == ["gatesess.tsv"])

        # ui-write-check: held, passed-retry, exempt (outside the project, ui-implementer).
        uproj = repo(base, "uiproj")
        dui = os.path.join(base, "dui")
        page = os.path.join(uproj, "secret-page-name.html")
        w = {"tool_name": "Write", "tool_input": {"file_path": page, "content": "<h1>x</h1>"}, "cwd": uproj, "session_id": sid}
        env_ui = {"GIT_CEILING_DIRECTORIES": base}
        r1 = hook("ui-write-check.sh", w, dui, home, env_ui)
        r2 = hook("ui-write-check.sh", w, dui, home, env_ui)
        outside = dict(w, tool_input={"file_path": os.path.join(base, "elsewhere", "scratch.html"), "content": "x"})
        r3 = hook("ui-write-check.sh", outside, dui, home, env_ui)
        impl = dict(w, agent_type="crew-chief:ui-implementer", tool_input={"file_path": os.path.join(uproj, "b.css"), "content": "a{}"})
        r4 = hook("ui-write-check.sh", impl, dui, home, env_ui)
        check("ui-write-check: exit codes unchanged (2, 0, 0, 0)", [r.returncode for r in (r1, r2, r3, r4)] == [2, 0, 0, 0], [(r.returncode, r.stderr[:80]) for r in (r1, r2, r3, r4)])
        got = [tuple(f[1:4]) for _, f in lines(dui)]
        check("ui-write-check: held, passed-retry, exempt outside, exempt ui-implementer",
              got == [("ui-write-check", "held", "html"), ("ui-write-check", "passed-retry", "html"),
                      ("ui-write-check", "exempt", "outside:html"), ("ui-write-check", "exempt", "ui-implementer")], got)
        # With a UI profile the gate would pass anyway: the same exempt writes log nothing.
        pproj = repo(base, "uiprof")
        os.makedirs(os.path.join(pproj, ".crew-chief"))
        json.dump({"profile": "lively"}, open(os.path.join(pproj, ".crew-chief", "ui-profile.json"), "w"))
        dprof = os.path.join(base, "dprof")
        r5 = hook("ui-write-check.sh", dict(outside, cwd=pproj), dprof, home, env_ui)
        r6 = hook("ui-write-check.sh", dict(impl, cwd=pproj, tool_input={"file_path": os.path.join(pproj, "b.css"), "content": "a{}"}), dprof, home, env_ui)
        r7 = hook("ui-write-check.sh", dict(impl, tool_input={"file_path": os.path.join(uproj, "notes.txt"), "content": "x"}), dprof, home, env_ui)
        check("ui-write-check with a profile (or a non-UI file): exit 0, no exempt lines", [r.returncode for r in (r5, r6, r7)] == [0, 0, 0] and lines(dprof) == [], lines(dprof))
        text = raw_text(dui)
        for s in ["secret-page-name", "scratch", uproj, base, "<h1>"]:
            check(f"ui-write-check log has no {s!r}", s not in text, text)

        # ui-brief-check: held then passed-retry; a docs-only brief is exempt.
        dbr = os.path.join(base, "dbr")
        brief = {"subagent_type": "general-purpose", "description": "Build the secret-landing-page", "prompt": "Build the landing page in src/SecretHero.tsx with a hero section"}
        a = {"tool_name": "Agent", "tool_input": brief, "cwd": uproj, "session_id": sid}
        r1 = hook("ui-brief-check.sh", a, dbr, home, env_ui)
        r2 = hook("ui-brief-check.sh", a, dbr, home, env_ui)
        docs = dict(a, tool_input={"subagent_type": "researcher", "description": "write report", "prompt": "Research only, do not write any code. Write docs/research/ui-notes.md about button styles."})
        docs["tool_input"]["subagent_type"] = "general-purpose"
        r3 = hook("ui-brief-check.sh", docs, dbr, home, env_ui)
        plain = dict(a, tool_input={"subagent_type": "general-purpose", "description": "write report", "prompt": "Research only, do not write any code. Write docs/research/cache-notes.md about the database cache."})
        r4 = hook("ui-brief-check.sh", plain, dbr, home, env_ui)
        check("ui-brief-check: exit codes unchanged (2, 0, 0, 0)", [r.returncode for r in (r1, r2, r3, r4)] == [2, 0, 0, 0], [(r.returncode, r.stderr[:80]) for r in (r1, r2, r3, r4)])
        got = [tuple(f[1:4]) for _, f in lines(dbr)]
        check("ui-brief-check: held, passed-retry, exempt docs-only (only the brief with UI words)",
              got == [("ui-brief-check", "held", "general-purpose"), ("ui-brief-check", "passed-retry", "general-purpose"),
                      ("ui-brief-check", "exempt", "docs-only:general-purpose")], got)
        text = raw_text(dbr)
        for s in ["SecretHero", "secret-landing-page", "landing page", "ui-notes", uproj]:
            check(f"ui-brief-check log has no {s!r}", s not in text, text)

        # verify-gate: an observe note is held/observe and stdout keeps only the JSON; enforce holds twice then passes.
        vproj = repo(base, "vproj")
        dv = os.path.join(base, "dv")
        vp = {"tool_name": "Bash", "tool_input": {"command": 'git commit -m "verify-secret-msg"'}, "cwd": vproj, "session_id": sid}
        r = hook("verify-gate.sh", vp, dv, home, arg="gate")
        check("verify-gate observe: exit 0 and stdout is only the JSON note", r.returncode == 0 and json.loads(r.stdout)["hookSpecificOutput"]["hookEventName"] == "PreToolUse" and r.stderr == "", (r.stdout, r.stderr))
        rs = [hook("verify-gate.sh", vp, dv, home, {"CREW_CHIEF_VERIFY_GATE": "enforce"}, arg="gate").returncode for _ in range(4)]
        check("verify-gate enforce: exit codes unchanged (2, 2, 0, 0)", rs == [2, 2, 0, 0], rs)
        got = [tuple(f[1:4]) for _, f in lines(dv)]
        check("verify-gate: noted observe, held enforce x2, one passed-retry (not for the later commit)",
              got == [("verify-gate", "noted", "observe"), ("verify-gate", "held", "enforce"), ("verify-gate", "held", "enforce"), ("verify-gate", "passed-retry", "enforce")], got)
        check("verify-gate log has no command text", "verify-secret-msg" not in raw_text(dv) and vproj not in raw_text(dv))
    finally:
        shutil.rmtree(base, ignore_errors=True)

    if failures:
        print("\n".join("FAIL " + f for f in failures))
        print(f"{len(failures)} of {count} failed")
        sys.exit(1)
    print(f"OK {count}/{count}")


if __name__ == "__main__":
    main()
