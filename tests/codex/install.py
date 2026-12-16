"""Smoke-test a local marketplace in disposable homes. No model or hook trust needed."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix="crew-codex-test-") as tmp:
    root = Path(tmp).resolve()
    profile = root / "profile"
    profile.mkdir()
    env = dict(PATH=os.environ["PATH"], HOME=str(root), CODEX_HOME=str(profile),
               XDG_CONFIG_HOME=str(root / ".config"), TMPDIR=str(root))

    def install(*args):
        result = subprocess.run(["codex", "plugin", *args, "--json"], env=env, cwd=root,
                                capture_output=True, text=True, timeout=30)
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)

    market = install("marketplace", "add", str(repo))
    assert market["marketplaceName"] == "crew-chief-codex"
    plugin = install("add", "crew-chief@crew-chief-codex")
    installed = Path(plugin["installedPath"]).resolve()
    assert installed.is_relative_to(profile)
    assert not (installed / ".claude-plugin").exists()
    assert (installed / "panel.html").is_file()

    with subprocess.Popen(["codex", "app-server"], env=env, cwd=root, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as server:
        def rpc(i, method, params):
            message = dict(method=method, params=params)
            if i:
                message["id"] = i
            print(json.dumps(message), file=server.stdin, flush=True)
            if i:
                for line in server.stdout:
                    response = json.loads(line)
                    if response.get("id") == i:
                        assert "error" not in response, response
                        return response["result"]
                raise RuntimeError("app-server exited")

        try:
            rpc(1, "initialize", {"clientInfo": {"name": "crew_test", "version": "1.0"},
                                  "capabilities": {"experimentalApi": True}})
            rpc(None, "initialized", {})
            hooks = rpc(2, "hooks/list", {"cwds": []})["data"][0]
            assert not hooks["warnings"] and not hooks["errors"], hooks
            ours = [h for h in hooks["hooks"] if h.get("pluginId") == plugin["pluginId"]]
            assert len(ours) == 7 and all(h["trustStatus"] == "untrusted" for h in ours)
            skills = rpc(3, "skills/list", {"cwds": [], "forceReload": True})["data"][0]
            assert {s["name"] for s in skills["skills"] if s["name"].startswith("crew-chief:")} == {"crew-chief:crew-routing", "crew-chief:crew-bridge"}
            status = rpc(4, "mcpServerStatus/list", {"serverName": "crew-chief"})["data"][0]
            assert not status["toolsError"], status
            meta = status["tools"]["crew_panel"]["_meta"]
            assert meta["openai/ui"]["entrypoints"] == [{"type": "thread"}]
            panel = rpc(5, "mcpServer/resource/read", {"server": "crew-chief", "uri": meta["ui"]["resourceUri"]})
            html = panel["contents"][0]["text"]
            for name in ("cats.js", "panel.css", "panel.js"):
                assert (repo / "codex" / name).read_text() in html
            assert "crew_limits" in status["tools"]
            # Exercise real host metadata without a model request or trusting any hooks.
            def open_chat(i):
                thread = rpc(i, "thread/start", dict(ephemeral=True, cwd=str(root),
                             approvalPolicy="never", sandbox="read-only"))["thread"]["id"]
                for event, fields in [("SessionStart", {"source":"startup"}),
                                      ("UserPromptSubmit", {"prompt":"hello"})]:
                    result = subprocess.run(["node", str(installed / "hook.mjs")], env=env,
                        input=json.dumps(dict(session_id=thread,hook_event_name=event,cwd=str(root),**fields)),
                        cwd=root, capture_output=True, text=True, check=True)
                assert "crew_panel" in result.stdout
                return thread

            def tool(i, thread, name, args):
                return rpc(i, "mcpServer/tool/call", dict(threadId=thread, server="crew-chief",
                           tool=name, arguments=args))

            first = open_chat(6)
            second = open_chat(7)
            a = tool(8, first, "crew_current", {})["_meta"]["crew"]
            b = tool(9, second, "crew_current", {})["_meta"]["crew"]
            assert a["chat"] != b["chat"]
            assert tool(10, second, "crew_mode", {"ticket":a["ticket"], "mode":"saver"})["isError"]
            assert tool(11, first, "crew_mode", {"ticket":a["ticket"], "mode":"saver"})["_meta"]["crew"]["mode"] == "saver"
            assert tool(12, second, "crew_current", {})["_meta"]["crew"]["mode"] == "quality"
            assert not tool(13, first, "crew_bridge", {"ticket":a["ticket"], "action":"status"})["_meta"]["crew"]["enabled"]
            assert tool(14, second, "crew_bridge", {"ticket":a["ticket"], "action":"status"})["isError"]
            print("Codex package, hooks, routing skill, MCP entrypoint and HTML verified.")
        finally:
            server.terminate()
