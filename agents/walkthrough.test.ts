import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  parseUnifiedDiff,
  sliceDiffLinesToRange,
} from './skills/walkthrough/scripts/diff.mjs';
import {
  renderWalkthroughHtml,
  validateWalkthroughPayload,
  ValidationError,
} from './skills/walkthrough/scripts/walkthrough.mjs';

const SCRIPT_PATH = path.join(
  import.meta.dirname,
  'skills',
  'walkthrough',
  'scripts',
  'walkthrough.mjs',
);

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

  it('treats (1, 1) as an unsliced whole-hunk sentinel', () => {
    const lines = [
      { type: 'del', oldLine: 1, newLine: null, text: 'gone' },
      { type: 'del', oldLine: 2, newLine: null, text: 'gone2' },
    ];
    const sliced = sliceDiffLinesToRange(lines, { startLine: 1, endLine: 1 });
    assert.equal(sliced.lines.length, 2);
  });
});

describe('validateWalkthroughPayload', () => {
  it('rejects payloads that omit modified files', () => {
    const payload = {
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
      mechanical: [],
    };

    assert.throws(
      () => validateWalkthroughPayload(payload, ['a.ts', 'b.ts']),
      (err) => err instanceof ValidationError && /b\.ts/.test(err.message),
    );
  });

  it('accepts payloads accounting for all files across walkthrough and mechanical', () => {
    const payload = {
      overview: 'Updates parser.',
      walkthrough: [
        {
          id: 'c1',
          title: 'Update parser',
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
      mechanical: [{ file: 'b.ts', summary: 'Re-export.' }],
    };

    assert.doesNotThrow(() =>
      validateWalkthroughPayload(payload, ['a.ts', 'b.ts']),
    );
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
    // Embedded script JSON must escape </script> so it cannot break the script tag.
    assert.doesNotMatch(html, /const tag = "<\/script>"/);
    assert.match(html, /\\u003c\/script\\u003e/);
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
