# Skill checklist

Source: Uber Engineering, "How Uber Evals 1 Million Agent Skill Invocations a Month" (lint rules distilled from good skills). It is a guideline for crew-chief's own skills only; vendored skills (`skills/VENDORED.lock.json`) are never edited to fit it.

## Checklist (pass / fail)
1. Steps are numbered, and each step has one objective that can at least be soft-verified.
2. Each step names a concrete command and checks its result before the next step starts.
3. An error-recovery section lists failures and fixes as a table (symptom, cause, fix). "Try again" alone fails.
4. The SKILL.md body stays under about 500 lines.
5. The description is short and says when to use the skill.
6. Scripts and long references live in separate files (`assets/`, `references/`) that only the step that needs them loads.

## What a good description looks like here
About 200 to 350 characters, in this order: what it does (one clause), "Use when ..." (the user's words or command), and "Not for ..." / "Main session only" where it applies. No step list inside the description: that belongs in the body. Example: "Switches crew-chief's delegation mode for the rest of the session: auto, solo or delegate."

## Today (2026-11-26, own skills)
| Skill | Lines | Description (chars) | Numbered steps | Error / failure section |
|---|---|---|---|---|
| crew-brief | 46 | 497 | yes (5) | no |
| crew-handoff | 58 | 327 | yes (6) | no |
| crew-lint | 13 -> 24 | 589 -> 401 | no | no -> table |
| crew-mode | 20 | 199 | no (a rule list) | no |
| crew-night | 39 -> 50 | 616 -> 465 | yes (6) | no -> table |
| crew-research | 50 | 699 | yes (13) | no |
| crew-routing | 192 | 550 | yes (22) | partial ("Escalate, don't retry") |
| crew-setup | 59 | 235 | yes (10) | no |
| security | 26 | 570 | yes (7) | no |
| web-3d-perf | 76 | 355 | yes (12) | no |

Reading: no skill is over 500 lines. Every skill lacks an error table. Longest descriptions: crew-research, crew-night, crew-lint, security. crew-lint had the most failures (no steps, no error section, long description), then crew-night. Their error tables were added on 2026-11-26. Next in line: crew-research and security (long descriptions, no error table), crew-routing (192 lines, one 24 KB file; `references/` exists).
