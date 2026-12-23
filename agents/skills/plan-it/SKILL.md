---
disable-model-invocation: true
name: plan-it
description: Write a two-tier implementation plan. Use when asked to write a plan for a code change.
---

# Plan It

Produce an implementation plan serving two readers without duplicating prose:
1. **Human reviewer (above `---`)**: Understands the problem mechanism, technical decision, surgical code shape, and trade-offs in seconds.
2. **Fresh execution agent (below `---`)**: Receives exact file boundaries, changed contracts, stale-comment targets, and tabular test specs needed to implement in isolation with zero guesswork.

## Step 1: Investigation & Ponytail Ladder

Investigate the live codebase before drafting. Never run builds or test suites during planning.

1. **Scope check**: If the request spans multiple independent subsystems, propose splitting it into separate plans before drafting.
2. **Apply the Ponytail ladder** (pick the highest rung that solves the problem):
   - **No code**: Config, flag, or data change?
   - **Existing library or canonical owner**: Can a configuration option on a library already imported by the target file, or a small edit in the owning tool/subsystem, eliminate a wrapper or replacement? Never hand-roll a replacement without recording which options were checked.
   - **Runtime / stdlib**: Built-in language or platform API?
   - **Framework / repo utilities**: Existing helper or domain type in the codebase?
   - **Minimal composition**: Smallest change composing existing primitives.
   - **No unrequested surface**: Keep one-off validation harnesses out of production code (run them from a scratch script via `- **Verify**:`), prefer full-tree scans over custom `git diff` layers when a scan finishes in `<= ~2s`, and do not add unrequested sub-features, output dimensions, edge-case handlers, CLI flags, fallback modes, custom parsers, or stdout/stderr regex scrapers. Treat tentative user phrasing (such as *"we could add X"* or *"in the future or X"*) as **Deferred**, never locked in. Defer every unrequested addition to `- **Scope delta (opt-in)**:` as a Step 4 gate question.
3. **Verify codebase facts**: Read every target source, test, and directly invoked callee file to confirm exact symbol names, type signatures, method visibility and arity on modified class hierarchies (avoiding mechanical renames across untouched subclasses), sibling API conventions, callee synchronous/idempotent guarantees, test call conventions, and invalidated comments/JSDoc.

**Completion criterion**: Live source confirms every target file, directly invoked callee guarantee, sibling API convention, symbol signature, test entrypoint, and invalidated comment, and establishes the minimal approach.

## Step 2: Write the Two-Tier Plan Document

{{#antigravity}}
Save the plan in your conversation's artifact directory (`<Artifact Directory Path>/<slug>-plan.md`) with `ArtifactMetadata: { UserFacing: true, RequestFeedback: false }` when available; otherwise save to `/tmp/plan-<slug>.md`. Never write plan files inside a repository checkout.
{{/antigravity}}
{{#claude}}
Save the plan to `/tmp/plan-<slug>.md`. Never write plan files inside a repository checkout.
{{/claude}}
{{#pi}}
Save the plan to `/tmp/plan-<slug>.md`. Never write plan files inside a repository checkout.
{{/pi}}

### Structure

````markdown
# <Concise Title>

<Optional 1-line context: Issue: #... · Follow-up to #...>

## Why Change This

<1-2 sentences + tight numbered/bulleted breakdown of the concrete problem or failure mechanisms in current code, referencing primary symbols and file paths.>

## Approach & Trade-off

<Direct statement of the technical decision. Include a short (~10-line), readable code or `diff` snippet when surgical code is clearer than prose (list multi-condition rules as bulleted invariants rather than compressing them to fit, and do not re-narrate those lines in bullets), and a Mermaid diagram when multiple components or passes interact.>

- **Footprint**: `<N> prod files (~<L> prod lines: <componentA ~a, componentB ~b, ...>), <M> test rows (~<T> test lines, ~<L+T> total), <new contracts/invariants or "none">, <1 PR or stacked (<= 350 prod / <= 600 total lines per PR)>`
- **Scope delta (opt-in)**: `<Every unrequested sub-feature, output dimension, edge-case handler, CLI flag, flag-conflict guard, custom parser, stdout/stderr scraper, replaced library, untouched-subclass rename, or tentatively mentioned ("could add later") item — default each to Deferred unless approved; or "none">`
- **Trade-off**: <Explicit behavioral cost, rejected inputs, preserved invariants, and—when combining separately measurable optimizations—each change's own measured gain vs. added complexity.>

---

## Execution Spec

- **Worktree**: `/exact/path/to/repo-or-worktree`
- **Modify / Create**: `exact/path/to/File.ts`, `exact/path/to/File.test.ts` (<note unchanged public signatures or adjacent files not to touch>)

### Production Changes (`File.ts`)

- <Concrete logic edits, referencing any snippet in Approach rather than repeating it in prose.>
- <Specific JSDoc or inline comments invalidated by the change that must be updated.>

### Unit Tests (`File.test.ts`)

<Target `describe` block and call convention, followed by one row per distinct behavioral branch:>

| Branch | Input | Expected |
| :--- | :--- | :--- |
| <Scenario> | `<exact input>` | `<exact outcome>` |
````

### Scaling & Precision Rules

- **Proportional slicing**:
  - **Single slice ($N = 1$)**: Keep `## Execution Spec` flat (`### Production Changes` + `### Unit Tests`) as shown above. Never wrap a single unit of work in `### Slice 1` or `### Task 1`.
  - **Multiple slices ($N \ge 2$)**: Keep the top half (`Why Change This` + `Approach & Trade-off`) and `- **Worktree**` as a single unified overview, then partition `## Execution Spec` into `### Slice 1: <Name>`, `### Slice 2: <Name>` where slices carry independent test cycles or disjoint file sets—or split prerequisite bug fixes in shared infrastructure into an earlier stacked slice ahead of the new feature, even when both edit the same files. Inside each `### Slice N`, include its own `- **Modify / Create**` boundary, `#### Production Changes`, and `#### Unit Tests` table so each slice can be handed directly to an isolated `implementer` subagent.
- **Size budget**: Sum the itemized component estimates before writing `## Execution Spec` and keep each planned PR to at most ~350 estimated production lines and ~600 total lines including tests (unless the user explicitly approves a larger PR); if the sum exceeds either cap, cut unrequested features or split before drafting. If the plan introduces a new interface, virtualized I/O adapter, or state machine above ~80 lines—or any item listed in `Scope delta (opt-in)`—state in `Approach & Trade-off` why an existing library option, owning tool, or coarser output cannot solve the problem.
- **Delta-only contracts**: Add a `- **Interfaces**:` metadata bullet (under `Modify / Create`, both for $N = 1$ and per-slice for $N \ge 2$) only when the change introduces or modifies cross-file types or function signatures; omit `Interfaces` when public signatures are unchanged.
- **API & control-flow shape**: Read `{{skills_dir}}/code-review/references/checklist.md` (Core Principles, §1, and §2) and verify that every planned signature, dispatcher, teardown path, and snippet satisfies them.
- **No placeholders and no code dumps**:
  - Ban vague deferrals (`TBD`, `TODO`, `"similar to Slice 1"`, `"add appropriate error handling"`, `"write tests for the above"`).
  - Do not write full production method bodies (beyond the `Approach` snippet) or full `it(...)` test bodies and large fixture payloads.
- **Zero workflow minutia**: Omit git branch commands, compiler/build commands, formatters, linters, commit message choreography, and default `Verification` sections (workspace rules and `/build-it` own those mechanics). Add a 1-line `- **Verify**:` metadata bullet under `## Execution Spec` (or inside a specific `### Slice N`) *only* when validating the change requires a non-obvious check outside the modified test files (such as a standalone benchmark script, manual repro page, or untouched downstream/E2E suite).

**Completion criterion**: Plan file is written on disk in the two-tier format with zero placeholders, zero repeated prose between tiers, and zero boilerplate git/build/lint/verification commands.

## Step 3: Self-Audit

1. **Codebase, caller, and snapshot alignment**: Confirm every modified file, imported module, property name, function signature, and affected snapshot matches live source (or is created in an earlier slice) and matches identically across slices. Run 1–2 targeted `git grep -n` checks on modified symbols to locate external callers and shared contracts.
2. **Inline simplicity audit (always)**: Before handoff (and again whenever editing the plan after user feedback), check the drafted plan against four questions:
   - Does every bullet in `## Execution Spec` trace directly to an explicitly approved requirement (no unrequested sub-features, output dimensions, edge-case handlers, flags, parsers, scrapers, fallback modes, or hedged user mentions)?
   - If the user dropped a feature during review, do any sibling features lose value without it and need to be dropped in the same edit?
   - Does an existing library configuration option or owning tool eliminate a wrapper or replacement?
   - Does any edit force mechanical renames across untouched subclasses?
   Move every unrequested addition to `- **Scope delta (opt-in)**:` or cut it from the plan before handoff.
3. **Plan Accretion Bouncer**: When a plan creates a new script/module or estimates `> 150` prod lines, dispatch `accretion-bouncer` ({{#claude}}using the `Agent` tool with `subagent_type: "accretion-bouncer"`{{/claude}}{{#pi}}using the `subagent` tool with `agent: "accretion-bouncer"`{{/pi}}{{#antigravity}}using `invoke_subagent` with `TypeName: "accretion-bouncer"` and `Role: "Plan Accretion Bouncer"`{{/antigravity}}). Pass the saved plan path, the user's explicit goals from chat, and key touched/referenced file paths. Apply concrete deletions directly to the plan; surface contested items as Step 4 gate questions.
4. **Opt-in Pre-Mortem**: Dispatch `pre-mortem` ({{#claude}}using the `Agent` tool with `subagent_type: "pre-mortem"`{{/claude}}{{#pi}}using the `subagent` tool with `agent: "pre-mortem"`{{/pi}}{{#antigravity}}using `invoke_subagent` with `TypeName: "pre-mortem"` and `Role: "Plan Pre-Mortem"`{{/antigravity}}) *only* when the user explicitly writes `"with pre-mortem"`. Pass the saved plan path, high-level goal, and at most `4–5` narrow file or line ranges from Step 3.1. Fold factual fixes into the plan; surface guard-adding or scope-reducing findings as Step 4 gate questions (`0–3`).

**Completion criterion**: Every modified symbol, caller, and snapshot aligns with live source across slices; the itemized budget passes the prod/total line caps; the inline simplicity audit ran and every `Execution Spec` bullet traces to an approved requirement; `accretion-bouncer` completed when creating a new script/module or estimating `> 150` prod lines; `0–3` open gate questions are ready for handoff.

## Step 4: Handoff

Report the saved plan path followed by a terse **In-scope manifest** (files created/modified, bulleted behaviors with itemized `prod` + `test` line estimates, and any plan-chosen mechanisms not explicitly named by the user), echo `- **Scope delta (opt-in)**:` verbatim whenever it is not `none`, list any open gate questions (formatted so the user can answer inline or run `/one-by-one`), and ask:
1. How to proceed (`/one-by-one`, `/build-it`, or manual execution).
2. Whether to upload the approved plan to a GitHub issue (when the repo has a GitHub remote).

Do not repeat narrative rationale or test tables from the plan body.

### Optional GitHub Upload (only when the user asks)

Never pass a Markdown plan in a shell-quoted `--body "..."` argument. Always pass the saved plan file via `--body-file`:
- **Existing issue**: `gh issue comment <issue-number> --body-file <plan-path>`
- **New issue**: `gh issue create --title "[PLAN] <title>" --body-file <plan-path>`
- Apply the `ready-for-impl` label (`gh issue edit <issue-number> --add-label ready-for-impl`, creating the label if missing).

**Completion criterion**: Plan link, terse In-scope manifest with itemized line estimates, non-empty `Scope delta`, open gate questions (if any), and the next-step + optional GitHub upload prompt are presented concisely without repeating narrative prose from the artifact body.
