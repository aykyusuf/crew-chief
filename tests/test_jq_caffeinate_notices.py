#!/usr/bin/env python3
"""Tests for the missing-jq notice (scripts/session-policy.sh) and the missing-caffeinate warning
(scripts/night-state.sh arm). Run: python3 tests/test_jq_caffeinate_notices.py"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POLICY = os.path.join(ROOT, "scripts", "session-policy.sh")
STATE = os.path.join(ROOT, "scripts", "night-state.sh")
TAG = "<crew-chief-jq-missing>"
failures = []
count = 0


def check(label, ok, detail=""):
    global count
    count += 1
    if not ok:
        failures.append(f"{label}: {detail}"[:600])


def path_without(base, hidden):
    """A PATH dir that links every tool found on the current PATH except the hidden names."""
    d = os.path.join(base, "bin-" + "-".join(sorted(hidden)))
    os.makedirs(d)
    for src in os.environ["PATH"].split(os.pathsep):
        if not os.path.isdir(src):
            continue
        for name in os.listdir(src):
            full = os.path.join(src, name)
            link = os.path.join(d, name)
            if name in hidden or os.path.lexists(link) or not os.access(full, os.X_OK) or os.path.isdir(full):
                continue
            os.symlink(full, link)
    return d


def policy(cwd, path, source="startup"):
    env = {"PATH": path, "HOME": os.environ.get("HOME", "/")}
    payload = json.dumps({"cwd": cwd, "source": source, "hook_event_name": "SessionStart"})
    r = subprocess.run(["sh", POLICY], input=payload, capture_output=True, text=True, env=env)
    return r.returncode, r.stdout


def main():
    base = os.path.realpath(tempfile.mkdtemp(prefix="crew-chief-notice-"))
    try:
        nojq = path_without(base, {"jq"})
        check("test setup: jq hidden", subprocess.run(["sh", "-c", "command -v jq"], env={"PATH": nojq}).returncode != 0)
        proj = os.path.join(base, "proj")
        os.makedirs(proj)
        withpolicy = os.path.join(base, "proj2")
        os.makedirs(withpolicy)
        with open(os.path.join(withpolicy, "CLAUDE.md"), "w") as f:
            f.write("<!-- crew-chief:start -->\nx\n<!-- crew-chief:end -->\n")

        for label, cwd in (("policy printed", proj), ("policy already in CLAUDE.md", withpolicy)):
            rc, out = policy(cwd, nojq)
            check(f"no jq, {label}: exit 0", rc == 0, rc)
            check(f"no jq, {label}: notice exactly once", out.count(TAG) == 1, out[-400:])
            check(f"no jq, {label}: install commands", "brew install jq" in out and "apt install jq" in out)
            check(f"no jq, {label}: names the features that are off", "commit" in out and "night" in out and "skill" in out)
            rc, out = policy(cwd, os.environ["PATH"])
            check(f"jq present, {label}: no notice", TAG not in out and "jq" not in out.lower().replace("jq is", ""), out[-300:])
            for source in ("resume", "clear", "compact"):
                check(f"no jq, {label}: silent on {source}", TAG not in policy(cwd, nojq, source)[1])

        # night arm: warning only when caffeinate is missing
        nocaf = path_without(base, {"caffeinate"})
        data = os.path.join(base, "data")
        repo = os.path.join(base, "repo")
        os.makedirs(repo)
        for args in (("init", "-q"), ("config", "user.email", "t@example.com"), ("config", "user.name", "t")):
            subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True)
        open(os.path.join(repo, "a"), "w").write("a\n")
        subprocess.run(["git", "-C", repo, "add", "-A"], check=True, capture_output=True)
        subprocess.run(["git", "-C", repo, "commit", "-q", "-m", "i"], check=True, capture_output=True)
        env = dict(os.environ, CLAUDE_PLUGIN_DATA=data, TZ="UTC", PATH=nocaf)
        env.pop("CLAUDE_SESSION_ID", None)
        r = subprocess.run(["sh", STATE, "arm", "--session", "abcdef12-0000", "--hours", "2"], cwd=repo,
                           capture_output=True, text=True, env=env)
        check("arm without caffeinate: succeeds", r.returncode == 0, r.stderr)
        # the warning is macOS only (caffeinate is expected there); other systems stay quiet
        expected = 1 if os.uname().sysname == "Darwin" else 0
        check("arm without caffeinate: the WARNING line appears once on macOS only",
              r.stdout.count("WARNING: caffeinate was not found") == expected, r.stdout)
        check("arm without caffeinate: no 'keeps the machine awake' line", "keeps the machine awake" not in r.stdout)

        fake = os.path.join(base, "fakebin")
        os.makedirs(fake)
        with open(os.path.join(fake, "caffeinate"), "w") as f:
            f.write("#!/bin/sh\nexec sleep 30\n")
        os.chmod(os.path.join(fake, "caffeinate"), 0o755)
        env["PATH"] = fake + os.pathsep + nocaf
        env["CLAUDE_PLUGIN_DATA"] = os.path.join(base, "data2")
        r = subprocess.run(["sh", STATE, "arm", "--session", "fedcba98-0000", "--hours", "2"], cwd=repo,
                           capture_output=True, text=True, env=env)
        check("arm with caffeinate: no warning", r.returncode == 0 and "WARNING" not in r.stdout, r.stdout + r.stderr)
        pid = r.stdout.split("caffeinate: pid ")[-1].split()[0] if "caffeinate: pid " in r.stdout else ""
        if pid.isdigit():
            subprocess.run(["kill", pid], capture_output=True)
    finally:
        shutil.rmtree(base, ignore_errors=True)
    if failures:
        print(f"FAIL {len(failures)} of {count}")
        for f in failures:
            print("  " + f)
        sys.exit(1)
    print(f"PASS {count} checks")


if __name__ == "__main__":
    main()
