"""Tests for the stack note (data/stacks.json, scripts/stack-lib.sh): what subagent-start.sh tells implementer,
implementer-hard, reviewer, security-reviewer, planner, verifier and deep-reader about the project's stacks, and the brief
fallback of scripts/stack-brief-check.sh for a folder with no stack files yet.
Run: python3 tests/test_stacks.py (needs jq)."""
import json
import os
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
START = os.path.join(ROOT, "scripts", "subagent-start.sh")
BRIEF = os.path.join(ROOT, "scripts", "stack-brief-check.sh")
SCRATCH = os.path.join(ROOT, ".test-tmp", "stacks")
PROGRESS = "crew-chief progress rule:"
HEAD = "crew-chief stack note"
UNKNOWN = "crew-chief stack note: no known stack found in the project files."
SKILLS_REPORT = "Skills report: add one line `Skills: <the skills you loaded with the Skill tool, or none>` to your final report."
failures = []

if not shutil.which("jq"):
    print("skip: jq not installed")
    sys.exit(0)


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {str(detail)[:1500]}"))
    if not ok:
        failures.append(name)


def write(path, text=""):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").write(text)


def env(home, data):
    return {"PATH": os.environ["PATH"], "HOME": home, "CLAUDE_PLUGIN_ROOT": ROOT, "CLAUDE_PLUGIN_DATA": data, "GIT_CEILING_DIRECTORIES": SCRATCH}


class World:
    n = 0

    def __init__(self, files=None, installed=(), user=None, proj="proj"):
        World.n += 1
        self.base = os.path.join(SCRATCH, f"w{World.n}")
        self.home, self.data, self.proj = (os.path.join(self.base, x) for x in ("home", "data", proj))
        for d in (self.home, self.data, self.proj):
            os.makedirs(d)
        for s in installed:
            write(os.path.join(self.home, ".claude", "skills", s, "SKILL.md"), "x")
        if user is not None:
            write(os.path.join(self.home, ".claude", "crew-chief-stacks.json"), user if isinstance(user, str) else json.dumps(user))
        for rel, text in (files or {}).items():
            write(os.path.join(self.proj, rel), text)

    def brief(self, agent, prompt, session="s1"):
        payload = json.dumps({"session_id": session, "cwd": self.proj, "tool_name": "Agent", "tool_input": {"subagent_type": agent, "prompt": prompt, "description": "work"}})
        return subprocess.run(["/bin/sh", BRIEF], input=payload, capture_output=True, text=True, env=env(self.home, self.data))

    def start(self, agent, session="s1", cwd=None):
        payload = json.dumps({"session_id": session, "agent_type": agent, "agent_id": "a1", "cwd": self.proj if cwd is None else cwd})
        r = subprocess.run(["/bin/sh", START], input=payload, capture_output=True, text=True, env=env(self.home, self.data))
        if r.returncode != 0 or r.stderr:
            check(f"{agent}: exit 0, no stderr", False, f"rc={r.returncode} {r.stderr!r}")
        try:
            out = json.loads(r.stdout)["hookSpecificOutput"]
        except (ValueError, KeyError, TypeError):
            check(f"{agent}: output is valid JSON", False, r.stdout)
            return ""
        if not out.get("additionalContext", "").startswith(PROGRESS):
            check(f"{agent}: the progress rule comes first", False, out)
        return out["additionalContext"]


def skills_report():
    for agent in ("implementer", "implementer-hard", "reviewer", "security-reviewer", "planner", "verifier", "deep-reader"):
        out = World({"go.mod": "module x\n"}).start("crew-chief:" + agent)
        check(f"{agent} is asked for a Skills line in its report", out.endswith(SKILLS_REPORT), out[-200:])
    for agent in ("scanner", "mechanic", "researcher", "critic", "ui-tester", "ui-smoke"):
        out = World({"go.mod": "module x\n"}).start("crew-chief:" + agent)
        check(f"{agent} gets no Skills report line", "Skills report" not in out, out[-200:])


def uses(text):
    """The header line of the stack note ('' when there is none)."""
    for line in text.splitlines():
        if line.startswith(HEAD):
            return line
    return ""


def has(text, *labels):
    h = uses(text)
    return all(l in h for l in labels)


SPRING = "<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId></parent></project>"
FLUTTER = "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n"


def detection():
    cases = [
        ("python + FastAPI", {"requirements.txt": "fastapi==0.110\nuvicorn\n"}, ["Python (FastAPI)"], []),
        ("python + Django", {"pyproject.toml": "[project]\ndependencies = [\"Django>=5\"]\n"}, ["Python (Django)"], ["FastAPI"]),
        ("python + Flask", {"Pipfile": "[packages]\nflask = \"*\"\n"}, ["Python (Flask)"], []),
        ("plain python", {"setup.cfg": "[metadata]\nname = x\n"}, ["Python"], ["FastAPI", "Django", "Flask"]),
        ("node + express + typescript", {"package.json": json.dumps({"dependencies": {"express": "4"}}), "tsconfig.json": "{}"}, ["Node.js (Express, TypeScript)"], []),
        ("node + next + react", {"package.json": json.dumps({"dependencies": {"next": "15", "react": "19"}})}, ["Next.js", "React"], ["Vue"]),
        ("go", {"go.mod": "module x\n"}, ["Go"], []),
        ("rust", {"Cargo.toml": "[package]\nname = \"x\"\n"}, ["Rust"], []),
        ("java spring", {"pom.xml": SPRING}, ["Java/Spring Boot"], []),
        ("kotlin android", {"app/src/main/AndroidManifest.xml": "<manifest/>"}, ["Kotlin/Android"], []),
        ("swift ios", {"Package.swift": "// swift", "Sources/App/V.swift": "import SwiftUI\n"}, ["Swift/Apple"], []),
        ("swift macos (XcodeGen project.yml only)", {"project.yml": "targets:\n  A:\n    type: application\n    platform: macOS\n", "A/V.swift": "import SwiftUI\n"}, ["Swift/Apple"], ["Swift/iOS"]),
        ("swift macos (pbxproj)", {"A.xcodeproj/project.pbxproj": "MACOSX_DEPLOYMENT_TARGET = 14.0;\n", "A/V.swift": "import SwiftUI\n"}, ["Swift/Apple"], ["Swift/iOS"]),
        ("flutter", {"pubspec.yaml": FLUTTER}, ["Flutter/Dart"], []),
        ("expo", {"package.json": json.dumps({"dependencies": {"expo": "51"}})}, ["React Native/Expo", "Node.js"], []),
        ("dotnet", {"Api.csproj": "<Project/>"}, [".NET"], []),
        ("laravel", {"composer.json": json.dumps({"require": {"laravel/framework": "^11"}})}, ["PHP/Laravel"], []),
        ("rails", {"Gemfile": "source 'x'\ngem 'rails', '~> 7'\n"}, ["Ruby on Rails"], []),
        ("alembic", {"alembic.ini": "[alembic]\n"}, ["SQL and migrations"], []),
        ("supabase migrations", {"supabase/migrations/001_init.sql": "create table x();", "supabase/config.toml": ""}, ["SQL and migrations", "Supabase"], []),
        ("prisma", {"prisma/schema.prisma": "model X {}"}, ["SQL and migrations"], []),
        ("firebase", {"firebase.json": "{}"}, ["Firebase"], []),
        ("docker compose", {"docker-compose.yml": "services: {}\n"}, ["Docker"], []),
        ("github actions", {".github/workflows/ci.yml": "on: push\n"}, ["GitHub Actions"], []),
        ("terraform", {"main.tf": "terraform {}\n"}, ["Terraform"], []),
        ("flutter with its android/ and ios/ shell", {"pubspec.yaml": FLUTTER, "android/app/src/main/AndroidManifest.xml": "<manifest/>", "android/app/build.gradle": "apply plugin: 'com.android.application'\n", "ios/Runner/AppDelegate.swift": "import SwiftUI\n", "ios/Package.swift": "// swift"}, ["Flutter/Dart"], ["Kotlin/Android", "Swift/Apple"]),
        ("frontend-only package.json is not TypeScript", {"package.json": json.dumps({"dependencies": {"vite": "5", "react": "19"}})}, ["Node.js"], ["TypeScript"]),
        ("import decimalPlaces is not a money library", {"setup.py": "", "app/f.py": "import decimalPlaces\n"}, ["Python"], ["Money and amounts"]),
        ("Intl currency formatting is not a money domain", {"package.json": "{}", "src/a.js": "new Intl.NumberFormat('en', {style: 'currency', currency: 'USD'})\n"}, ["Node.js"], ["Money and amounts"]),
        ("money by dependency", {"package.json": json.dumps({"dependencies": {"stripe": "14"}})}, ["Money and amounts"], []),
        ("money by source words", {"setup.py": "", "app/pay.py": "from decimal import Decimal\n"}, ["Python", "Money and amounts"], []),
    ]
    for name, files, want, avoid in cases:
        out = World(files).start("crew-chief:reviewer")
        check(f"detect {name}", has(out, *want) and not any(a in uses(out) for a in avoid), uses(out) or out)
    negatives = [
        ("pubspec.yaml without flutter (pure Dart package)", {"pubspec.yaml": "name: x\n"}),
        ("composer.json without laravel", {"composer.json": "{}"}),
        ("Gemfile without rails", {"Gemfile": "gem 'sinatra'\n"}),
        ("migrations folder with no .sql", {"migrations/readme.txt": "x"}),
        ("money words only in tests and docs", {"tests/test_x.py": "ledger = 1\n", "docs/a.py": "currency = 1\n"}),
        ("tsconfig.json without package.json", {"tsconfig.json": "{}"}),
        ("a docs-only requirements.txt", {"docs/requirements.txt": "mkdocs\n"}),
        ("an examples-only Dockerfile", {"examples/Dockerfile": "FROM x\n"}),
        ("plain yaml with kind: is not Kubernetes", {"config.yaml": "kind: thing\nname: y\n", "ci.yml": "version: 1\n"}),
        ("build.gradle without the java plugin", {"build.gradle": "repositories { mavenCentral() }\n"}),
        ("a LaTeX .cls and a BASIC .bas are not VB6", {"thesis.cls": "\\NeedsTeXFormat{LaTeX2e}\n", "x.bas": "10 PRINT 1\n"}),
        ("a plain .sql file names no database", {"schema.sql": "create table t (id int);\n"}),
        ("a stray .conf file is not nginx", {"app.conf": "server_name x;\n"}),
        ("style.css without a theme header is not WordPress", {"style.css": "body { margin: 0 }\n"}),
        ("CMakeLists.txt for C only is not C++", {"CMakeLists.txt": "project(x C)\nadd_executable(x main.c)\n"}),
    ]
    for name, files in negatives:
        out = World(files).start("crew-chief:reviewer")
        check(f"no false hit: {name}", out.endswith(UNKNOWN + " Identify the stack yourself from the files you read, say which in your report, and do not assume skills you have not seen.\n" + SKILLS_REPORT), out)


def stack_labels(text):
    """The top-level stack labels of the header line, without their sub-stacks in brackets."""
    h = uses(text)
    for lead in ("this project uses ", "the brief names "):
        if lead in h:
            h = h.split(lead, 1)[1]
            break
    else:
        return []
    h = h.split(" (found in its files)")[0].split(". Check this")[0]
    out, depth, cur = [], 0, ""
    for ch in h:
        depth += ch == "("
        depth -= ch == ")"
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    out.append(cur.strip())
    return [x.split(" (")[0] for x in out if x]


def new_stacks():
    pkg = lambda deps: json.dumps({"dependencies": deps})
    ktor = 'plugins {\n    kotlin("jvm") version "2.0.0"\n    id("io.ktor.plugin") version "3.0.0"\n}\n'
    cases = [
        ("plain Java (Maven)", {"pom.xml": "<project/>"}, ["Java"], ["Java/Spring Boot"]),
        ("plain Java (Gradle java plugin)", {"build.gradle": "plugins {\n    id 'java'\n}\n"}, ["Java"], []),
        ("Spring Boot is not also plain Java", {"pom.xml": SPRING}, ["Java/Spring Boot"], ["Java"]),
        ("Kotlin/JVM server (Ktor) is not plain Java", {"build.gradle.kts": ktor}, ["Kotlin/JVM"], ["Java"]),
        ("Spring Boot multi-module build is not also plain Java", {"pom.xml": SPRING, "common/pom.xml": "<project/>"}, ["Java/Spring Boot"], ["Java"]),
        ("the word motor in pyproject.toml is not MongoDB", {"pyproject.toml": '[project]\ndescription = "stepper motor driver"\n'}, ["Python"], ["MongoDB"]),
        ("Android with a Ktor client is not Java or Kotlin/JVM", {"build.gradle.kts": 'plugins { id("com.android.application") }\n',
                                                                  "app/src/main/AndroidManifest.xml": "<manifest/>",
                                                                  "app/build.gradle.kts": 'dependencies { implementation("io.ktor:ktor-client-core:3.0.0") }\n'},
         ["Kotlin/Android"], ["Java", "Kotlin/JVM"]),
        ("WordPress site", {"wp-config.php": "<?php\n"}, ["WordPress"], []),
        ("WordPress plugin header", {"hello.php": "<?php\n/**\n * Plugin Name: Hello\n */\n"}, ["WordPress"], []),
        ("Elixir with Phoenix and Ecto", {"mix.exs": 'defp deps do\n  [{:phoenix, "~> 1.7"}, {:ecto_sql, "~> 3.10"}]\nend\n'}, ["Elixir"], []),
        ("C++ by CMake", {"CMakeLists.txt": "project(x LANGUAGES CXX)\n"}, ["C++"], []),
        ("C++ by source file", {"src/main.cpp": "int main() {}\n"}, ["C++"], []),
        ("Flutter desktop runners are not C++", {"pubspec.yaml": FLUTTER, "windows/CMakeLists.txt": "project(runner LANGUAGES CXX)\n",
                                                 "linux/main.cc": "int main() {}\n", "macos/Runner/AppDelegate.swift": "import Cocoa\n"},
         ["Flutter/Dart"], ["C++"]),
        ("Electron", {"package.json": json.dumps({"devDependencies": {"electron": "33"}})}, ["Node.js", "Electron"], []),
        ("Tauri with its Rust side", {"package.json": json.dumps({"devDependencies": {"@tauri-apps/cli": "2"}}),
                                      "src-tauri/tauri.conf.json": "{}", "src-tauri/Cargo.toml": "[dependencies]\ntauri = \"2\"\n"},
         ["Node.js", "Rust", "Tauri"], []),
        ("VB6 project", {"Project1.vbp": "Type=Exe\nForm=Form1.frm\n", "Form1.frm": "VERSION 5.00\nBegin VB.Form Form1\nEnd\n",
                         "Module1.bas": 'Attribute VB_Name = "Module1"\n'},
         ["Visual Basic 6", "Legacy code pages and line endings"], []),
        ("Delphi files are legacy code pages", {"App.dpr": "program App;\n", "Main.dfm": "object Form1: TForm1\nend\n"},
         ["Legacy code pages and line endings"], ["Visual Basic 6"]),
        ("working-tree-encoding in .gitattributes", {"go.mod": "module x\n", ".gitattributes": "*.txt working-tree-encoding=windows-1254\n"},
         ["Go", "Legacy code pages and line endings"], []),
        ("SQL Server scripts", {"db/schema.sql": "CREATE TABLE [dbo].[X] (id int)\nGO\n"}, ["SQL Server/T-SQL"], ["MySQL/MariaDB"]),
        ("SQL Server by a .NET package", {"Api.csproj": '<PackageReference Include="Microsoft.Data.SqlClient" />'}, [".NET", "SQL Server/T-SQL"], []),
        ("MySQL by compose image", {"docker-compose.yml": "services:\n  db:\n    image: mysql:8.4\n"}, ["MySQL/MariaDB", "Docker"], []),
        ("MariaDB by node driver", {"package.json": pkg({"mysql2": "3"})}, ["Node.js", "MySQL/MariaDB"], []),
        ("MySQL by InnoDB dump", {"schema.sql": "CREATE TABLE t (id int) ENGINE=InnoDB;\n"}, ["MySQL/MariaDB"], ["SQL Server/T-SQL"]),
        ("a postgres compose names no other database", {"compose.yaml": "services:\n  db:\n    image: postgres:16\n"}, ["Docker"],
         ["MySQL/MariaDB", "MongoDB", "Redis", "SQL Server/T-SQL"]),
        ("MongoDB by python driver", {"requirements.txt": "pymongo==4.8\n"}, ["Python", "MongoDB"], []),
        ("Redis by node client and compose", {"package.json": pkg({"ioredis": "5"}), "compose.yml": "services:\n  cache:\n    image: redis:7\n"},
         ["Node.js", "Redis", "Docker"], []),
        ("Kubernetes manifest", {"k8s/deploy.yaml": "apiVersion: apps/v1\nkind: Deployment\n"}, ["Kubernetes"], []),
        ("Helm chart", {"Chart.yaml": "apiVersion: v2\nname: x\n"}, ["Kubernetes"], []),
        ("Dockerfile and plain yaml are not Kubernetes", {"Dockerfile": "FROM node:22\n", "package.json": "{}", "config.yaml": "kind: x\n"},
         ["Docker", "Node.js"], ["Kubernetes"]),
        ("AWS CDK", {"cdk.json": "{}"}, ["AWS"], []),
        ("Terraform with the AWS provider", {"main.tf": 'provider "aws" {\n  region = "eu-west-1"\n}\n'}, ["Terraform", "AWS"], []),
        ("nginx config", {"nginx.conf": "events {}\n"}, ["nginx"], []),
        ("nginx base image", {"Dockerfile": "FROM nginx:1.27-alpine\n"}, ["Docker", "nginx"], []),
        ("GitLab CI", {".gitlab-ci.yml": "stages: [test]\n"}, ["GitLab CI"], ["GitHub Actions"]),
        ("Nx monorepo", {"package.json": "{}", "nx.json": "{}"}, ["Node.js", "Monorepo"], []),
        ("React Native windows/app.sln is not .NET", {"package.json": pkg({"react-native": "0.76"}), "windows/app.sln": "Microsoft Visual Studio Solution File\n"},
         ["Node.js"], [".NET"]),
        ("a C++ Visual Studio solution is not .NET", {"App.sln": "Microsoft Visual Studio Solution File\n", "main.cpp": "int main() {}\n"}, ["C++"], [".NET"]),
        ("a pyproject description naming packages is not a dependency",
         {"pyproject.toml": '[project]\nname = "x"\ndescription = "uses redis, boto3, pymongo, pymysql, stripe and supabase"\ndependencies = ["fastapi"]\n'},
         ["Python"], ["Redis", "AWS", "MongoDB", "MySQL/MariaDB", "Money and amounts", "Supabase"]),
        ("pyproject dependency strings (PEP 621)", {"pyproject.toml": '[project]\ndependencies = [\n  "redis[hiredis]>=5",\n  "boto3",\n]\n'}, ["Python", "Redis", "AWS"], ["MongoDB"]),
        ("pyproject poetry dependency table", {"pyproject.toml": '[tool.poetry.dependencies]\npython = "^3.12"\npymongo = "^4.8"\n'}, ["Python", "MongoDB"], ["Redis"]),
    ]
    for name, files, want, avoid in cases:
        out = World(files).start("crew-chief:reviewer")
        got = stack_labels(out)
        check(f"detect {name}", all(w in got for w in want) and not any(a in got for a in avoid), got or out)
    out = World({"mix.exs": '[{:phoenix, "~> 1.7"}, {:ecto_sql, "~> 3.10"}]\n'}).start("crew-chief:reviewer")
    check("Elixir sub-stacks are named", "Elixir (Ecto, Phoenix)" in uses(out), uses(out))
    out = World({"Chart.yaml": "apiVersion: v2\n"}).start("crew-chief:reviewer")
    check("Helm is a Kubernetes sub-stack", "Kubernetes (Helm)" in uses(out), uses(out))
    turbo = {"stacks": {"monorepo": {"subs": {"turbo": {"notes": {"write": ["TURBO-WRITE"]}}}}}}
    out = World({"package.json": "{}", "turbo.json": "{}"}, user=turbo).start("crew-chief:implementer")
    check("Turborepo user note for the implementer", "Monorepo (Turborepo)" in uses(out) and "  - Turborepo: TURBO-WRITE" in out, out)

    # user notes for the new stacks reach the right roles (the shipped notes are empty)
    un = lambda **k: {"stacks": {i: {"notes": n} for i, n in k.items()}}
    vb = {"Project1.vbp": "Type=Exe\n", "Form1.frm": "Begin VB.Form Form1\n"}
    vbn = un(vb6={"review": ["VB-REVIEW"]}, **{"legacy-encoding": {"review": ["LEGACY-REVIEW"], "write": ["LEGACY-WRITE"]}})
    rev = World(vb, user=vbn).start("crew-chief:reviewer")
    check("VB6: the reviewer gets the VB6 and legacy encoding review notes", "VB-REVIEW" in rev and "LEGACY-REVIEW" in rev and "LEGACY-WRITE" not in rev, rev)
    impl = World(vb, user=vbn).start("crew-chief:implementer")
    check("VB6: the implementer gets the write note only", "LEGACY-WRITE" in impl and "REVIEW" not in impl, impl)
    sec = World({"package.json": pkg({"redis": "4"})}, user=un(redis={"security": ["REDIS-SEC"]})).start("crew-chief:security-reviewer")
    check("Redis: the security reviewer gets the user security note", "REDIS-SEC" in sec, sec)
    sec = World({"build.gradle": "apply plugin: 'java'\n"}, user=un(java={"security": ["JAVA-SEC"]})).start("crew-chief:security-reviewer")
    check("plain Java: the security reviewer gets the user security note", "JAVA-SEC" in sec, sec)

    # Nuxt: detected; with no notes of its own it gets no bullet, the Vue note still comes
    nuxt = {"package.json": pkg({"nuxt": "3", "vue": "3"})}
    nn = {"stacks": {"node-ts": {"subs": {"vue": {"notes": {"security": ["VUE-SEC"]}}}}}}
    for agent in ("crew-chief:implementer", "crew-chief:reviewer", "crew-chief:security-reviewer"):
        out = World(nuxt, user=nn).start(agent)
        check(f"Nuxt is detected with no Nuxt bullet ({agent})", "Nuxt" in uses(out) and "  - Nuxt:" not in out, out)
    out = World(nuxt, user=nn).start("crew-chief:security-reviewer")
    check("Nuxt project: the Vue user security note still comes", "  - Vue: VUE-SEC" in out, out)

    # a heavy Node.js project with user notes on every stack still keeps Node.js's own bullet inside the caps
    heavy = {"package.json": pkg({"next": "15", "react": "19", "tailwindcss": "4", "vite": "6", "@prisma/client": "6", "drizzle-orm": "1",
                                  "@clerk/nextjs": "6", "next-auth": "5", "vitest": "3", "@playwright/test": "1", "stripe": "17", "ioredis": "5"}),
             "tsconfig.json": "{}", "Dockerfile": "FROM node\n", "k8s/d.yaml": "apiVersion: apps/v1\nkind: Deployment\n", "nx.json": "{}"}
    allreg = json.load(open(os.path.join(ROOT, "data", "stacks.json")))["stacks"]
    hn = {"stacks": {i: {"notes": {"review": [i.upper() + "-REVIEW"], "security": [i.upper() + "-SEC"], "write": [i.upper() + "-WRITE"]}}
                     | ({"subs": {"next": {"notes": {"review": ["NEXT-REVIEW"], "write": ["NEXT-WRITE"], "security": ["NEXT-SEC"]}}}} if i == "node-ts" else {})
                     for i in allreg}}
    for agent in ("crew-chief:implementer", "crew-chief:reviewer", "crew-chief:security-reviewer"):
        out = World(heavy, user=hn).start(agent)
        block = (out[out.index(HEAD):] if HEAD in out else "").replace("\n" + SKILLS_REPORT, "")
        left = block.split("Notes left out", 1)[1] if "Notes left out" in block else ""
        check(f"heavy Node.js project: notes fit the caps and Node.js keeps its bullets ({agent})",
              len(block) <= 2200 and "\n  - Next.js: NEXT-" in block and "Node.js" not in left, block)

    # brief words of the new stacks
    w = World()
    w.brief("crew-chief:implementer", "Write the Ktor service with a Redis cache.")
    check("brief names new stacks", "the brief names Kotlin/JVM, Redis" in w.start("crew-chief:implementer"))
    w = World()
    w.brief("crew-chief:implementer", "mix the colors, take the helm, rise like a phoenix, pass a lambda, then go next with nx")
    check("everyday words (mix, helm, phoenix, lambda, nx) name no stack", uses(w.start("crew-chief:implementer")).startswith(UNKNOWN))

    # every new stack and note keeps the registry's rules
    reg = json.load(open(os.path.join(ROOT, "data", "stacks.json")))
    cat = {c["id"] for c in json.load(open(os.path.join(ROOT, "data", "skill-catalog.json")))["categories"]}
    bad, cats = [], []
    for sid, s in reg["stacks"].items():
        for name, src in [(sid, s)] + [(f"{sid}.{k}", v) for k, v in s.get("subs", {}).items()]:
            cats += [src["catalog"]] if "catalog" in src else []
            for l in ("write", "review", "security"):
                b = src.get("notes", {}).get(l, [])
                bad += [f"{name}.{l}: {len(b)} bullets"] if len(b) > 4 else []
                bad += [f"{name}.{l}: {x}" for x in b if len(x) > 150 or ("." in name and x.lower().startswith(src["label"].lower()))]
    check("notes: at most 4 bullets per list, 150 characters each, no sub label repeated", not bad, bad)
    both = [f"{sid}: {x}" for sid, s in reg["stacks"].items() for src in [s] + list(s.get("subs", {}).values())
            for x in set(src.get("notes", {}).get("security", [])) & set(src.get("notes", {}).get("review", []))]
    check("no note is in both the security and the review list (the security reviewer gets both)", not both, both)
    srcs = [src for st in reg["stacks"].values() for src in [st] + list(st.get("subs", {}).values())]
    texts = [x for src in srcs for v in src.get("notes", {}).values() for x in ([v] if isinstance(v, str) else v) if x]
    check("the shipped registry has no note text at all (every notes list is empty)", not texts, texts[:3])
    check("every stack catalog id exists in the skill catalog", all(c in cat for c in cats), [c for c in cats if c not in cat])


def layouts():
    w = World({"requirements.txt": "fastapi\nstripe\n", "alembic.ini": "", "Dockerfile": "FROM python\n"})
    out = w.start("crew-chief:implementer")
    check("several at once: python + sql-migrations + money + docker", has(out, "Python (FastAPI)", "SQL and migrations", "Money and amounts", "Docker"), out)
    h = uses(out)
    check("several at once: by priority (language first, infra last)", h.index("Python") < h.index("SQL") < h.index("Money") < h.index("Docker"), h)

    w = World({"apps/web/package.json": json.dumps({"dependencies": {"next": "15"}}), "apps/mobile/pubspec.yaml": FLUTTER,
               "backend/pyproject.toml": "[project]\ndependencies = [\"fastapi\"]\n", "package.json": "{}"})
    out = w.start("crew-chief:planner")
    check("monorepo: apps/web + apps/mobile + backend", has(out, "Python (FastAPI)", "Node.js (Next.js)", "Flutter/Dart"), out)

    w = World({"other/infra/main.tf": "", "packages/a/b/go.mod": "module x\n", "x/y/z/package.json": "{}"})
    check("deeper than 2 levels is ignored", uses(w.start("crew-chief:reviewer")).startswith(UNKNOWN), w.start("crew-chief:reviewer"))

    w = World({"node_modules/package.json": "{}", "vendor/composer.json": json.dumps({"require": {"laravel/framework": "1"}}),
               ".venv/pyproject.toml": "", "venv/setup.py": "", "target/Cargo.toml": "", "dist/go.mod": "", "build/Dockerfile": "",
               "__pycache__/requirements.txt": "", ".dart_tool/pubspec.yaml": FLUTTER, "Pods/Package.swift": ""})
    out = w.start("crew-chief:reviewer")
    check("skipped folders are not scanned", uses(out).startswith(UNKNOWN), out)

    w = World({"apps/a/package.json": "{}"} | {f"apps/x{i:02d}/README": "" for i in range(70)} | {"zz/go.mod": "module x\n"})
    out = w.start("crew-chief:reviewer")
    check("at most 60 folders are scanned (zz/ after 70 app folders is not reached)", has(out, "Node.js") and "Go" not in uses(out), uses(out))

    out = World().start("crew-chief:verifier")
    check("empty folder: the unknown line", UNKNOWN in out and "Identify the stack yourself" in out and "do not assume skills" in out, out)

    w = World({"go.mod": "module x\n"}, proj="my proj")
    check("cwd with spaces", has(w.start("crew-chief:deep-reader"), "Go"), w.start("crew-chief:deep-reader"))

    w = World({"go.mod": "module x\n"})
    old = os.getcwd()
    os.chdir(w.proj)
    try:
        check("empty cwd: the current folder is used", has(w.start("crew-chief:reviewer", cwd=""), "Go"))
    finally:
        os.chdir(old)


def brief_fallback():
    w = World()
    r = w.brief("crew-chief:implementer", "Build a FastAPI service that takes Stripe payments.")
    check("brief check: exit 0, prints nothing", r.returncode == 0 and r.stdout == "" and r.stderr == "", r)
    f = os.path.join(w.data, "stack-brief", "s1-implementer")
    lines = open(f).read().splitlines() if os.path.exists(f) else []
    check("brief file holds fixed ids only, never the brief's text", lines and all(l.startswith(("stack ", "starts ")) for l in lines) and "Stripe" not in open(f).read(), lines)
    out = w.start("crew-chief:implementer")
    check("brief fallback: empty folder uses the brief's stacks", "the folder has no stack files yet; the brief names Python (FastAPI), Money and amounts" in out, out)
    check("brief fallback: used once", uses(w.start("crew-chief:implementer")).startswith(UNKNOWN))

    w = World()
    w.brief("implementer", "Write the terraform module.")
    check("brief for another role is not used", uses(w.start("crew-chief:reviewer")).startswith(UNKNOWN))
    check("bare agent type works for the brief and the start", "the brief names Terraform" in w.start("implementer"))

    w = World()
    w.brief("crew-chief:reviewer", "Review the Flask app.", session="p")
    w.brief("crew-chief:reviewer", "Review the Dockerfile.", session="p")
    a, b, c = (w.start("crew-chief:reviewer", session="p") for _ in range(3))
    check("parallel briefs merge and each start gets the union", all(has(x, "Python (Flask)", "Docker") for x in (a, b)), (a, b))
    check("parallel briefs: a third start gets nothing", uses(c).startswith(UNKNOWN), c)

    w = World()
    w.brief("crew-chief:implementer", "Add a Flutter screen.")
    f = os.path.join(w.data, "stack-brief", "s1-implementer")
    old = time.time() - 11 * 60
    os.utime(f, (old, old))
    check("brief file older than 10 minutes is ignored", uses(w.start("crew-chief:implementer")).startswith(UNKNOWN))

    w = World({"go.mod": "module x\n"})
    w.brief("crew-chief:implementer", "Add a Flutter screen.")
    out = w.start("crew-chief:implementer")
    check("project files win over the brief", has(out, "Go") and "Flutter" not in out, out)

    w = World()
    w.brief("crew-chief:implementer", "projeyi kur ve go ile next adımı yap; add guard rails and cargo tracking")
    check("everyday words (kur, go, next, rails, cargo) name no stack", uses(w.start("crew-chief:implementer")).startswith(UNKNOWN))
    w.brief("crew-chief:implementer", "Döviz kuru ve ödeme ekranı")
    check("Turkish brief words", "the brief names Money and amounts" in w.start("crew-chief:implementer"))

    w = World()
    r = w.brief("crew-chief:ui-implementer", "Build a FastAPI service.")
    check("brief check ignores the UI agents", r.returncode == 0 and not os.path.exists(os.path.join(w.data, "stack-brief")))


NOTES = {"stacks": {
    "python": {"notes": {"all": "PY-ALL", "write": ["PY-WRITE"], "review": ["PY-REVIEW"], "security": ["PY-SEC"]},
               "subs": {"fastapi": {"notes": {"review": ["FA-REVIEW"]}}}},
    "go": {"notes": {"review": ["GO-REVIEW"]}},
    "sql-migrations": {"notes": {"review": ["SQL-REVIEW"]}},
    "docker": {"notes": {"review": ["DOCKER-REVIEW"]}}}}
FOUR = {"requirements.txt": "fastapi\n", "go.mod": "module x\n", "alembic.ini": "", "Dockerfile": ""}
SEVEN = FOUR | {"Cargo.toml": "[package]\nname = \"x\"\n", "main.tf": "terraform {}\n", ".github/workflows/ci.yml": "on: push\n"}
SEVEN_IDS = ("python", "go", "rust", "sql-migrations", "docker", "terraform", "github-actions")


def roles_and_caps():
    w = World(FOUR, user=NOTES)
    impl = w.start("crew-chief:implementer-hard")
    rev = w.start("crew-chief:reviewer")
    sec = w.start("security-reviewer")
    check("write role gets the write notes only", "PY-ALL" in impl and "PY-WRITE" in impl and "PY-REVIEW" not in impl and "PY-SEC" not in impl, impl)
    check("review role gets the review notes only", "PY-REVIEW" in rev and "FastAPI: FA-REVIEW" in rev and "PY-WRITE" not in rev and "PY-SEC" not in rev, rev)
    check("security-reviewer gets security and review notes", "PY-SEC" in sec and "PY-REVIEW" in sec and "PY-WRITE" not in sec, sec)
    for agent in ("crew-chief:verifier", "crew-chief:planner", "crew-chief:deep-reader", "crew-chief:implementer"):
        check(f"{agent} gets a stack note", HEAD in w.start(agent))
    check("TODO-content placeholders never reach an agent", "TODO-content" not in rev and "TODO-content" not in World(FOUR).start("crew-chief:reviewer"))
    check("four stacks fit under the 5-stack cap", "DOCKER-REVIEW" in rev and "Notes left out" not in rev, rev)

    # seven stacks with notes: the cap keeps five, in priority order for the role
    w7 = World(SEVEN, user={"stacks": {k: {"notes": {"review": [k.upper() + "-REVIEW"], "security": [k.upper() + "-SEC"]}} for k in SEVEN_IDS}})
    rev = w7.start("crew-chief:reviewer")
    left = rev.split("Notes left out", 1)[1] if "Notes left out" in rev else ""
    check("5-stack cap: the sixth and seventh are left out and named",
          all(f"{k.upper()}-REVIEW" in rev for k in ("python", "go", "rust", "sql-migrations", "docker"))
          and "TERRAFORM-REVIEW" not in rev and "GITHUB-ACTIONS-REVIEW" not in rev
          and "Notes left out (limit: 5 stacks, 2200 characters; the last in this role's order go first): Terraform, GitHub Actions." in rev, rev)
    check("5-stack cap: the stacks line still names all seven", has(rev, "Python", "Go", "Rust", "SQL and migrations", "Docker", "Terraform", "GitHub Actions"), uses(rev))
    sec = w7.start("crew-chief:security-reviewer")
    check("security reviewer: infra comes after the languages, ahead of the data stores",
          all(f"{k.upper()}-SEC" in sec for k in ("python", "go", "rust", "terraform", "docker")) and "SQL-MIGRATIONS-SEC" not in sec
          and "GITHUB-ACTIONS-SEC" not in sec and sec.index("RUST-SEC") < sec.index("TERRAFORM-SEC") < sec.index("DOCKER-SEC")
          and sec.rstrip().endswith("go first): GitHub Actions, SQL and migrations.\n" + SKILLS_REPORT), sec)
    check("security reviewer: the stacks line keeps the registry order", uses(sec) == uses(rev), (uses(sec), uses(rev)))

    w6 = World({"requirements.txt": "x\n", "go.mod": "", "Cargo.toml": "", "Api.csproj": "<Project/>", "alembic.ini": "", "supabase/config.toml": ""},
               user={"stacks": {k: {"notes": {"review": [k.upper()]}} for k in ("python", "go", "rust", "dotnet", "sql-migrations", "supabase")}})
    out = w6.start("crew-chief:reviewer")
    check("a stack whose notes the cap left out still gets its skill line", "SUPABASE" not in out and out.rstrip().endswith("go first): Supabase.\n" + SKILLS_REPORT)
          and "recommended, user can install: " in out and "supabase-postgres-best-practices" in out.split("recommended, user can install: ", 1)[1], out)

    long = {"stacks": {k: {"notes": {"review": [k.upper() + " " + "x" * 700]}} for k in ("python", "go", "rust")}
                       | {k: {"notes": {"review": [k.upper() + "-SHORT"]}} for k in ("sql-migrations", "docker", "terraform", "github-actions")}}
    out = World(SEVEN | {"requirements.txt": "x\n"}, user=long).start("crew-chief:reviewer")
    block = out[out.index(HEAD):]
    left = block.rstrip().rsplit("Notes left out", 1)[1] if "Notes left out" in block else ""
    check("2200-character cap holds", len(block) <= 2200, len(block))
    check("2200-character cap cuts from the end of the order and says so", "PYTHON x" in block and "GO x" in block and "RUST x" not in block
          and "SQL-MIGRATIONS-SHORT" not in block and all(l in left for l in ("Rust", "SQL and migrations", "Docker", "Terraform", "GitHub Actions")), block[-300:])


def no_notes():
    """The shipped notes are empty: the block is the stacks line, the skill lines and the Skills report, nothing else."""
    files = FOUR | {"package.json": json.dumps({"dependencies": {"next": "15", "react": "19"}}), "supabase/config.toml": ""}
    for agent in ("crew-chief:implementer", "crew-chief:reviewer", "crew-chief:security-reviewer"):
        out = World(files, installed=("fastapi",)).start(agent)
        block = out[out.index(HEAD):]
        lines = block.splitlines()
        check(f"no shipped notes ({agent}): stacks line first, the skill lines, the Skills report last",
              lines[0].startswith(HEAD + ": this project uses Python (FastAPI)") and lines[0].endswith("(found in its files).")
              and any(l.startswith("Load now with the Skill tool: fastapi." if agent == "crew-chief:implementer" else "Available if relevant to the task") for l in lines)
              and any(l.startswith("recommended, user can install: ") for l in lines) and lines[-1] == SKILLS_REPORT, block)
        check(f"no shipped notes ({agent}): no bullet lines, no Notes left out line",
              not any(l.lstrip().startswith("- ") for l in lines) and "Notes left out" not in block, block)
    # a user file still supplies notes, and the bullets appear
    out = World(files, user=NOTES).start("crew-chief:reviewer")
    check("user notes are still shown", "- Python (FastAPI): PY-ALL" in out and "  - PY-REVIEW" in out and "  - FastAPI: FA-REVIEW" in out and out.endswith(SKILLS_REPORT), out)


def skills_lines():
    w = World({"requirements.txt": "fastapi\n", "supabase/config.toml": ""}, installed=("fastapi", "security-audit"))
    out = w.start("crew-chief:implementer")
    check("installed catalog skills are named to load", "Load now with the Skill tool: fastapi." in out, out)
    check("a stack with none installed gets one recommend line", "recommended, user can install: supabase-postgres-best-practices" in out and "npx" not in out, out)
    sec = w.start("crew-chief:security-reviewer")
    check("security-reviewer: no security-audit line (the agent preloads it)", "security-audit" not in sec, sec)
    out = World({"go.mod": ""}).start("crew-chief:reviewer")
    check("a stack without a catalog names no skills", "Load now" not in out and "recommended" not in out, out)
    # review fix 2026-11-28: only the writing roles are told to load the stack skills; read-only roles get the names only
    for agent in ("implementer", "implementer-hard"):
        out = w.start("crew-chief:" + agent)
        check(f"{agent} (writes): Load now", "Load now with the Skill tool: fastapi." in out and "Available if relevant" not in out, out)
    for agent in ("reviewer", "security-reviewer", "planner", "verifier", "deep-reader"):
        out = w.start("crew-chief:" + agent)
        check(f"{agent} (read-only): names only, no forced load", "Load now" not in out
              and "Available if relevant to the task (load one with the Skill tool only when the task needs it): fastapi." in out, out)


SIDE_ONLY = " Identify the language yourself from the files you read and say so in your report."


def side_stacks_only():
    """Only side stacks (priority 40 and up) found: the note also asks the agent to identify the language."""
    for name, files, label in (("GitHub Actions only", {".github/workflows/ci.yml": "on: push\n"}, "GitHub Actions"),
                               ("money only", {"lib/pay.py": "from decimal import Decimal\n"}, "Money and amounts"),
                               ("docker and redis only", {"Dockerfile": "FROM redis\n", "redis.conf": ""}, "Docker")):
        out = World(files).start("crew-chief:reviewer")
        check(f"side stacks only ({name}): the identify-the-language sentence", label in out and SIDE_ONLY in out, out)
    out = World({".github/workflows/ci.yml": "on: push\n", "go.mod": "module x\n"}).start("crew-chief:reviewer")
    check("a language stack plus a side stack: no identify sentence", "Go" in out and SIDE_ONLY not in out, out)


def overrides():
    user = {"stacks": {"elixir": {"label": "Elixir", "detect": {"priority": 15, "any": [{"file": "mix.exs"}]}, "notes": {"review": ["EX-REVIEW"]}},
                       "docker": {"label": "Containers"}}}
    out = World({"mix.exs": "", "Dockerfile": ""}, user=user).start("crew-chief:reviewer")
    check("user override adds a stack with notes and renames one", has(out, "Elixir", "Containers") and "EX-REVIEW" in out, out)
    bad = {"stacks": {"python": None, "docker": "x", "bad id!": {"label": "B", "detect": {"any": [{"file": "*"}]}}},
           "roles": {"Explore": ["review"]}}
    files = {"requirements.txt": "flask\n", "Dockerfile": "", "go.mod": ""}
    a = World(files, user=bad).start("crew-chief:reviewer")
    b = World(files).start("crew-chief:reviewer")
    check("malformed user entries are ignored", uses(a) == uses(b) and has(a, "Python (Flask)", "Docker"), (uses(a), uses(b)))
    check("a user role cannot give Explore a note", HEAD not in World(files, user=bad).start("Explore"))
    a = World(files, user="not json {").start("crew-chief:reviewer")
    check("a broken user file is ignored", uses(a) == uses(b), a)


def unchanged():
    files = {"package.json": json.dumps({"dependencies": {"react": "19"}}), "requirements.txt": "fastapi\n", "Dockerfile": ""}
    w = World(files)
    plain = World().start("Explore")
    check("progress rule alone for Explore in an empty folder", plain.startswith(PROGRESS) and HEAD not in plain)
    for agent in ("Explore", "general-purpose", "crew-chief:scanner", "crew-chief:mechanic", "crew-chief:researcher", "crew-chief:critic", "", "my-reviewer"):
        check(f"unrelated agent {agent or 'no type'}: unchanged", w.start(agent) == plain, w.start(agent))
    for agent in ("crew-chief:ui-implementer", "crew-chief:ui-designer", "crew-chief:ui-scout", "ui-implementer"):
        check(f"{agent}: no stack note", HEAD not in w.start(agent))
    out = w.start("crew-chief:reviewer")
    check("stack note comes after the progress rule, which is kept whole", out.startswith(plain + "\n\n" + HEAD), out[:400])

    bindir = os.path.join(SCRATCH, "bin")
    os.makedirs(bindir)
    for tool in ("cat", "dirname"):
        os.symlink(shutil.which(tool), os.path.join(bindir, tool))
    payload = json.dumps({"session_id": "s1", "agent_type": "crew-chief:reviewer", "cwd": w.proj})
    r = subprocess.run(["/bin/sh", START], input=payload, capture_output=True, text=True, env={"PATH": bindir, "HOME": w.home})
    check("no jq: subagent-start prints nothing, exit 0", r.returncode == 0 and r.stdout == "" and r.stderr == "", r)
    payload = json.dumps({"session_id": "s1", "cwd": w.proj, "tool_input": {"subagent_type": "crew-chief:implementer", "prompt": "FastAPI"}})
    r = subprocess.run(["/bin/sh", BRIEF], input=payload, capture_output=True, text=True, env={"PATH": bindir, "HOME": w.home, "CLAUDE_PLUGIN_DATA": w.data})
    check("no jq: stack-brief-check does nothing, exit 0", r.returncode == 0 and r.stdout == "" and r.stderr == "" and not os.path.exists(os.path.join(w.data, "stack-brief")), r)
    r = subprocess.run(["/bin/sh", BRIEF], input="not json", capture_output=True, text=True, env=env(w.home, w.data))
    check("garbage input: stack-brief-check does nothing, exit 0", r.returncode == 0 and r.stdout == "" and r.stderr == "")

    hooks = json.load(open(os.path.join(ROOT, "hooks", "hooks.json")))
    agent_cmds = [h["command"] for e in hooks["hooks"]["PreToolUse"] if e.get("matcher") == "Agent" for h in e["hooks"]]
    check("hooks.json runs stack-brief-check.sh on Agent", any("stack-brief-check.sh" in c for c in agent_cmds), agent_cmds)
    check("stack-brief-check.sh is executable", os.access(BRIEF, os.X_OK))


def main():
    shutil.rmtree(SCRATCH, ignore_errors=True)
    os.makedirs(SCRATCH)
    try:
        detection()
        new_stacks()
        layouts()
        brief_fallback()
        roles_and_caps()
        skills_report()
        no_notes()
        skills_lines()
        side_stacks_only()
        overrides()
        unchanged()
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print("FAIL" if failures else "OK", f"({len(failures)} failures)")
    sys.exit(1 if failures else 0)


main()
