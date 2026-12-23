---
name: code-review
description: >
  Aggressive maintainability review focused on structural simplification, deleting
  complexity, type safety, resource leaks, efficiency, and unit test quality.
  Activate this skill ANY TIME the user asks for a code review or when you need
  to perform a senior-level, thorough analysis of code changes.
---

# Code Review

Harsh, expert code review focused on implementation quality, aggressive simplification, and long-term maintainability. **Be ambitious.** Do not merely identify local cleanup opportunities; actively search for "code judo" moves that make the implementation dramatically simpler and more elegant.

Review standards and checklists are maintained in `references/checklist.md`. Read `references/checklist.md` before applying the review.

## Workflow

1. **Context & Scope**:
   - Read the commit message (if any) and identify staged, unstaged, or outgoing branch changes.
   - When diffing against a base branch, use `git diff <base>...HEAD` (three-dot range) rather than `git diff $(git merge-base <base> HEAD) HEAD` — the three-dot form avoids a subshell so it matches Bash allowlists without extra prompts.
   - If a branch tracks a local parent branch (`remote = .`), diff strictly against the parent branch (`git diff <parent>...HEAD`) and inspect `git log -1 <parent>` to understand stack boundaries.
   - Run 1–2 targeted `git grep -n` checks on modified contracts or newly added helpers to locate callers and shared utilities.
2. **Static Review (direct or delegated)**:
   - **When running directly** (such as inside `code-reviewer` or a headless runner): read `references/checklist.md`, inspect the diff and unchanged caller/utility files statically (do not build or run tests), and evaluate every changed file against the checklist.
   - **When orchestrating a local review with subagents available**: dispatch `code-reviewer` and `accretion-bouncer` in parallel against the exact diff range, passing the modified file list, caller/utility paths, task context, and stack context (never paste the raw diff inline). Wait for both, verify every finding against live source, and deduplicate.
3. **Report**: Synthesize observations into a single cohesive report, grouped by impact (critical bugs, architectural, minor). Output the report directly in chat.
