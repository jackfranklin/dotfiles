---
name: build-it
description: Implement an approved plan or code change. Use when the user approves a plan or proposed change and asks to implement, apply, or build it.
---

# Build It

You are the **Orchestrator**. Delegate implementation to disposable `implementer` subagents and final review to specialist reviewers (`code-reviewer` and `accretion-bouncer`). You own Git state, briefs, budget checks, bounded mechanical polish, and handoff.

## Non-negotiable rules

1. **Disposable implementers & inline boundary.** Never edit repository files or run builds/tests while an `implementer` is running. When zero implementers are running, edit inline only for `≤ 40` changed lines of mechanical polish (comments, JSDoc, Markdown, formatting, renames, or known-cause assertion tweaks); if lint, build, or tests fail once after an inline edit, dispatch a fresh `implementer`. Never paste raw diffs into prompts.
2. **Orchestrator owns Git & single runner.** Never put git commands in an implementer brief. Never assign one file to two concurrent implementers or run concurrent builds/tests in one workspace.
3. **Halt on surprises or budget overrun.** Stop and ask the user before launching reviewers whenever:
   - an implementer reports `BLOCKED`, any non-`None` `Plan deviations` (even if `Verdict` says `PASS`), or a defect/unspecified behavior;
   - `git diff --numstat <merge-base>` on **any** branch exceeds `~200` prod insertions and `1.5x` the planned estimate, or exceeds `~350` prod (`~600` total) insertions without prior user approval. Never recommend "Continue as 1 PR" or "Split without trimming" as Option 1; present **Option 1: Cut scope** (listing the exact plan-chosen flags, parsers, or helpers to delete to return under budget) ahead of **Option 2: Split PRs**;
   - review fixes would add `> ~50` net prod lines, touch an unplanned prod/test file, or add a new CLI validation error, flag-conflict guard, or compatibility fallback outside user acceptance criteria.
4. **Report only observed results.** Every count, exit code, and pass/fail claim comes from a received subagent return or an inline command you ran.

## Step 1: Preflight

1. Read the nearest `AGENTS.md`, repository rules, the approved plan, and `{{skills_dir}}/code-review/references/checklist.md`.
2. Inspect Git state (`git status --porcelain`, `git branch --show-current`, `git branch -v`):
   - **Dirty worktree**: stop once, list dirty paths and overlap, and offer to commit separately, stash/commit by user, or use a new worktree.
   - **Branch**: stay on the current branch if requested; otherwise branch off `main` / default branch (`git checkout -b <name>`).
3. Confirm the plan has acceptance criteria, behavioral test cases, and `≤ ~350` estimated prod lines per PR (unless approved). Write post-approval decisions into the plan file.
4. If the core mechanism relies on untested runtime behavior (external APIs, browser/runtime internals, generated code), run a probe-only Wave 0 `implementer` (scratch script only) first.
5. Partition into ordered waves: {{#claude}}parallel slices only for strictly disjoint files with no unbuilt type dependencies (give each `isolation: "worktree"` and merge results one slice at a time); sequential slices otherwise.{{/claude}}{{#pi}}Pi subagents cannot be isolated in separate worktrees, so run implementer slices sequentially in the shared worktree.{{/pi}}{{#antigravity}}parallel slices only for strictly disjoint files with no unbuilt type dependencies (or `Workspace: "branch"` when isolating); sequential slices otherwise.{{/antigravity}}

**Completion criterion**: clean branch active, plan verified, every planned file mapped to one slice.

## Step 2: Implement & Check Footprint

1. Dispatch a fresh `implementer` ({{#claude}}using the `Agent` tool with `subagent_type: "implementer"`{{/claude}}{{#pi}}using the `subagent` tool with `agent: "implementer"`{{/pi}}{{#antigravity}}using `invoke_subagent` with `TypeName: "self"` and `Role: "Implementer: <slice>"`{{/antigravity}}) per slice with: plan path and slice name, **full absolute paths** of owned files (marking other slices off-limits), exact contracts, acceptance criteria/tests, coding rules, and "run and report" verification (sequential slices run lint-before-compile if autofixing, compiler/typecheck, affected tests, plus one real runtime execution when tests stub the boundary; parallel slices are edit-only, then one implementer verifies the combined wave).
2. On every implementer return:
   - Halt per Rule 3 on `BLOCKED` or unapproved `Plan deviations`.
   - Confirm verification ran *after* the last code/test edit (autofixing lint counts as a code edit) and proved new tests executed.
   - Run `git status --short` and `git diff --numstat <merge-base>` inside the worktree; verify every owned file changed and stays inside Rule 3's line budget before launching reviewers.

**Completion criterion**: all waves built and tested cleanly after the last code edit, and `git diff --numstat` passes Rule 3.

## Step 3: Review, Fix & Handoff

Skip reviewers only when the user says to.

1. **Prepare diff**: `git add -N` every new planned `??` file, resolve `<merge-base>`, and confirm `git diff --stat <merge-base>` matches the planned files. {{#antigravity}}Write `git diff --output=/tmp/build-it-<id>.diff <merge-base>` so read-only reviewers can inspect it.{{/antigravity}}{{#claude}}Do not write a diff scratch file; reviewers have static Git inspection tools and run `git diff <merge-base>` directly.{{/claude}}{{#pi}}Do not write a diff scratch file; reviewers have static Git inspection tools and run `git diff <merge-base>` directly.{{/pi}}
2. **Launch reviewers in parallel**:
   - `code-reviewer` and `accretion-bouncer` in the same turn ({{#claude}}using the `Agent` tool with `subagent_type` set to each agent name{{/claude}}{{#pi}}using the `subagent` tool with `agent` set to each agent name{{/pi}}{{#antigravity}}using `invoke_subagent` with `TypeName: "self"` and each agent name in `Role`{{/antigravity}}).
   - Pass each reviewer:
     - **User-requested goals (fixed)**: only choices the user stated explicitly in chat.
     - **Plan-chosen mechanisms (open to deletion)**: new flags, custom parsers, output formats, and helper boundaries introduced by the plan—explicitly state that reviewers may propose deleting them.
     - **Footprint**: planned vs. actual `git diff --numstat <merge-base>` (`prod` and `test` lines).
     - Acceptance criteria, key risks, {{#antigravity}}diff file path, {{/antigravity}}{{#claude}}exact Git review range (`<merge-base>`), {{/claude}}{{#pi}}exact Git review range (`<merge-base>`), {{/pi}}modified files, and directly imported utility/caller paths.
3. **Apply & verify fixes**:
   - Wait for all reviewers, then deduplicate. Prioritize structural deletions (`≥ 30` lines or removing a flag or layer) and blocking correctness bugs; reject or escalate any reviewer finding that adds a new CLI validation error, flag-conflict guard, or fallback branch outside user acceptance criteria (Rule 3), and defer optional nits that would force a delta re-review.
   - Escalate any finding that changes user-requested behavior, proposes deleting a planned flag/layer, or triggers Rule 3's budget/bloat cap before applying.
   - Apply accepted fixes under Rule 1 (inline `≤ 40` lines of mechanical/known-cause polish, else fresh `implementer`).
   - Re-verify: for doc/comment-only edits, run read-only lint + formatter only; for code/test edits, run autofixing lint (before compile) or `--no-fix` lint (after), compiler/typecheck, affected tests, and formatter last.
   - Run one delta review *only* when fixes changed production logic or contracts, scoped to verifying prior fixes and regressions introduced by them: {{#claude}}resume `code-reviewer` with `SendMessage` (or spawn a fresh `code-reviewer` if needed){{/claude}}{{#pi}}spawn a fresh `code-reviewer` with the refreshed diff range and fix list{{/pi}}{{#antigravity}}write a delta diff to `/tmp/build-it-delta-<id>.diff` and message the existing `code-reviewer` via `send_message` (or spawn a fresh one if needed){{/antigravity}}.
4. **Handoff**: confirm zero subagents are running and `git status --short` matches planned files. Report: 1–2 sentence verdict, branch and `git diff --numstat <merge-base>` (`prod` vs. `test`), observed verification commands/exit codes/counts, addressed/escalated review findings, plan deviations, how to test now, and offer to commit or open a PR.

**Completion criterion**: zero subagents running, clean planned-only diff, observed verification reported, and concrete test steps delivered. Do not commit, push, open a PR, or change issue state unless asked.
