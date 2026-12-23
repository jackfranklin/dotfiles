import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  parseUnifiedDiff,
  sliceDiffLinesToRange,
} from './skills/walkthrough/scripts/diff.mjs';
import {
  renderWalkthroughHtml,
  resolveBaseRef,
  validateWalkthroughPayload,
  ValidationError,
} from './skills/walkthrough/scripts/walkthrough.mjs';

const WALKTHROUGH_DIR = path.join(import.meta.dirname, 'skills', 'walkthrough');
const SCRIPT_PATH = path.join(WALKTHROUGH_DIR, 'scripts', 'walkthrough.mjs');

function loadBrowserScript(relPath: string) {
  const source = fs.readFileSync(path.join(WALKTHROUGH_DIR, relPath), 'utf8');
  const context: Record<string, any> = {};
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context;
}

describe('parseUnifiedDiff', () => {
  it('parses modified, added, and binary file diffs', () => {
    const diff = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      'diff --git a/logo.png b/logo.png',
      'new file mode 100644',
      'Binary files /dev/null and b/logo.png differ',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    assert.equal(parsed.size, 2);

    const app = parsed.get('src/app.ts');
    assert.equal(app.additions, 2);
    assert.equal(app.deletions, 1);
    assert.equal(app.hunks.length, 1);

    const logo = parsed.get('logo.png');
    assert.equal(logo.status, 'added');
    assert.equal(logo.isBinary, true);
  });

  it('unescapes quoted paths and tracks renames', () => {
    const diff = [
      'diff --git "a/dir with spaces/caf\\303\\251.txt" "b/dir with spaces/caf\\303\\251-new.txt"',
      'similarity index 100%',
      'rename from "dir with spaces/caf\\303\\251.txt"',
      'rename to "dir with spaces/caf\\303\\251-new.txt"',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    const entry = parsed.get('dir with spaces/café-new.txt');
    assert.ok(entry);
    assert.equal(entry.status, 'renamed');
    assert.equal(entry.oldFile, 'dir with spaces/café.txt');
  });
});

describe('sliceDiffLinesToRange', () => {
  it('slices lines to the target range while preserving adjacent deletions', () => {
    const lines = [
      { type: 'context', oldLine: 1, newLine: 1, text: 'l1' },
      { type: 'del', oldLine: 2, newLine: null, text: 'old2' },
      { type: 'add', oldLine: null, newLine: 2, text: 'new2' },
      { type: 'context', oldLine: 3, newLine: 3, text: 'l3' },
      { type: 'context', oldLine: 4, newLine: 4, text: 'l4' },
    ];

    const sliced = sliceDiffLinesToRange(lines, {
      startLine: 2,
      endLine: 2,
      padLines: 0,
    });
    assert.deepEqual(
      sliced.lines.map((l) => l.text),
      ['old2', 'new2'],
    );
    assert.equal(sliced.hiddenBefore, 1);
    assert.equal(sliced.hiddenAfter, 2);
  });

  it('keeps all lines for deleted-only hunks while slicing real (1, 1) ranges', () => {
    const deletedLines = [
      { type: 'del', oldLine: 1, newLine: null, text: 'gone' },
      { type: 'del', oldLine: 2, newLine: null, text: 'gone2' },
    ];
    assert.equal(
      sliceDiffLinesToRange(deletedLines, { startLine: 1, endLine: 1 }).lines
        .length,
      2,
    );

    const addedLines = Array.from({ length: 10 }, (_, idx) => ({
      type: 'add',
      oldLine: null,
      newLine: idx + 1,
      text: `line ${idx + 1}`,
    }));
    const sliced = sliceDiffLinesToRange(addedLines, {
      startLine: 1,
      endLine: 1,
      padLines: 1,
    });
    assert.deepEqual(
      sliced.lines.map((l) => l.newLine),
      [1, 2],
    );
  });
});

describe('resolveBaseRef', () => {
  it('uses upstream when it points to a different branch and falls back otherwise', async () => {
    const mockExec = async (_cmd: string, args: string[]) => {
      if (args[0] === 'rev-parse' && args[1] === '--symbolic-full-name') {
        return { stdout: 'refs/remotes/origin/main\n' };
      }
      if (args[0] === 'merge-base' && args[2] === 'origin/main') {
        return { stdout: 'deadbeef\n' };
      }
      throw new Error(`unexpected: ${args.join(' ')}`);
    };

    const resolved = await resolveBaseRef('/tmp/fake', {
      branch: 'feat-x',
      execFileImpl: mockExec,
    });
    assert.deepEqual(resolved, {
      baseRef: 'origin/main',
      mergeBase: 'deadbeef',
    });
  });

  it('ignores upstream matching the current branch and falls back to main', async () => {
    const mockExec = async (_cmd: string, args: string[]) => {
      if (args[0] === 'rev-parse' && args[1] === '--symbolic-full-name') {
        return { stdout: 'refs/remotes/origin/feat-x\n' };
      }
      if (args[0] === 'merge-base' && args[2] === 'main') {
        return { stdout: 'cafebabe\n' };
      }
      throw new Error('not found');
    };

    const resolved = await resolveBaseRef('/tmp/fake', {
      branch: 'feat-x',
      execFileImpl: mockExec,
    });
    assert.deepEqual(resolved, { baseRef: 'main', mergeBase: 'cafebabe' });
  });
});

describe('validateWalkthroughPayload', () => {
  const validBase = () => ({
    overview: 'Updates parser.',
    walkthrough: [
      {
        id: 'c1',
        title: 'Update parser',
        summary: 'Main change.',
        hunks: [
          {
            id: 'h1',
            file: 'a.ts',
            startLine: 1,
            endLine: 5,
            whyItMatters: 'Core fix.',
          },
        ],
      },
    ],
    mechanical: [] as Array<{ file: string; summary?: string }>,
  });

  it('rejects payloads that omit modified files', () => {
    assert.throws(
      () => validateWalkthroughPayload(validBase(), ['a.ts', 'b.ts']),
      (err) => err instanceof ValidationError && /b\.ts/.test(err.message),
    );
  });

  it('rejects hunks or mechanical entries referencing unknown files', () => {
    const badHunk = validBase();
    badHunk.walkthrough[0].hunks.push({
      id: 'h2',
      file: 'ghost.ts',
      startLine: 1,
      endLine: 2,
      whyItMatters: 'Typo.',
    });
    assert.throws(
      () => validateWalkthroughPayload(badHunk, ['a.ts']),
      (err) => err instanceof ValidationError && /ghost\.ts/.test(err.message),
    );

    const badMech = validBase();
    badMech.mechanical.push({ file: 'missing.json', summary: 'Typo.' });
    assert.throws(
      () => validateWalkthroughPayload(badMech, ['a.ts']),
      (err) =>
        err instanceof ValidationError && /missing\.json/.test(err.message),
    );
  });

  it('rejects duplicate chapter or hunk ids and invalid annotations', () => {
    const dupChapter = validBase();
    dupChapter.walkthrough.push(structuredClone(dupChapter.walkthrough[0]));
    assert.throws(
      () => validateWalkthroughPayload(dupChapter, ['a.ts']),
      (err) =>
        err instanceof ValidationError &&
        /Duplicate chapter id/.test(err.message),
    );

    const badAnn: any = validBase();
    badAnn.walkthrough[0].hunks[0].annotations = [
      { startLine: 2, endLine: 2, kind: 'bogus', body: 'Hello.' },
    ];
    assert.throws(
      () => validateWalkthroughPayload(badAnn, ['a.ts']),
      (err) => err instanceof ValidationError && /invalid kind/.test(err.message),
    );
  });

  it('accepts payloads accounting for all files across walkthrough and mechanical', () => {
    const payload = validBase();
    payload.mechanical.push({ file: 'b.ts', summary: 'Re-export.' });

    assert.doesNotThrow(() =>
      validateWalkthroughPayload(payload, ['a.ts', 'b.ts']),
    );
  });
});

describe('WalkthroughHighlight', () => {
  const { WalkthroughHighlight } = loadBrowserScript('assets/highlight.js');

  it('detects languages from file extensions and special filenames', () => {
    assert.equal(WalkthroughHighlight.detectLanguage('src/app.ts'), 'js');
    assert.equal(WalkthroughHighlight.detectLanguage('nvim/init.lua'), 'lua');
    assert.equal(WalkthroughHighlight.detectLanguage('Makefile'), 'shell');
    assert.equal(WalkthroughHighlight.detectLanguage('README.md'), 'markdown');
    assert.equal(WalkthroughHighlight.detectLanguage('notes.txt'), 'plain');
  });

  it('highlights TypeScript tokens and escapes raw HTML safely', () => {
    const html = WalkthroughHighlight.highlightLine(
      'export const tag = "<script>"; // note',
      'js',
    );
    assert.match(html, /<span class="tok-keyword">export<\/span>/);
    assert.match(html, /<span class="tok-string">&quot;&lt;script&gt;&quot;<\/span>/);
    assert.match(html, /<span class="tok-comment">\/\/ note<\/span>/);
    assert.doesNotMatch(html, /<script>/);
  });

  it('handles /*/ block comment openers without prematurely closing', () => {
    const state = { inBlockComment: false };
    WalkthroughHighlight.highlightLine('/*/', 'js', state);
    assert.equal(state.inBlockComment, true);
    const next = WalkthroughHighlight.highlightLine('still comment */ const x = 1;', 'js', state);
    assert.equal(state.inBlockComment, false);
    assert.match(next, /<span class="tok-comment">still comment \*\/<\/span>/);
    assert.match(next, /<span class="tok-keyword">const<\/span>/);
  });

  it('tracks multi-line comments independently across del and add diff streams', () => {
    const rendered = WalkthroughHighlight.highlightDiffLines('a.ts', [
      { type: 'del', oldLine: 1, newLine: null, text: '/* old comment' },
      { type: 'add', oldLine: null, newLine: 1, text: 'const fresh = 1;' },
      { type: 'del', oldLine: 2, newLine: null, text: 'still old */' },
    ]);
    assert.match(rendered[0], /tok-comment/);
    assert.match(rendered[1], /<span class="tok-keyword">const<\/span>/);
    assert.match(rendered[2], /tok-comment/);
  });
});

describe('WalkthroughViewerUtils', () => {
  const { WalkthroughViewerUtils } = loadBrowserScript('assets/viewer.js');

  it('generates stable line keys across additions, context, and deletions', () => {
    assert.equal(
      WalkthroughViewerUtils.lineKey({ type: 'add', oldLine: null, newLine: 42 }),
      'n:42',
    );
    assert.equal(
      WalkthroughViewerUtils.lineKey({ type: 'del', oldLine: 7, newLine: null }),
      'd:7',
    );
    assert.equal(
      WalkthroughViewerUtils.lineKey({ type: 'gap', oldLine: null, newLine: null }),
      null,
    );
  });

  it('uses a longer backtick fence when quoted diff lines contain triple backticks', () => {
    const md = WalkthroughViewerUtils.formatCommentsMarkdown(
      { repoName: 'dotfiles', branch: 'feat', baseRef: 'master' },
      [
        {
          file: 'SKILL.md',
          lineRef: 'L10-L12',
          chapterTitle: 'Docs',
          quote: 'L10 + ```json\nL11 + {"ok": true}\nL12 + ```',
          text: 'Tighten schema example.',
        },
      ],
    );
    assert.match(md, /````\nL10 \+ ```json/);
    assert.match(md, /L12 \+ ```\n````/);
  });

  it('preserves gap rows in pairSplitLines', () => {
    const pairs = WalkthroughViewerUtils.pairSplitLines([
      { type: 'del', oldLine: 1, newLine: null, text: 'a' },
      { type: 'add', oldLine: null, newLine: 1, text: 'b' },
      { type: 'gap', oldLine: null, newLine: null, text: '@@ -20,2 +20,2 @@' },
      { type: 'context', oldLine: 20, newLine: 20, text: 'c' },
    ]);
    assert.equal(pairs.length, 3);
    assert.equal(pairs[0].left.line.text, 'a');
    assert.equal(pairs[0].right.line.text, 'b');
    assert.equal(pairs[1].gap.line.text, '@@ -20,2 +20,2 @@');
    assert.equal(pairs[2].left.line.text, 'c');
  });
});

describe('walkthrough CLI end-to-end', () => {
  it('inspects tracked + untracked changes and builds a self-contained HTML file', (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walkthrough-test-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const repoDir = path.join(tmpRoot, 'repo');
    fs.mkdirSync(repoDir);
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' });

    git(['init', '-b', 'main']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'user.email', 'test@example.com']);
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'const x = 1;\nconst y = 2;\n');
    git(['add', 'app.js']);
    git(['commit', '-m', 'Initial']);

    git(['checkout', '-b', 'feat-demo']);
    fs.writeFileSync(
      path.join(repoDir, 'app.js'),
      'const x = 1;\nconst y = 42;\nconst tag = "</script>";\n',
    );
    fs.writeFileSync(path.join(repoDir, 'extra.js'), 'export const ok = true;\n');

    const inspectOut = JSON.parse(
      execFileSync('node', [SCRIPT_PATH, '--inspect', '--repo', repoDir], {
        encoding: 'utf8',
      }),
    );
    assert.equal(inspectOut.branch, 'feat-demo');
    assert.equal(inspectOut.baseRef, 'main');
    assert.deepEqual(inspectOut.modifiedFiles.sort(), ['app.js', 'extra.js']);
    assert.ok(fs.existsSync(inspectOut.diffPath));
    t.after(() => fs.rmSync(inspectOut.diffPath, { force: true }));

    const inputPath = path.join(tmpRoot, 'input.json');
    const htmlPath = path.join(tmpRoot, 'out.html');
    fs.writeFileSync(
      inputPath,
      JSON.stringify({
        overview: 'Updates y and adds extra helper.',
        boundaryChanges: ['Exports ok from extra.js.'],
        walkthrough: [
          {
            id: 'chapter-1',
            title: 'Update app value',
            summary: 'Sets y to 42.',
            hunks: [
              {
                id: 'hunk-1',
                file: 'app.js',
                startLine: 2,
                endLine: 3,
                whyItMatters: 'Uses updated constant.',
              },
            ],
          },
        ],
        mechanical: [{ file: 'extra.js', summary: 'New helper module.' }],
      }),
    );

    const buildOut = JSON.parse(
      execFileSync(
        'node',
        [
          SCRIPT_PATH,
          '--build',
          '--repo',
          repoDir,
          '--input',
          inputPath,
          '--out',
          htmlPath,
        ],
        { encoding: 'utf8' },
      ),
    );
    assert.equal(buildOut.htmlPath, htmlPath);
    assert.equal(buildOut.filesCount, 2);
    assert.equal(buildOut.chaptersCount, 1);

    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.match(html, /<!DOCTYPE html>/);
    assert.match(html, /Copy comments for AI/);
    assert.match(html, /WalkthroughHighlight/);
    assert.match(html, /id="toast-root"/);
    assert.doesNotMatch(html, /toggle-chapter/);
    // Embedded script JSON must escape </script> so it cannot break the script tag.
    assert.doesNotMatch(html, /const tag = "<\/script>"/);
    assert.match(html, /\\u003c\/script\\u003e/);
  });

  it('inserts gap rows when a chapter hunk spans multiple disjoint git hunks', () => {
    const diff = [
      'diff --git a/multi.ts b/multi.ts',
      '--- a/multi.ts',
      '+++ b/multi.ts',
      '@@ -1,2 +1,2 @@',
      '-const a = 1;',
      '+const a = 2;',
      ' const b = 3;',
      '@@ -40,2 +40,2 @@',
      '-const z = 1;',
      '+const z = 2;',
      ' export { a, z };',
    ].join('\n');

    const html = renderWalkthroughHtml({
      diffBundle: {
        repoDir: '/tmp/repo',
        branch: 'feat',
        baseRef: 'main',
        diffHash: 'abc123',
        parsedDiffByFile: parseUnifiedDiff(diff),
        stats: { filesCount: 1, additions: 2, deletions: 2 },
      },
      payload: {
        overview: 'Spans two hunks.',
        walkthrough: [
          {
            id: 'c1',
            title: 'Update both ends',
            hunks: [
              {
                id: 'h1',
                file: 'multi.ts',
                startLine: 1,
                endLine: 41,
                whyItMatters: 'Linked change.',
              },
            ],
          },
        ],
      },
    });
    const match = html.match(
      /<script type="application\/json" id="walkthrough-data">([\s\S]*?)<\/script>/,
    );
    assert.ok(match);
    const data = JSON.parse(match[1]);
    const types = data.chapters[0].hunks[0].lines.map((l: any) => l.type);
    assert.ok(types.includes('gap'));
  });

  it('escapes HTML special characters in the document title', () => {
    const html = renderWalkthroughHtml({
      diffBundle: {
        repoDir: '/tmp/repo',
        branch: '<script>',
        baseRef: 'main',
        diffHash: 'abc123',
        parsedDiffByFile: new Map(),
        stats: { filesCount: 0, additions: 0, deletions: 0 },
      },
      payload: {
        overview: 'Summary.',
        walkthrough: [
          {
            id: 'c1',
            title: 'Ch 1',
            hunks: [
              {
                id: 'h1',
                file: 'a.ts',
                startLine: 1,
                endLine: 1,
                whyItMatters: 'Why.',
              },
            ],
          },
        ],
      },
    });
    assert.match(html, /<title>Walkthrough · repo \(&lt;script&gt;\)<\/title>/);
  });
});
