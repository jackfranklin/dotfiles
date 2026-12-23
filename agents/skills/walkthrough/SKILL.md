---
name: walkthrough
description: Author a structured, ordered interactive HTML walkthrough of local Git branch changes with inline commenting and copy-for-AI export. Use when the user invokes /walkthrough or asks for an interactive walkthrough of local branch edits before committing or opening a PR; not a defect-finding code review.
---

# Walkthrough

Generate a self-contained HTML walkthrough of the current Git branch's changes (tracked + untracked) so the user can review chapters in a browser, gather inline line-anchored comments, and copy them back into chat.

## Steps

1. **Inspect the worktree diff**:
   Run `--inspect` against the target Git repository (`--repo <repoDir>` is required; pass the current workspace directory when the user does not specify one):
   ```bash
   node {{skills_dir}}/walkthrough/scripts/walkthrough.mjs --inspect --repo <repoDir>
   ```
   Pass `--base <ref>` only if the user specifies an explicit base ref. If `modifiedFiles` is empty, report that the worktree has no changes against `baseRef` and stop cleanly without running `--build`.

2. **Read the diff and author `walkthrough.json`**:
   Read `<diffPath>` printed by `--inspect` (or reuse verified turn context for files you edited in this conversation, checking `<diffPath>` for any remaining files in `modifiedFiles`). Write a single JSON object conforming to the **Walkthrough JSON Schema** below to `/tmp/walkthrough-input-<slug>.json` (never inside the repository checkout).

3. **Build the standalone HTML file**:
   ```bash
   node {{skills_dir}}/walkthrough/scripts/walkthrough.mjs --build --repo <repoDir> --input /tmp/walkthrough-input-<slug>.json
   ```
   Pass the same `--base <ref>` flag if one was used in Step 1 so both commands diff against the same base ref.

4. **Hand off to the user**:
   Report the generated `htmlPath`, branch/base summary, and chapter count. Tell the user they can open it in their browser (e.g. `open <htmlPath>` on macOS or `xdg-open <htmlPath>` on Linux), add inline comments, and click **Copy comments for AI** to paste feedback back into chat.

**Completion criterion**: `walkthrough.json` accounts for 100% of `modifiedFiles`, `--build` exits `0`, and the reply includes the generated `htmlPath`.

## Walkthrough JSON Schema

Write a single JSON object (no Markdown fences around the file content):

```json
{
  "overview": "1-3 sentence intent summary of the branch changes.",
  "boundaryChanges": [
    "Key API, state, or behavior contract changed by this branch (may be [] when no contract changes)."
  ],
  "walkthrough": [
    {
      "id": "chapter-1",
      "title": "Short verb-first chapter heading",
      "summary": "1-2 sentences explaining why these hunks belong together.",
      "hunks": [
        {
          "id": "hunk-1-1",
          "file": "path/relative/to/repo.ts",
          "startLine": 10,
          "endLine": 42,
          "whyItMatters": "Why this change is needed: the problem it solves, tradeoff chosen, or constraint it enforces (never a summary of what the code does).",
          "annotations": [
            {
              "startLine": 14,
              "endLine": 21,
              "kind": "why",
              "title": "Short margin note title",
              "body": "Why this approach or invariant is needed (not what the lines do)."
            }
          ]
        }
      ]
    }
  ],
  "mechanical": [
    {
      "file": "path/to/lockfile-or-wiring.json",
      "summary": "Mechanical wiring or formatting update."
    }
  ]
}
```

### Authoring Rules

- **Chapters**: Produce 2–5 ordered chapters telling a coherent story (core model/data changes first, call sites/UI next, tests last). Use 1 chapter only for single-concern 1-file changes.
- **Strict nested `hunks[]`**: Every entry in `walkthrough` must contain a non-empty `hunks` array with 1-based **new-file (`+` side)** integer `startLine >= 1`, `endLine >= startLine` (use `1, 1` for binary, empty, or deleted files), and a non-empty `whyItMatters`.
- **Motivation, not narration**: Write `whyItMatters` (and `annotations[].body`) to explain *why* the change exists — the problem it prevents, tradeoff chosen, or requirement it satisfies. Never restate what is already obvious from reading the diff (e.g. write *"Caps telemetry memory under traffic spikes without adding a metrics backend"*, not *"Adds a 500-entry buffer for throttle events"*).
- **Tight hunk line ranges**: Scope each hunk's `startLine` and `endLine` tightly to the lines that belong to that chapter (the viewer slices large Git hunks to this range by default).
- **Line-anchored margin `annotations[]`**: Add 1–4 optional `annotations` on non-trivial hunks (> ~15 lines) with 1-based **new-file (`+` side)** integer bounds (`1 <= startLine <= endLine`) to call out non-obvious invariants (`"why"`), failure modes prevented (`"guard"`), or caller/API guarantees (`"contract"`). Keep each annotation body to 1–2 crisp sentences.
- **Exhaustive 100% file accounting**: Every path in `modifiedFiles` (or present in `<diffPath>`) must appear at least once in either `walkthrough[].hunks[].file` or `mechanical[].file`. Place build wiring, imports-only edits, formatting, and trivial renames in `mechanical`.
