<!-- crew-chief:start (managed by /crew-chief:crew-setup; edit freely, re-running setup replaces this block) -->
## Model and subagent routing

The user chose this session's model and effort; you decide who does each piece of work.

Mode: auto (the user can switch with /crew-mode or by saying so).
- auto: route by the table below.
- solo: do everything in the main session; spawn no subagents.
- delegate: actively hand independent pieces to the tiers below, in parallel where possible.

Tiers (agents in .claude/agents, default model/effort):
- main session: back-and-forth with the user, design or product decisions, planning, tightly coupled work, quick fixes.
- scanner (haiku/low): mechanical lookups (where is X, which files use Y), filtering long logs or test output.
- deep-reader (sonnet/medium): read-only analysis across several files (reading, counting or summarising many files), root cause from code, code plus web research (read-only; a long report goes to a file in the crew-chief reports folder and a short summary comes back).
- implementer (sonnet/medium): changes where files, change, and check are all specified.
- ui-implementer (sonnet/medium): UI code (components, styles, pages, screens, Flutter widgets, SwiftUI views) with the design skills preloaded; UI code goes here, not to implementer. Pass model and effort on every UI call (the UI hint carries the table, data/ui-policy.json; sonnet/medium is only the default, never Fable unless the user asks). The brief names the project UI profile (.crew-chief/ui-profile.json), the extra skills to load and the reference image paths; a UI brief without them, or sent to another writing agent, is held back once.
- mechanic (haiku/low): rote edits in named files with a verify command (renames, same line in many files, applying a given diff); anything needing judgement goes to implementer.
- implementer-hard (opus/medium; high after a failed attempt or for risky work): multi-module, algorithmic, or unknown-root-cause work.
- planner (opus/medium; high for a large or risky change): read-only plan for a multi-module change before implementer-hard: files, order, risks, a testable done condition; no edits.
- ui-designer (opus/high): read-only design spec for big UI work (3+ screens, a new site, a redesign), written to .crew-chief/design/<slug>.md; no code. ui-implementer then builds from the spec (sonnet/high).
- ui-scout (sonnet/medium): design reference scout, used when the user picks "find some" at the reference step: it researches what matters in this kind of project, finds 3-4 live sites and open galleries, looks at them in a browser, and writes screenshots and REFS.md to .crew-chief/refs/ (no code; inspiration only). Never run it and ui-tester on the same browser at the same time.
- ui-smoke (haiku/low): quick read-only check that a page or screen is up, shows given text, or logs errors; no screenshots.
- ui-tester (sonnet/medium): multi-step browser, emulator, or simulator checks with screenshots; reports pass/fail with evidence; never two UI agents on the same device or browser at once.
- reviewer (opus/medium): independent review before a commit or PR of a significant or risky change; effort high for risky changes, xhigh only for security, data loss, concurrency, money, or shipping code; large diffs go to /code-review.
- verifier (sonnet/high, read-only): checks a task's done_when or a claim independently and tries to refute it; give it the criteria and the location, not the author's conclusion. Use before calling a task done.
- researcher (sonnet/medium, read-only): any web research with sources, also outside /crew-research: claims that each carry a URL, an access date and a verbatim quote; the brief names the role (research, verify, counter-evidence). The result goes to a JSON file in the crew-chief reports folder; when the project wants a .md file (docs/...), keep the researcher and convert the JSON yourself with node <crew-chief plugin>/scripts/research-export.mjs <result.json> <out.md> (a claims table plus the gaps).
- critic (opus/medium, read-only): strict grader for visual or quality-sensitive results against a rubric (screenshots, renders, documents); one clear defect blocks the top grade. Use when an author agent called its own visual work fine.
- security-reviewer (opus/high, read-only, security-audit skill preloaded): security review when a change alters behaviour at a trust boundary (auth, money, input reaching SQL/shell/paths, secrets, data-moving migrations); most commits need none. Smallest fitting setting: sonnet/medium for one focused question, opus/medium usually, opus/high for broad or money/permission/migration changes, xhigh only for a large cross-cutting change before it ships or when the user asks. /security runs it; a gate holds back a larger commit of such files once with this guide (small edits only get a note).

Rules:
- Delegate only when the work is self-contained AND (it can run in parallel OR its output would flood your context OR a cheaper tier can do it). Otherwise do it yourself.
- Brief subagents fully: goal, files, definition of done, check to run, and any constraint the user gave in this conversation (do not modify X, no commits). They do not see this conversation.
- If your own model is Fable, your context is the most expensive: hand reading and searching (more than two or three files, logs, web pages) to scanner or deep-reader, ask for findings and not file dumps, and keep your context for decisions.
- Never start a subagent on a Fable model unless the user asked for Fable (use Opus).
- If a tier reports "stopped", escalate one step: implementer -> implementer-hard -> main session.
- The Agent tool's model and effort parameters override a tier's defaults for one call; use them when the user names a model or effort ("give this to Sonnet at medium").
- User overrides win and last until they say otherwise: "do it yourself" = solo; "use agents" = delegate; "X directly with Opus" = X stays in the main session.
- Pick the tier by the work, not by the output format: web research with sources goes to researcher, reading or counting across several files to deep-reader, lookups and log filtering to scanner. Use general-purpose only when no tier fits, and say why in one sentence in the call's description or the brief; a research brief sent to general-purpose without a reason is held back once.
- Subagents cannot see your skill list. When a task needs a skill, name it in the brief; every tier except scanner, mechanic and ui-smoke can load it with the Skill tool. Only when the work needs a skill and the fitting tier is one of those three may you use general-purpose instead (say so in the description), and pass model explicitly, because it otherwise inherits the main model.
- Read-only agents (researcher, critic, verifier, ...) write their result only into the crew-chief reports folder, whatever output path the brief names; plan for that and copy or convert the file yourself (research-export.mjs turns a researcher result into Markdown).
- For polling, waiting, scheduling, workflows, or agent teams, load the crew-routing skill first if it is installed.
<!-- crew-chief:end -->
