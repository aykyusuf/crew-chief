#!/usr/bin/env python3
"""Tests for the security gate: deleted checks, the pass key, the automatic map scan. Run: python3 tests/test_security_gate_deleted.py"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GATE = os.path.join(ROOT, "scripts", "security-gate.sh")
failures = []
count = 0


def check(label, ok, detail=""):
    global count
    count += 1
    if not ok:
        failures.append(f"{label}: {detail}"[:600])


def git(proj, *args):
    subprocess.run(["git", "-C", proj, *args], check=True, capture_output=True)


def write(proj, rel, text):
    path = os.path.join(proj, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)


def make_repo(base, name):
    proj = os.path.join(base, name)
    os.makedirs(proj)
    git(proj, "init", "-q")
    git(proj, "config", "user.email", "t@example.com")
    git(proj, "config", "user.name", "t")
    write(proj, "src/items.py", "def get(user):\n    if not user.is_admin:\n        return None\n    return 1\n")
    write(proj, "src/neutral.py", "x = 1\n")
    git(proj, "add", "-A")
    git(proj, "commit", "-q", "-m", "init")
    return proj


def gate(proj, command, data, sid=None):
    env = dict(os.environ, CLAUDE_PLUGIN_DATA=data)
    payload = {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": proj}
    if sid:
        payload["session_id"] = sid
    r = subprocess.run(["sh", GATE], input=json.dumps(payload), capture_output=True, text=True, env=env)
    return r.returncode, r.stderr


def main():
    base = os.path.realpath(tempfile.mkdtemp(prefix="crew-chief-secdel-"))
    try:
        data = tempfile.mkdtemp(dir=base)

        # (a) deleting an is_admin check is held; (e) the identical retry passes
        a = make_repo(base, "a")
        write(a, "src/items.py", "def get(user):\n    return 1\n")
        git(a, "add", "-A")
        code, err = gate(a, 'git commit -m x', data)
        check("(a) a deleted is_admin check is held", code == 2 and "src/items.py" in err, (code, err))
        check("(e) the identical retry passes", gate(a, 'git commit -m x', data)[0] == 0)

        # (b) deleting it and adding a comment is held
        b = make_repo(base, "b")
        write(b, "src/items.py", "# anyone may read\ndef get(user):\n    return 1\n")
        git(b, "add", "-A")
        code, err = gate(b, 'git commit -m x', data)
        check("(b) a deleted check plus a comment is held", code == 2 and "src/items.py" in err, (code, err))

        # (c) adding an is_admin line is held
        c = make_repo(base, "c")
        write(c, "src/items.py", "def get(user):\n    if not user.is_admin:\n        return None\n    if user.is_admin:\n        return 2\n    return 1\n")
        git(c, "add", "-A")
        check("(c) an added is_admin line is held", gate(c, 'git commit -m x', data)[0] == 2)

        # (d) a neutral change passes
        d = make_repo(base, "d")
        write(d, "src/neutral.py", "x = 2\n")
        git(d, "add", "-A")
        check("(d) x = 1 to x = 2 in a neutral file passes", gate(d, 'git commit -m x', data)[0] == 0)

        # a deleted md5( is not a risk
        e = make_repo(base, "e")
        write(e, "src/neutral.py", "h = md5(data)\n")
        git(e, "add", "-A")
        git(e, "commit", "-q", "-m", "md5")
        write(e, "src/neutral.py", "x = 1\n")
        git(e, "add", "-A")
        check("a deleted md5( is not held", gate(e, 'git commit -m x', data)[0] == 0)

        # GATE-REPLAY-44: a newly staged risky file is held again, an unchanged retry passes
        r = make_repo(base, "r")
        write(r, "src/items.py", "def get(user):\n    return 1\n")
        git(r, "add", "-A")
        check("replay: first commit is held", gate(r, 'git commit -m x', data)[0] == 2)
        check("replay: unchanged retry passes", gate(r, 'git commit -m x', data)[0] == 0)
        write(r, "src/payments/charge.py", "def charge():\n    return 1\n")
        git(r, "add", "-A")
        code, err = gate(r, 'git commit -m x', data)
        check("replay: a newly staged risky file is held again", code == 2 and "src/payments/charge.py" in err, (code, err))
        check("replay: and its retry passes", gate(r, 'git commit -m x', data)[0] == 0)

        # MAP-AUTO-48: the gate starts a map scan in the background when there is none
        m = make_repo(base, "m")
        write(m, "src/items.py", "def get(user):\n    return 1\n")
        git(m, "add", "-A")
        mp = os.path.join(m, ".crew-chief", "security-map.json")
        check("map: none before the gate", not os.path.exists(mp))
        code, err = gate(m, 'git commit -m x', data)
        check("map: the gate result is unchanged (held)", code == 2 and "src/items.py" in err, (code, err))
        for _ in range(50):
            if os.path.exists(mp):
                break
            time.sleep(0.1)
        check("map: the map appears", os.path.exists(mp))

        # unstaged and one-command forms
        am = make_repo(base, "am")
        write(am, "src/items.py", "def get(user):\n    return 1\n")
        code, err = gate(am, 'git commit -am x', data)
        check("-am with a deleted check is held", code == 2 and "src/items.py" in err, (code, err))
        ad = make_repo(base, "ad")
        write(ad, "src/items.py", "def get(user):\n    return 1\n")
        code, err = gate(ad, 'git add src/items.py && git commit -m x', data)
        check("git add f && git commit with a deleted check is held", code == 2 and "src/items.py" in err, (code, err))
        dl = make_repo(base, "dl")
        os.remove(os.path.join(dl, "src", "items.py"))
        git(dl, "add", "-A")
        code, err = gate(dl, 'git commit -m x', data)
        check("a deleted file that had is_admin is held", code == 2 and "src/items.py" in err, (code, err))
        dl2 = make_repo(base, "dl2")
        os.remove(os.path.join(dl2, "src", "items.py"))
        check("a deleted file, unstaged, with -am is held", gate(dl2, 'git commit -am x', data)[0] == 2)
        mv = make_repo(base, "mv")
        write(mv, "src/items.py", "def get(user):\n    return 1\n\n\ndef check(user):\n    if not user.is_admin:\n        return None\n")
        git(mv, "add", "-A")
        git(mv, "commit", "-q", "-m", "two")
        write(mv, "src/items.py", "def check(user):\n    if not user.is_admin:\n        return None\n\n\ndef get(user):\n    return 1\n")
        git(mv, "add", "-A")
        check("a function moved within a file is not held", gate(mv, 'git commit -m x', data)[0] == 0)

        # session id in the pass key; a harmless extra file does not re-hold
        s1 = make_repo(base, "s1")
        write(s1, "src/items.py", "def get(user):\n    return 1\n")
        git(s1, "add", "-A")
        check("session: first session held", gate(s1, 'git commit -m x', data, "sess-one")[0] == 2)
        check("session: same session retry passes", gate(s1, 'git commit -m x', data, "sess-one")[0] == 0)
        check("session: another session is held on its own", gate(s1, 'git commit -m x', data, "sess-two")[0] == 2)
        write(s1, "notes.txt", "hello\n")
        git(s1, "add", "-A")
        check("session: a harmless new file does not re-hold", gate(s1, 'git commit -m x', data, "sess-one")[0] == 0)

        # the map scan is not started when the same command stages files
        ns = make_repo(base, "ns")
        write(ns, "src/items.py", "def get(user):\n    return 1\n")
        git(ns, "add", "-A")
        gate(ns, 'git add -A && git commit -m x', data)
        gate(ns, 'git commit -am y', data)
        time.sleep(1.5)
        check("map: no scan when the command also stages", not os.path.exists(os.path.join(ns, ".crew-chief", "security-map.json")))

        # two simultaneous scans leave a valid map and no stray files
        sc = make_repo(base, "sc")
        procs = [subprocess.Popen(["sh", os.path.join(ROOT, "scripts", "security-map.sh"), "scan", sc]) for _ in range(4)]
        for pr in procs:
            pr.wait()
        mj = os.path.join(sc, ".crew-chief", "security-map.json")
        try:
            ok = json.load(open(mj)).get("version") == 1
        except Exception:
            ok = False
        check("scan: simultaneous scans leave a valid map", ok)
        check("scan: no stray temp files", sorted(os.listdir(os.path.join(sc, ".crew-chief"))) == ["security-map.json"], os.listdir(os.path.join(sc, ".crew-chief")))

        # GATE-SUBSET: a file risky only because of an added pattern drops out after the fix: the identical retry passes
        sub = make_repo(base, "sub")
        write(sub, "src/auth/login.py", "def ok():\n    return 1\n")
        write(sub, "src/neutral.py", "h = md5(data)\n")
        git(sub, "add", "-A")
        code, err = gate(sub, 'git commit -m x', data)
        check("subset: held with both files", code == 2 and "src/neutral.py" in err and "src/auth/login.py" in err, (code, err))
        write(sub, "src/neutral.py", "x = 3\n")
        git(sub, "add", "-A")
        check("subset: a file that dropped out does not hold the identical retry", gate(sub, 'git commit -m x', data)[0] == 0)

        # MAP-EXCLUDE: the map the gate makes is kept out of `git add -A` by one line in .git/info/exclude
        ex = make_repo(base, "ex")
        write(ex, "src/items.py", "def get(user):\n    return 1\n")
        git(ex, "add", "-A")
        exmap = os.path.join(ex, ".crew-chief", "security-map.json")
        gate(ex, 'git commit -m x', data)
        for _ in range(50):
            if os.path.exists(exmap):
                break
            time.sleep(0.1)
        os.remove(exmap)
        gate(ex, 'git commit -m y', data)
        for _ in range(50):
            if os.path.exists(exmap):
                break
            time.sleep(0.1)
        lines = open(os.path.join(ex, ".git", "info", "exclude")).read().splitlines()
        check("exclude: exactly one map line after two scans", lines.count(".crew-chief/security-map.json") == 1, lines)
        check("exclude: not the whole folder", ".crew-chief/" not in lines and ".crew-chief" not in lines, lines)
        st = subprocess.run(["git", "-C", ex, "status", "--porcelain", "-uall"], capture_output=True, text=True).stdout
        check("exclude: git status does not list the map", os.path.exists(exmap) and "security-map.json" not in st, st)
        wt = os.path.join(base, "ex-wt")
        git(ex, "worktree", "add", "-q", wt)
        write(wt, "src/items.py", "def get(user):\n    return 2\n")
        git(wt, "add", "-A")
        excl = os.path.join(ex, ".git", "info", "exclude")
        with open(excl, "w") as f:
            f.write("# kept\n")
        gate(wt, 'git commit -m w', data)
        check("exclude: a worktree writes the common exclude file", open(excl).read() == "# kept\n.crew-chief/security-map.json\n", open(excl).read())

        # INDEX-DIFF: a plain commit is judged on the staged diff, not on unstaged work in progress
        ix = make_repo(base, "ix")
        write(ix, "src/items.py", "def get(user):\n    return 1\n")
        git(ix, "add", "-A")
        write(ix, "src/items.py", "def get(user):\n    return 1\n\n\ndef other(user):\n    if not user.is_admin:\n        return None\n")
        code, err = gate(ix, 'git commit -m x', data)
        check("index: a staged removed check is held although the line is back unstaged", code == 2 and "src/items.py" in err, (code, err))
        wip = make_repo(base, "wip")
        write(wip, "src/items.py", "def get(user):\n    if not user.is_admin:\n        return None\n    return 1\n\n\nLIMIT = 2\n")
        git(wip, "add", "-A")
        write(wip, "src/items.py", "def get(user):\n    return 1\n\n\nLIMIT = 2\n")
        check("index: an unstaged deleted check does not hold a harmless staged commit", gate(wip, 'git commit -m x', data)[0] == 0)
        check("index: with -a the unstaged deleted check is held", gate(wip, 'git commit -am x', data)[0] == 2)

        # off switch and missing data folder keep working
        env_off = dict(os.environ, CLAUDE_PLUGIN_DATA=data, CREW_CHIEF_SECURITY_GATE="off")
        payload = {"tool_name": "Bash", "tool_input": {"command": "git commit -m off"}, "cwd": a}
        check("off switch", subprocess.run(["sh", GATE], input=json.dumps(payload), capture_output=True, text=True, env=env_off).returncode == 0)
        env_none = {k: v for k, v in os.environ.items() if k != "CLAUDE_PLUGIN_DATA"}
        check("no data folder: nothing", subprocess.run(["sh", GATE], input=json.dumps(payload), capture_output=True, text=True, env=env_none).returncode == 0)
    finally:
        shutil.rmtree(base, ignore_errors=True)

    if failures:
        for f in failures:
            print("FAIL", f)
        print(f"FAIL {len(failures)}/{count}")
        sys.exit(1)
    print(f"OK {count}/{count}")


if __name__ == "__main__":
    main()
