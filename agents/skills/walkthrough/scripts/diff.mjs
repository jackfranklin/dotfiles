/**
 * Unified diff parser and hunk-slicing helpers for the standalone walkthrough generator.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const GIT_ESCAPE_MAP = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '\\': 92,
  '"': 34,
};

function unescapeGitQuoted(inner) {
  const bytes = [];
  const pushEncoded = (str) => {
    for (const b of textEncoder.encode(str)) {
      bytes.push(b);
    }
  };
  let plainStart = 0;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] !== '\\') continue;
    if (i > plainStart) pushEncoded(inner.slice(plainStart, i));
    i++;
    if (i >= inner.length) {
      plainStart = i;
      break;
    }
    const next = inner[i];
    if (next >= '0' && next <= '7') {
      let oct = next;
      if (inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
      if (inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
      bytes.push(parseInt(oct, 8));
    } else {
      const code = GIT_ESCAPE_MAP[next];
      if (code !== undefined) {
        bytes.push(code);
      } else {
        const cp = inner.codePointAt(i);
        pushEncoded(String.fromCodePoint(cp));
        if (cp > 0xffff) i++;
      }
    }
    plainStart = i + 1;
  }
  if (plainStart < inner.length) pushEncoded(inner.slice(plainStart));
  return textDecoder.decode(new Uint8Array(bytes));
}

function normalizeGitPath(rawPath, prefix = '') {
  let decoded = rawPath.trim();
  if (
    decoded.startsWith('"') &&
    decoded.endsWith('"') &&
    decoded.length >= 2
  ) {
    decoded = unescapeGitQuoted(decoded.slice(1, -1));
  }
  if (prefix && decoded.startsWith(prefix)) {
    return decoded.slice(prefix.length);
  }
  return decoded;
}

function findClosingQuote(str, startIdx) {
  for (let i = startIdx + 1; i < str.length; i++) {
    if (str[i] === '\\') {
      i++;
      continue;
    }
    if (str[i] === '"') return i;
  }
  return str.length - 1;
}

function parseDiffGitHeader(line) {
  const rest = line.slice('diff --git '.length);
  if (rest.startsWith('"')) {
    const endQuote = findClosingQuote(rest, 0);
    const oldToken = rest.slice(0, endQuote + 1);
    const newToken = rest.slice(endQuote + 1).trim();
    return {
      oldFile: normalizeGitPath(oldToken, 'a/'),
      file: normalizeGitPath(newToken, 'b/'),
    };
  }

  const quotedNewIdx = rest.indexOf(' "b/');
  if (quotedNewIdx !== -1) {
    return {
      oldFile: normalizeGitPath(rest.slice(0, quotedNewIdx), 'a/'),
      file: normalizeGitPath(rest.slice(quotedNewIdx + 1), 'b/'),
    };
  }

  let firstCandidate = null;
  let searchFrom = 0;
  while (searchFrom < rest.length) {
    const splitIdx = rest.indexOf(' b/', searchFrom);
    if (splitIdx === -1) break;
    const left = rest.slice(0, splitIdx);
    const right = rest.slice(splitIdx + 1);
    if (left.startsWith('a/') && right.startsWith('b/')) {
      const candidate = {
        oldFile: normalizeGitPath(left, 'a/'),
        file: normalizeGitPath(right, 'b/'),
      };
      if (candidate.oldFile === candidate.file) return candidate;
      if (!firstCandidate) firstCandidate = candidate;
    }
    searchFrom = splitIdx + 1;
  }

  if (firstCandidate) return firstCandidate;

  const spaceIdx = rest.indexOf(' ');
  if (spaceIdx === -1) {
    const single = normalizeGitPath(rest, 'a/');
    return { oldFile: single, file: single };
  }
  return {
    oldFile: normalizeGitPath(rest.slice(0, spaceIdx), 'a/'),
    file: normalizeGitPath(rest.slice(spaceIdx + 1), 'b/'),
  };
}

/**
 * Parses unified diff text into a map keyed by repository-relative file path.
 * @param {string} diffText Raw unified diff string.
 * @return {Map<string, Object>} Map from file path to parsed file diff.
 */
export function parseUnifiedDiff(diffText) {
  const result = new Map();
  if (!diffText || typeof diffText !== 'string') return result;

  const lines = diffText.split('\n');
  let current = null;
  let currentHunk = null;
  let oldCur = 0;
  let newCur = 0;
  let remainingOld = 0;
  let remainingNew = 0;

  function finalizeFile() {
    if (!current || !current.file) return;
    result.set(current.file, current);
  }

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      finalizeFile();
      const { oldFile, file } = parseDiffGitHeader(line);
      current = {
        file,
        oldFile,
        status: 'modified',
        additions: 0,
        deletions: 0,
        isBinary: false,
        hunks: [],
      };
      currentHunk = null;
      remainingOld = 0;
      remainingNew = 0;
      continue;
    }

    if (!current) continue;

    const inHunkBody =
      Boolean(currentHunk) && (remainingOld > 0 || remainingNew > 0);
    if (inHunkBody) {
      if (line.startsWith('\\')) continue;
      if (line.startsWith('+')) {
        currentHunk.lines.push({
          type: 'add',
          oldLine: null,
          newLine: newCur++,
          text: line.slice(1),
        });
        currentHunk.additions++;
        current.additions++;
        remainingNew = Math.max(0, remainingNew - 1);
        continue;
      }
      if (line.startsWith('-')) {
        currentHunk.lines.push({
          type: 'del',
          oldLine: oldCur++,
          newLine: null,
          text: line.slice(1),
        });
        currentHunk.deletions++;
        current.deletions++;
        remainingOld = Math.max(0, remainingOld - 1);
        continue;
      }
      if (line.startsWith(' ') || line === '') {
        currentHunk.lines.push({
          type: 'context',
          oldLine: oldCur++,
          newLine: newCur++,
          text: line === '' ? '' : line.slice(1),
        });
        remainingOld = Math.max(0, remainingOld - 1);
        remainingNew = Math.max(0, remainingNew - 1);
        continue;
      }
    }

    const hunkMatch = line.match(
      /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/,
    );
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      currentHunk = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        additions: 0,
        deletions: 0,
        lines: [],
      };
      current.hunks.push(currentHunk);
      oldCur = oldStart;
      newCur = newStart;
      remainingOld = oldCount;
      remainingNew = newCount;
      continue;
    }

    if (line.startsWith('\\') || currentHunk) continue;

    if (line.startsWith('new file mode ')) {
      current.status = 'added';
    } else if (line.startsWith('deleted file mode ')) {
      current.status = 'deleted';
    } else if (line.startsWith('rename from ')) {
      current.status = 'renamed';
      current.oldFile = normalizeGitPath(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      current.status = 'renamed';
      current.file = normalizeGitPath(line.slice('rename to '.length));
    } else if (
      line.startsWith('Binary files ') ||
      line === 'GIT binary patch'
    ) {
      current.isBinary = true;
    }
  }

  finalizeFile();
  return result;
}

/**
 * Slices a hunk's diff lines to the padded `[startLine - pad, endLine + pad]` new-line window
 * while keeping adjacent boundary deletions attached.
 * Treats `(1, 1)` as an unsliced whole-hunk sentinel for deleted, empty, or binary files.
 * @param {Array<Object>} lines Unified diff lines.
 * @param {{ startLine?: number, endLine?: number, padLines?: number }} [range={}] Target line window.
 * @return {{ lines: Array<Object>, hiddenBefore: number, hiddenAfter: number }} Sliced lines and hidden counts.
 */
export function sliceDiffLinesToRange(
  lines,
  { startLine, endLine, padLines = 2 } = {},
) {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { lines: [], hiddenBefore: 0, hiddenAfter: 0 };
  }
  if (
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine ||
    (startLine === 1 && endLine === 1)
  ) {
    return { lines: [...lines], hiddenBefore: 0, hiddenAfter: 0 };
  }

  const pad = Number.isSafeInteger(padLines) && padLines >= 0 ? padLines : 0;
  const winStart = Math.max(1, startLine - pad);
  const winEnd = endLine + pad;

  let firstMatchIdx = -1;
  let lastMatchIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const newLine = lines[i]?.newLine;
    if (newLine != null && newLine >= winStart && newLine <= winEnd) {
      if (firstMatchIdx === -1) firstMatchIdx = i;
      lastMatchIdx = i;
    }
  }

  if (firstMatchIdx === -1) {
    return { lines: [...lines], hiddenBefore: 0, hiddenAfter: 0 };
  }

  while (firstMatchIdx > 0 && lines[firstMatchIdx - 1]?.type === 'del') {
    firstMatchIdx--;
  }
  while (
    lastMatchIdx + 1 < lines.length &&
    lines[lastMatchIdx + 1]?.type === 'del'
  ) {
    lastMatchIdx++;
  }

  return {
    lines: lines.slice(firstMatchIdx, lastMatchIdx + 1),
    hiddenBefore: firstMatchIdx,
    hiddenAfter: lines.length - 1 - lastMatchIdx,
  };
}
