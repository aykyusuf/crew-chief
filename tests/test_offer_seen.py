"""Tests for scripts/offer-seen.sh (offers recorded only after they were shown) and the pending records that
session-policy.sh and skill-hint.sh leave for it. Run: python3 tests/test_offer_seen.py (needs jq)."""
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOOK = os.path.join(ROOT, "scripts", "offer-seen.sh")
POLICY = os.path.join(ROOT, "scripts", "session-policy.sh")
HINT = os.path.join(ROOT, "scripts", "skill-hint.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "offer-seen")
failures = []

if not shutil.which("jq"):
    print("skip: jq not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {detail}"))
    if not ok:
        failures.append(name)


def run(mode, payload, data, path=None):
    env = {"PATH": path or os.environ["PATH"], "HOME": SCRATCH, "CLAUDE_PLUGIN_DATA": data}
    raw = payload if isinstance(payload, str) else json.dumps(payload)
    return subprocess.run(["sh", HOOK, mode], input=raw, capture_output=True, text=True, env=env)


def ask(sid, questions, tool="AskUserQuestion"):
    return {"session_id": sid, "hook_event_name": "PostToolUse", "tool_name": tool,
            "tool_input": {"questions": questions}, "tool_response": {"answers": {}}}


def q(text, *labels):
    return {"question": text, "header": "x", "multiSelect": False,
            "options": [{"label": l, "description": "d"} for l in labels]}


def stop(sid, msg, active=False):
    return {"session_id": sid, "hook_event_name": "Stop", "stop_hook_active": active, "last_assistant_message": msg}


def pending(data, sid8, kind, token, line=""):
    d = os.path.join(data, "offers", sid8)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "pending-" + kind), "w").write(token + "\n" + line + "\n")


def silent(r):
    return r.returncode == 0 and r.stdout == "" and r.stderr == ""


def git_repo(path, files):
    os.makedirs(path)
    subprocess.run(["git", "init", "-q", path], check=True)
    for rel, text in files:
        os.makedirs(os.path.dirname(os.path.join(path, rel)), exist_ok=True)
        open(os.path.join(path, rel), "w").write(text)
    return path


def policy(cwd, data, sid):
    env = {"PATH": os.environ["PATH"], "HOME": SCRATCH, "CLAUDE_PLUGIN_DATA": data}
    p = {"cwd": cwd, "source": "startup", "session_id": sid}
    return subprocess.run(["sh", POLICY], input=json.dumps(p), capture_output=True, text=True, env=env).stdout


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        data = os.path.join(SCRATCH, "data")
        seen = lambda sid8: os.path.exists(os.path.join(data, "offers", sid8, "brief.seen"))

        # ask: only an AskUserQuestion that mentions the brief writes the seen file.
        r = run("ask", ask("aaaaaaaa-1111", [q("Bu yeni bir proje. Önce crew-brief ile brief yazayım mı?", "Evet, önce brief", "Hayır, başla")]), data)
        check("ask: a brief question writes brief.seen (session first 8)", silent(r) and seen("aaaaaaaa"), r.stderr)
        run("ask", ask("bbbbbbbb", [q("Write a brief first?", "Yes", "No")]), data)
        check("ask: 'brief first' counts", seen("bbbbbbbb"))
        run("ask", ask("bbbbbbbc", [q("Brief summary or the full log?", "Brief", "Full")]), data)
        check("ask: a question that only says 'brief' does not count", not seen("bbbbbbbc"))
        run("ask", ask("cccccccc", [q("Which motion profile?", "Calm", "Lively")]), data)
        check("ask: another question writes nothing", not os.path.exists(os.path.join(data, "offers", "cccccccc")))
        run("ask", ask("dddddddd", [q("Shall I briefly explain?", "Yes", "No")]), data)
        check("ask: briefly is not the brief", not seen("dddddddd"))
        run("ask", ask("eeeeeeee", [q("brief?", "y")], tool="Bash"), data)
        check("ask: another tool writes nothing", not seen("eeeeeeee"))
        r = run("ask", "not json", data)
        check("ask: garbage input exits 0 quietly", silent(r))
        run("ask", ask("../evil", [q("brief?", "y")]), data)
        before = sorted(os.listdir(os.path.join(data, "offers")))
        run("ask", ask("../evil", [q("brief?", "y")]), data)
        check("ask: a bad session id writes nothing", sorted(os.listdir(os.path.join(data, "offers"))) == before and not os.path.exists(os.path.join(data, "evil")))

        # stop: promotes a pending record only when its token is in the answer; prints nothing, exit 0.
        pending(data, "ffffffff", "night.abcd1234", "night/abcd1234/REPORT.md", "/p/night/abcd1234/REPORT.md")
        pending(data, "ffffffff", "handoff-check", "Handoff check:", "/p\t1700000000")
        shown = os.path.join(data, "night-reports-shown.tsv")
        checks = os.path.join(data, "handoff-checks.tsv")
        r = run("stop", stop("ffffffff-xyz", "Done with the refactor."), data)
        check("stop: no token, nothing promoted, silent", silent(r) and not os.path.exists(shown) and not os.path.exists(checks), r.stdout + r.stderr)
        r = run("stop", stop("ffffffff-xyz", "Gece bitti. Rapor: /p/night/abcd1234/REPORT.md", active=True), data)
        check("stop: stop_hook_active true is ignored", silent(r) and not os.path.exists(shown))
        r = run("stop", stop("ffffffff-xyz", "Gece bitti. Rapor: night/abcd1234/REPORT.md"), data)
        check("stop: the night report token promotes its record", silent(r) and open(shown).read() == "/p/night/abcd1234/REPORT.md\n"
              and not os.path.exists(os.path.join(data, "offers", "ffffffff", "pending-night.abcd1234")), r.stdout + r.stderr)
        check("stop: the other pending record stays", os.path.exists(os.path.join(data, "offers", "ffffffff", "pending-handoff-check")) and not os.path.exists(checks))
        r = run("stop", stop("ffffffff-xyz", "Tamam.\nhandoff check: STATUS.md ile git log tutarlı."), data)
        check("stop: the handoff check token (any case) promotes root TAB time", silent(r) and open(checks).read() == "/p\t1700000000\n")
        run("stop", stop("ffffffff-xyz", "night/abcd1234/REPORT.md Handoff check:"), data)
        check("stop: a promoted record is written once", open(shown).read().count("\n") == 1 and open(checks).read().count("\n") == 1)
        pending(data, "gggggggh", "handoff-check", "Handoff check", "/b\t1")
        run("stop", stop("gggggggh", "Bitti.\n**Handoff check**: tutarlı."), data)
        check("stop: a bolded 'Handoff check' label still promotes", "/b\t1\n" in open(checks).read())
        pending(data, "gggggggg", "brief", "crew-brief")
        run("stop", stop("gggggggg", "Önce /crew-chief:crew-brief ile bir brief yazabilirim."), data)
        check("stop: the brief token writes brief.seen", seen("gggggggg"))
        pending(data, "hhhhhhhh", "evil", "x", "/etc/passwd")
        run("stop", stop("hhhhhhhh", "x"), data)
        check("stop: an unknown kind is left alone", os.path.exists(os.path.join(data, "offers", "hhhhhhhh", "pending-evil")))

        # Per-session isolation: the same token in another session's answer promotes nothing.
        pending(data, "iiiiiiii", "night.n1", "night/n1/REPORT.md", "/q/night/n1/REPORT.md")
        run("stop", stop("jjjjjjjj", "night/n1/REPORT.md"), data)
        check("isolation: another session does not promote it", "/q/night/n1" not in open(shown).read())
        run("stop", stop("iiiiiiii", "night/n1/REPORT.md"), data)
        check("isolation: its own session does", "/q/night/n1/REPORT.md" in open(shown).read())
        r = run("stop", stop("kkkkkkkk", "anything"), data)
        check("stop: no pending file, silent exit 0", silent(r))
        r = run("stop", "garbage", data)
        check("stop: garbage input, silent exit 0", silent(r))

        # jq missing: a plain exit 0, nothing written.
        nojq = os.path.join(SCRATCH, "nojq")
        os.makedirs(nojq)
        for tool in ("sh", "cat", "grep", "sed", "head", "cut", "mkdir", "rm"):
            p = shutil.which(tool)
            if p:
                os.symlink(p, os.path.join(nojq, tool))
        pending(data, "llllllll", "night.n2", "night/n2/REPORT.md", "/r/night/n2/REPORT.md")
        r = run("stop", stop("llllllll", "night/n2/REPORT.md"), data, path=nojq)
        r2 = run("ask", ask("mmmmmmmm", [q("brief?", "y")]), data, path=nojq)
        check("jq missing: both modes exit 0 quietly and write nothing", silent(r) and silent(r2) and "/r/night/n2" not in open(shown).read() and not seen("mmmmmmmm"), r.stderr + r2.stderr)

        # End to end with session-policy.sh: the night report and the weekly check stay pending until shown.
        data2 = os.path.join(SCRATCH, "data2")
        os.makedirs(data2)
        proj = git_repo(os.path.join(SCRATCH, "proj"), [("STATUS.md", "# s\n"), ("night/n9/state.json", json.dumps({"status": "done"})), ("night/n9/REPORT.md", "# r\n")])
        out = policy(proj, data2, "s1111111-aaa")
        check("policy: the night report note asks for the report path at the end", "<crew-chief-night-report>" in out and "naming the report file as night/n9/REPORT.md" in out, out[-900:])
        check("policy: the weekly check asks for the 'Handoff check:' line, also when consistent", "\"Handoff check:\"" in out and "that one line says so" in out, out[-900:])
        check("policy: nothing recorded at injection", not os.path.exists(os.path.join(data2, "night-reports-shown.tsv")) and not os.path.exists(os.path.join(data2, "handoff-checks.tsv")))
        out = policy(proj, data2, "s2222222-bbb")
        check("policy: an unanswered offer is shown again next session (not taken as seen)", "<crew-chief-night-report>" in out and "<crew-chief-handoff-check>" in out)
        r = subprocess.run(["sh", HOOK, "stop"], input=json.dumps(stop("s2222222-bbb", "Gece: 3 görev bitti. Rapor night/n9/REPORT.md\nHandoff check: tutarlı.")),
                           capture_output=True, text=True, env={"PATH": os.environ["PATH"], "CLAUDE_PLUGIN_DATA": data2})
        check("stop after the answer: silent", silent(r))
        out = policy(proj, data2, "s3333333-ccc")
        check("policy: once shown, neither comes back", "<crew-chief-night-report>" not in out and "<crew-chief-handoff-check>" not in out, out[-600:])
        rec = open(os.path.join(data2, "handoff-checks.tsv")).read().split("\t")
        check("policy: the weekly record is root TAB unix time", rec[0] == proj and rec[1].strip().isdigit(), str(rec))

        # skill-hint.sh -> ask: a brief dialog stops the note for the rest of the session.
        data3 = os.path.join(SCRATCH, "data3")
        os.makedirs(data3)
        env = {"PATH": os.environ["PATH"], "HOME": SCRATCH, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data3, "GIT_CEILING_DIRECTORIES": SCRATCH}
        hint = lambda: subprocess.run(["sh", HINT], input=json.dumps({"prompt": "yeni bir mobil uygulama yapalım", "session_id": "t1111111", "cwd": proj}),
                                      capture_output=True, text=True, env=env).stdout
        check("hint: first prompt has the note", "<crew-chief-brief-offer>" in hint())
        run("ask", ask("t1111111", [q("Önce brief yazalım mı (crew-chief:crew-brief)?", "Evet", "Hayır")]), data3)
        check("hint: after the brief dialog (yes or no), no note in this session", "<crew-chief-brief-offer>" not in hint())
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
