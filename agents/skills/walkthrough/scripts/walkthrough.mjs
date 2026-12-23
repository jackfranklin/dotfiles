#!/usr/bin/env node
/**
 * Standalone CLI for `/walkthrough`:
 *   --inspect --repo <dir> [--base <ref>]
 *   --build   --repo <dir> --input <walkthrough.json> [--base <ref>] [--out <file.html>]
 *
 * Zero external dependencies. Produces a single self-contained HTML file with
 * embedded diff data, optional surrounding-context file lines, inline commenting,
 * and Copy-for-AI Markdown export.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { parseUnifiedDiff, sliceDiffLinesToRange } from './diff.mjs';

const execFileAsync = promisify(execFile);

const MAX_GIT_BUFFER_BYTES = 32 * 1024 * 1024;
const MAX_EMBEDDED_FILE_BYTES = 512 * 1024;
const BINARY_PROBE_BYTES = 8 * 1024;
const BASE_REF_FALLBACKS = Object.freeze([
  'origin/main',
  'origin/master',
  'main',
  'master',
]);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

async function runGit(repoDir, args, { execFileImpl = execFileAsync } = {}) {
  const result = await execFileImpl('git', args, {
    cwd: repoDir,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    maxBuffer: MAX_GIT_BUFFER_BYTES,
  });
  return String(result?.stdout ?? '');
}

function resolveUpstreamRef(fullUpstream, branch) {
  if (!fullUpstream) return '';
  if (fullUpstream.startsWith('refs/heads/')) {
    const localBranch = fullUpstream.slice('refs/heads/'.length);
    if (!localBranch || (branch && branch !== 'HEAD' && localBranch === branch)) {
      return '';
    }
    return localBranch;
  }
  if (fullUpstream.startsWith('refs/remotes/')) {
    const remoteRef = fullUpstream.slice('refs/remotes/'.length);
    const slashIdx = remoteRef.indexOf('/');
    if (slashIdx <= 0) return '';
    const remoteBranch = remoteRef.slice(slashIdx + 1);
    if (branch && branch !== 'HEAD' && remoteBranch === branch) return '';
    return remoteRef;
  }
  return '';
}

/**
 * Resolves the diff base ref and merge-base SHA for `repoDir`.
 * Uses configured `@{upstream}` when it points to a different branch,
 * otherwise falls back through `origin/main`, `origin/master`, `main`, and `master`.
 */
export async function resolveBaseRef(
  repoDir,
  { branch, execFileImpl = execFileAsync } = {},
) {
  const resolvedBranch =
    branch ||
    (
      await runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'], {
        execFileImpl,
      })
    ).trim();

  let usableUpstream = '';
  try {
    const upstreamRaw = await runGit(
      repoDir,
      ['rev-parse', '--symbolic-full-name', '@{upstream}'],
      { execFileImpl },
    );
    usableUpstream = resolveUpstreamRef(upstreamRaw.trim(), resolvedBranch);
  } catch {
    usableUpstream = '';
  }

  const candidates = [];
  for (const ref of [usableUpstream, ...BASE_REF_FALLBACKS]) {
    if (ref && !candidates.includes(ref)) candidates.push(ref);
  }

  for (const candidate of candidates) {
    try {
      const mergeBase = (
        await runGit(repoDir, ['merge-base', 'HEAD', candidate], {
          execFileImpl,
        })
      ).trim();
      if (mergeBase) return { baseRef: candidate, mergeBase };
    } catch {
      continue;
    }
  }

  // Fallback for single-branch repositories with commits: diff against HEAD.
  const headSha = (
    await runGit(repoDir, ['rev-parse', 'HEAD'], { execFileImpl })
  ).trim();
  return { baseRef: 'HEAD', mergeBase: headSha };
}

function parseUntrackedPaths(porcelainOutput) {
  if (!porcelainOutput) return [];
  const tokens = porcelainOutput.split('\0');
  const untracked = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    if (token.startsWith('2 ')) {
      i++;
      continue;
    }
    if (token.startsWith('? ')) {
      const relPath = token.slice(2);
      if (relPath) untracked.push(relPath);
    }
  }
  return untracked;
}

function formatGitDiffPath(relPath, prefix) {
  const full = `${prefix}${relPath}`;
  if (!/[\s"\\]/.test(full) && /^[\x20-\x7e]+$/.test(full)) return full;
  const escaped = full
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

function isInsideDir(candidate, root) {
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return candidate === root || candidate.startsWith(prefix);
}

function buildSyntheticUntrackedDiff(repoDir, relPath) {
  const absPath = path.resolve(repoDir, relPath);
  if (!isInsideDir(absPath, repoDir)) return '';
  let stat;
  try {
    stat = fs.lstatSync(absPath);
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return '';
    throw err;
  }
  if (!stat.isFile()) return '';

  const aPath = formatGitDiffPath(relPath, 'a/');
  const bPath = formatGitDiffPath(relPath, 'b/');
  if (stat.size > MAX_EMBEDDED_FILE_BYTES) {
    return `diff --git ${aPath} ${bPath}\nnew file mode 100644\nBinary files /dev/null and ${bPath} differ\n`;
  }

  let buf;
  try {
    buf = fs.readFileSync(absPath);
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'EISDIR') return '';
    throw err;
  }
  if (buf.subarray(0, Math.min(buf.length, BINARY_PROBE_BYTES)).includes(0)) {
    return `diff --git ${aPath} ${bPath}\nnew file mode 100644\nBinary files /dev/null and ${bPath} differ\n`;
  }

  const content = buf.toString('utf8');
  if (content.length === 0) {
    return `diff --git ${aPath} ${bPath}\nnew file mode 100644\n--- /dev/null\n+++ ${bPath}\n`;
  }
  const hasTrailingNewline = content.endsWith('\n');
  const rawLines = hasTrailingNewline
    ? content.slice(0, -1).split('\n')
    : content.split('\n');
  const addedLines = rawLines.map((line) => `+${line}`).join('\n');
  const noNewlineMarker = hasTrailingNewline
    ? ''
    : '\n\\ No newline at end of file';
  return (
    `diff --git ${aPath} ${bPath}\n` +
    `new file mode 100644\n` +
    `--- /dev/null\n` +
    `+++ ${bPath}\n` +
    `@@ -0,0 +1,${rawLines.length} @@\n` +
    `${addedLines}${noNewlineMarker}\n`
  );
}

/**
 * Resolves `candidatePath` to its canonical Git repository root.
 */
export async function resolveRepoRoot(candidatePath) {
  const real = fs.realpathSync(candidatePath);
  const baseDir = fs.lstatSync(real).isFile() ? path.dirname(real) : real;
  const topLevel = (
    await runGit(baseDir, ['rev-parse', '--show-toplevel'])
  ).trim();
  if (!topLevel) {
    throw new ValidationError(`Not a Git repository: ${candidatePath}`);
  }
  return fs.realpathSync(topLevel);
}

/**
 * Computes tracked + untracked worktree diff against merge-base.
 */
export async function computeWorktreeDiff(
  repoDir,
  { baseRefOverride, execFileImpl = execFileAsync } = {},
) {
  const [branchRaw, headShaRaw] = await Promise.all([
    runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'], { execFileImpl }),
    runGit(repoDir, ['rev-parse', 'HEAD'], { execFileImpl }),
  ]);
  const branch = branchRaw.trim();
  const headSha = headShaRaw.trim();

  let baseRef;
  let mergeBase;
  if (typeof baseRefOverride === 'string' && baseRefOverride.trim()) {
    const trimmed = baseRefOverride.trim();
    if (trimmed.startsWith('-')) {
      throw new ValidationError("Invalid --base ref: must not start with '-'.");
    }
    baseRef = trimmed;
    mergeBase = (
      await runGit(repoDir, ['merge-base', 'HEAD', trimmed], { execFileImpl })
    ).trim();
  } else {
    const resolved = await resolveBaseRef(repoDir, { branch, execFileImpl });
    baseRef = resolved.baseRef;
    mergeBase = resolved.mergeBase;
  }

  const [trackedDiff, statusOutput] = await Promise.all([
    runGit(
      repoDir,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        mergeBase,
      ],
      { execFileImpl },
    ),
    runGit(
      repoDir,
      ['status', '--porcelain=v2', '-z', '--untracked-files=all'],
      { execFileImpl },
    ),
  ]);

  const chunks = [];
  if (trackedDiff) {
    chunks.push(trackedDiff.endsWith('\n') ? trackedDiff : `${trackedDiff}\n`);
  }
  for (const relPath of parseUntrackedPaths(statusOutput)) {
    const synthetic = buildSyntheticUntrackedDiff(repoDir, relPath);
    if (synthetic) chunks.push(synthetic);
  }

  const diffText = chunks.join('');
  const diffHash = crypto.createHash('sha256').update(diffText).digest('hex');
  const parsedDiffByFile = parseUnifiedDiff(diffText);
  const modifiedFiles = [...parsedDiffByFile.keys()];

  let additions = 0;
  let deletions = 0;
  for (const fileDiff of parsedDiffByFile.values()) {
    additions += fileDiff.additions;
    deletions += fileDiff.deletions;
  }

  return {
    repoDir,
    branch,
    headSha,
    baseRef,
    mergeBase,
    diffText,
    diffHash,
    parsedDiffByFile,
    modifiedFiles,
    stats: { filesCount: parsedDiffByFile.size, additions, deletions },
  };
}

const VALID_ANNOTATION_KINDS = new Set(['why', 'guard', 'contract']);

/**
 * Validates the walkthrough JSON payload and ensures 100% file accounting against `modifiedFiles`.
 */
export function validateWalkthroughPayload(payload, modifiedFiles) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Walkthrough payload must be a JSON object.');
  }
  if (typeof payload.overview !== 'string' || !payload.overview.trim()) {
    throw new ValidationError('Walkthrough payload requires a non-empty overview.');
  }
  if (!Array.isArray(payload.walkthrough) || payload.walkthrough.length === 0) {
    throw new ValidationError(
      'Walkthrough payload requires a non-empty walkthrough array.',
    );
  }

  const modifiedSet = new Set(modifiedFiles);
  const covered = new Set();
  const seenChapterIds = new Set();

  for (const [cIdx, chapter] of payload.walkthrough.entries()) {
    if (!chapter || typeof chapter !== 'object') {
      throw new ValidationError('Each walkthrough chapter must be an object.');
    }
    if (typeof chapter.title !== 'string' || !chapter.title.trim()) {
      throw new ValidationError('Each walkthrough chapter requires a title.');
    }
    const chapterId = chapter.id ?? `chapter-${cIdx + 1}`;
    if (typeof chapterId !== 'string' || !chapterId.trim()) {
      throw new ValidationError(
        `Chapter "${chapter.title}" has an invalid id.`,
      );
    }
    if (seenChapterIds.has(chapterId)) {
      throw new ValidationError(`Duplicate chapter id "${chapterId}".`);
    }
    seenChapterIds.add(chapterId);

    if (!Array.isArray(chapter.hunks) || chapter.hunks.length === 0) {
      throw new ValidationError(
        `Chapter "${chapter.title}" requires a non-empty hunks array.`,
      );
    }

    const seenHunkIds = new Set();
    for (const [hIdx, hunk] of chapter.hunks.entries()) {
      if (typeof hunk?.file !== 'string' || !hunk.file.trim()) {
        throw new ValidationError(
          `Chapter "${chapter.title}" contains a hunk without a file path.`,
        );
      }
      if (!modifiedSet.has(hunk.file)) {
        throw new ValidationError(
          `Hunk in "${chapter.title}" references unknown file "${hunk.file}" not in modifiedFiles.`,
        );
      }
      const hunkId = hunk.id ?? `hunk-${cIdx + 1}-${hIdx + 1}`;
      if (typeof hunkId !== 'string' || !hunkId.trim()) {
        throw new ValidationError(
          `Hunk for "${hunk.file}" has an invalid id.`,
        );
      }
      if (seenHunkIds.has(hunkId)) {
        throw new ValidationError(
          `Duplicate hunk id "${hunkId}" in chapter "${chapterId}".`,
        );
      }
      seenHunkIds.add(hunkId);

      if (
        !Number.isSafeInteger(hunk.startLine) ||
        !Number.isSafeInteger(hunk.endLine) ||
        hunk.startLine < 1 ||
        hunk.endLine < hunk.startLine
      ) {
        throw new ValidationError(
          `Hunk for "${hunk.file}" has invalid startLine/endLine (${hunk.startLine}..${hunk.endLine}).`,
        );
      }
      if (typeof hunk.whyItMatters !== 'string' || !hunk.whyItMatters.trim()) {
        throw new ValidationError(
          `Hunk for "${hunk.file}" requires a non-empty whyItMatters.`,
        );
      }
      if (hunk.annotations !== undefined) {
        if (!Array.isArray(hunk.annotations)) {
          throw new ValidationError(
            `Hunk for "${hunk.file}" annotations must be an array when provided.`,
          );
        }
        for (const ann of hunk.annotations) {
          if (!ann || typeof ann !== 'object') {
            throw new ValidationError(
              `Annotation in "${hunk.file}" must be an object.`,
            );
          }
          if (
            !Number.isSafeInteger(ann.startLine) ||
            !Number.isSafeInteger(ann.endLine) ||
            ann.startLine < 1 ||
            ann.endLine < ann.startLine
          ) {
            throw new ValidationError(
              `Annotation in "${hunk.file}" has invalid startLine/endLine (${ann.startLine}..${ann.endLine}).`,
            );
          }
          if (
            ann.kind !== undefined &&
            !VALID_ANNOTATION_KINDS.has(ann.kind)
          ) {
            throw new ValidationError(
              `Annotation in "${hunk.file}" has invalid kind "${ann.kind}".`,
            );
          }
          if (typeof ann.body !== 'string' || !ann.body.trim()) {
            throw new ValidationError(
              `Annotation in "${hunk.file}" requires a non-empty body.`,
            );
          }
        }
      }
      covered.add(hunk.file);
    }
  }

  if (payload.mechanical !== undefined) {
    if (!Array.isArray(payload.mechanical)) {
      throw new ValidationError('mechanical must be an array when provided.');
    }
    for (const entry of payload.mechanical) {
      if (typeof entry?.file !== 'string' || !entry.file.trim()) {
        throw new ValidationError(
          'Each mechanical entry requires a file path.',
        );
      }
      if (!modifiedSet.has(entry.file)) {
        throw new ValidationError(
          `Mechanical entry references unknown file "${entry.file}" not in modifiedFiles.`,
        );
      }
      covered.add(entry.file);
    }
  }

  const missing = modifiedFiles.filter((file) => !covered.has(file));
  if (missing.length > 0) {
    throw new ValidationError(
      `Walkthrough must account for 100% of modifiedFiles. Missing: ${missing.join(', ')}`,
    );
  }
}

/**
 * Reads lines of each non-binary, non-deleted modified file (up to 512 KiB) so the
 * standalone HTML viewer can expand surrounding context offline.
 */
function readEmbeddedFileLines(repoDir, parsedDiffByFile) {
  const fileLines = {};
  for (const [relPath, fileDiff] of parsedDiffByFile.entries()) {
    if (fileDiff.isBinary || fileDiff.status === 'deleted') continue;
    const absPath = path.resolve(repoDir, relPath);
    if (!isInsideDir(absPath, repoDir)) continue;
    try {
      const stat = fs.lstatSync(absPath);
      if (!stat.isFile() || stat.size > MAX_EMBEDDED_FILE_BYTES) continue;
      const buf = fs.readFileSync(absPath);
      if (
        buf.subarray(0, Math.min(buf.length, BINARY_PROBE_BYTES)).includes(0)
      ) {
        continue;
      }
      const content = buf.toString('utf8');
      fileLines[relPath] = content.endsWith('\n')
        ? content.slice(0, -1).split('\n')
        : content.split('\n');
    } catch {
      continue;
    }
  }
  return fileLines;
}

/**
 * Resolves a walkthrough hunk against parsed file diffs, returning sliced lines and metadata.
 */
function resolveChapterHunk(hunk, parsedDiffByFile) {
  const fileDiff = parsedDiffByFile.get(hunk.file);
  if (!fileDiff) {
    return {
      ...hunk,
      status: 'missing',
      isBinary: false,
      lines: [],
      hiddenBefore: 0,
      hiddenAfter: 0,
      hunkHeader: '',
    };
  }
  if (fileDiff.isBinary || fileDiff.hunks.length === 0) {
    return {
      ...hunk,
      status: fileDiff.status,
      oldFile: fileDiff.oldFile,
      isBinary: fileDiff.isBinary,
      lines: [],
      hiddenBefore: 0,
      hiddenAfter: 0,
      hunkHeader: '',
    };
  }

  // Pick all git hunks overlapping [startLine, endLine], or fall back to all hunks in the file.
  const overlapping = fileDiff.hunks.filter((gh) => {
    const ghStart = gh.newStart;
    const ghEnd = gh.newStart + Math.max(gh.newCount, 1) - 1;
    return ghEnd >= hunk.startLine && ghStart <= hunk.endLine;
  });
  const selectedGitHunks = overlapping.length > 0 ? overlapping : fileDiff.hunks;
  const combinedLines = [];
  for (let i = 0; i < selectedGitHunks.length; i++) {
    if (i > 0) {
      combinedLines.push({
        type: 'gap',
        oldLine: null,
        newLine: null,
        text: selectedGitHunks[i].header,
      });
    }
    combinedLines.push(...selectedGitHunks[i].lines);
  }
  const sliced = sliceDiffLinesToRange(combinedLines, {
    startLine: hunk.startLine,
    endLine: hunk.endLine,
    padLines: 2,
  });

  return {
    ...hunk,
    status: fileDiff.status,
    oldFile: fileDiff.oldFile,
    isBinary: false,
    lines: sliced.lines,
    hiddenBefore: sliced.hiddenBefore,
    hiddenAfter: sliced.hiddenAfter,
    hunkHeader: selectedGitHunks[0]?.header ?? '',
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/**
 * Renders a self-contained HTML document containing the walkthrough, diff data,
 * embedded surrounding file lines, styles, and interactive viewer script.
 */
export function renderWalkthroughHtml({ diffBundle, payload, assetsDir }) {
  const resolvedAssetsDir =
    assetsDir || path.join(import.meta.dirname, '..', 'assets');
  const css = fs.readFileSync(path.join(resolvedAssetsDir, 'viewer.css'), 'utf8');
  const highlightJs = fs.readFileSync(
    path.join(resolvedAssetsDir, 'highlight.js'),
    'utf8',
  );
  const js = fs.readFileSync(path.join(resolvedAssetsDir, 'viewer.js'), 'utf8');

  const chapters = payload.walkthrough.map((chapter, cIdx) => ({
    id: chapter.id || `chapter-${cIdx + 1}`,
    title: chapter.title,
    summary: chapter.summary || '',
    hunks: chapter.hunks.map((hunk, hIdx) =>
      resolveChapterHunk(
        {
          id: hunk.id || `hunk-${cIdx + 1}-${hIdx + 1}`,
          ...hunk,
        },
        diffBundle.parsedDiffByFile,
      ),
    ),
  }));

  const allFiles = [...diffBundle.parsedDiffByFile.values()];
  const fileLines = readEmbeddedFileLines(
    diffBundle.repoDir,
    diffBundle.parsedDiffByFile,
  );

  const data = {
    repoName: path.basename(diffBundle.repoDir),
    repoDir: diffBundle.repoDir,
    branch: diffBundle.branch,
    baseRef: diffBundle.baseRef,
    diffHash: diffBundle.diffHash,
    stats: diffBundle.stats,
    overview: payload.overview,
    boundaryChanges: Array.isArray(payload.boundaryChanges)
      ? payload.boundaryChanges
      : [],
    chapters,
    mechanical: Array.isArray(payload.mechanical) ? payload.mechanical : [],
    allFiles,
    fileLines,
  };

  const title = `Walkthrough · ${data.repoName} (${data.branch})`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
${css}
  </style>
</head>
<body>
  <div id="app"></div>
  <div id="toast-root" aria-live="polite"></div>
  <script type="application/json" id="walkthrough-data">${escapeJsonForScript(data)}</script>
  <script>
${highlightJs}
${js}
  </script>
</body>
</html>
`;
}

function slugify(str) {
  return (
    String(str ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'repo'
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      inspect: { type: 'boolean', default: false },
      build: { type: 'boolean', default: false },
      repo: { type: 'string' },
      base: { type: 'string' },
      input: { type: 'string' },
      out: { type: 'string' },
    },
    strict: true,
  });

  if (values.inspect === values.build) {
    throw new ValidationError('Specify exactly one of --inspect or --build.');
  }
  if (!values.repo) {
    throw new ValidationError('Missing required --repo <path> argument.');
  }

  const repoDir = await resolveRepoRoot(values.repo);
  const diffBundle = await computeWorktreeDiff(repoDir, {
    baseRefOverride: values.base || undefined,
  });
  const slug = `${slugify(path.basename(repoDir))}-${slugify(diffBundle.branch)}-${diffBundle.diffHash.slice(0, 8)}`;

  if (values.inspect) {
    const diffPath = path.join(os.tmpdir(), `walkthrough-${slug}.diff`);
    fs.writeFileSync(diffPath, diffBundle.diffText, 'utf8');
    console.log(
      JSON.stringify(
        {
          repoDir,
          branch: diffBundle.branch,
          baseRef: diffBundle.baseRef,
          diffHash: diffBundle.diffHash,
          diffPath,
          modifiedFiles: diffBundle.modifiedFiles,
          stats: diffBundle.stats,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!values.input) {
    throw new ValidationError(
      'Missing required --input <walkthrough.json> argument for --build.',
    );
  }
  const payload = JSON.parse(fs.readFileSync(values.input, 'utf8'));
  validateWalkthroughPayload(payload, diffBundle.modifiedFiles);

  const html = renderWalkthroughHtml({ diffBundle, payload });
  const htmlPath = values.out
    ? path.resolve(values.out)
    : path.join(os.tmpdir(), `walkthrough-${slug}.html`);
  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  fs.writeFileSync(htmlPath, html, 'utf8');

  console.log(
    JSON.stringify(
      {
        htmlPath,
        branch: diffBundle.branch,
        baseRef: diffBundle.baseRef,
        diffHash: diffBundle.diffHash,
        filesCount: diffBundle.stats.filesCount,
        chaptersCount: payload.walkthrough.length,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 1;
  });
}
