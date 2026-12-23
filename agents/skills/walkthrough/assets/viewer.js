(function (global) {
  'use strict';

  const CONTEXT_STEP = 15;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Produces a stable identity key for a diff line so comments and selections
   * stay anchored across top-context expansion and page reloads.
   */
  function lineKey(line) {
    if (!line || line.type === 'gap') return null;
    if (line.newLine != null) return `n:${line.newLine}`;
    if (line.oldLine != null) return `d:${line.oldLine}`;
    return null;
  }

  function parseNewLineFromKey(key) {
    if (typeof key !== 'string' || !key.startsWith('n:')) return null;
    const n = Number(key.slice(2));
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }

  function pairSplitLines(lines) {
    const pairs = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.type === 'gap') {
        pairs.push({ gap: { line, idx: i } });
        i++;
        continue;
      }
      if (line.type !== 'del' && line.type !== 'add') {
        pairs.push({ left: { line, idx: i }, right: { line, idx: i } });
        i++;
        continue;
      }
      const dels = [];
      const adds = [];
      while (i < lines.length && lines[i].type === 'del') {
        dels.push({ line: lines[i], idx: i });
        i++;
      }
      while (i < lines.length && lines[i].type === 'add') {
        adds.push({ line: lines[i], idx: i });
        i++;
      }
      const maxLen = Math.max(dels.length, adds.length);
      for (let k = 0; k < maxLen; k++) {
        pairs.push({ left: dels[k] || null, right: adds[k] || null });
      }
    }
    return pairs;
  }

  function formatLineRef(lines) {
    const newNums = lines.map((l) => l.newLine).filter((n) => n != null);
    if (newNums.length > 0) {
      const min = Math.min(...newNums);
      const max = Math.max(...newNums);
      return min === max ? `L${min}` : `L${min}-L${max}`;
    }
    const oldNums = lines.map((l) => l.oldLine).filter((n) => n != null);
    if (oldNums.length > 0) {
      const min = Math.min(...oldNums);
      const max = Math.max(...oldNums);
      return min === max ? `deleted L${min}` : `deleted L${min}-L${max}`;
    }
    return 'diff';
  }

  function formatLineCode(line) {
    const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
    const num =
      line.type === 'del'
        ? line.oldLine != null
          ? `old:${line.oldLine}`
          : 'old'
        : line.newLine != null
          ? `L${line.newLine}`
          : '';
    return `${num} ${sign} ${line.text}`;
  }

  function markdownFence(content) {
    let maxTicks = 0;
    const matches = String(content ?? '').match(/`+/g);
    if (matches) {
      for (const m of matches) {
        if (m.length > maxTicks) maxTicks = m.length;
      }
    }
    return '`'.repeat(Math.max(3, maxTicks + 1));
  }

  function formatCommentsMarkdown(data, comments) {
    if (!Array.isArray(comments) || comments.length === 0) return '';
    const header = `## Walkthrough Feedback (${data.repoName} · ${data.branch} vs ${data.baseRef})\n`;
    const items = comments.map((c, idx) => {
      const chapterNote = c.chapterTitle ? ` (${c.chapterTitle})` : '';
      let quote = '\n';
      if (c.quote) {
        const fence = markdownFence(c.quote);
        quote = `\n${fence}\n${c.quote}\n${fence}\n`;
      }
      return `${idx + 1}. **\`${c.file}:${c.lineRef}\`**${chapterNote}${quote}${c.text}\n`;
    });
    return `${header}\n${items.join('\n')}`;
  }

  global.WalkthroughViewerUtils = {
    lineKey,
    pairSplitLines,
    formatLineRef,
    formatLineCode,
    markdownFence,
    formatCommentsMarkdown,
  };

  if (typeof document === 'undefined') return;
  const dataEl = document.getElementById('walkthrough-data');
  if (!dataEl) return;

  const DATA = JSON.parse(dataEl.textContent);
  const STORAGE_KEY = `walkthrough:${DATA.diffHash}`;
  const highlightDiffLines =
    global.WalkthroughHighlight?.highlightDiffLines ||
    ((_file, lines) => lines.map((l) => esc(l.text)));

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { comments: [] };
      const parsed = JSON.parse(raw);
      return {
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
      };
    } catch {
      return { comments: [] };
    }
  }

  function savePersisted() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ comments: state.comments }),
      );
    } catch {
      // Ignore storage quota / private-mode failures.
    }
  }

  const persisted = loadPersisted();
  const state = {
    viewMode: 'walkthrough', // 'walkthrough' | 'allfiles'
    diffLayout: 'unified', // 'unified' | 'split'
    comments: persisted.comments,
    drawerOpen: false,
    highlighted: null, // { hunkKey, startLine, endLine, annotationId }
    expanded: {}, // { [hunkKey]: { top: number, bottom: number } }
    composer: null, // { hunkKey, file, chapterTitle, startKey, endKey, anchorKey, draft, editId }
  };

  let toastTimer = null;
  let shouldFocusComposer = false;

  function showToast(msg) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = `<div class="toast">${esc(msg)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      root.innerHTML = '';
    }, 2200);
  }

  function buildRenderedLines(hunkKey, file, baseLines) {
    const exp = state.expanded[hunkKey] || { top: 0, bottom: 0 };
    const allFileLines = DATA.fileLines[file];
    if (!Array.isArray(allFileLines) || baseLines.length === 0) {
      return { lines: baseLines, canExpandTop: false, canExpandBottom: false };
    }

    const firstNew = baseLines.find((l) => l.newLine != null)?.newLine ?? null;
    let lastNew = null;
    for (let i = baseLines.length - 1; i >= 0; i--) {
      if (baseLines[i].newLine != null) {
        lastNew = baseLines[i].newLine;
        break;
      }
    }

    const topLines = [];
    let canExpandTop = false;
    if (firstNew != null && firstNew > 1) {
      const startLine = Math.max(1, firstNew - exp.top);
      canExpandTop = startLine > 1;
      for (let ln = startLine; ln < firstNew; ln++) {
        topLines.push({
          type: 'context',
          oldLine: null,
          newLine: ln,
          text: allFileLines[ln - 1] ?? '',
        });
      }
    }

    const bottomLines = [];
    let canExpandBottom = false;
    if (lastNew != null && lastNew < allFileLines.length) {
      const endLine = Math.min(allFileLines.length, lastNew + exp.bottom);
      canExpandBottom = endLine < allFileLines.length;
      for (let ln = lastNew + 1; ln <= endLine; ln++) {
        bottomLines.push({
          type: 'context',
          oldLine: null,
          newLine: ln,
          text: allFileLines[ln - 1] ?? '',
        });
      }
    }

    return {
      lines: [...topLines, ...baseLines, ...bottomLines],
      canExpandTop,
      canExpandBottom,
    };
  }

  function ensureKeysVisible(hunkKey, file, baseLines, keys) {
    const allFileLines = DATA.fileLines[file];
    if (!Array.isArray(allFileLines) || baseLines.length === 0) return;
    const firstNew = baseLines.find((l) => l.newLine != null)?.newLine ?? null;
    let lastNew = null;
    for (let i = baseLines.length - 1; i >= 0; i--) {
      if (baseLines[i].newLine != null) {
        lastNew = baseLines[i].newLine;
        break;
      }
    }
    const cur = state.expanded[hunkKey] || { top: 0, bottom: 0 };
    let changed = false;
    for (const key of keys) {
      const ln = parseNewLineFromKey(key);
      if (ln == null) continue;
      if (firstNew != null && ln < firstNew) {
        const needed = firstNew - ln;
        if (needed > cur.top) {
          cur.top = needed;
          changed = true;
        }
      }
      if (lastNew != null && ln > lastNew) {
        const needed = ln - lastNew;
        if (needed > cur.bottom) {
          cur.bottom = needed;
          changed = true;
        }
      }
    }
    if (changed) state.expanded[hunkKey] = cur;
  }

  function resolveKeyRange(lines, startKey, endKey) {
    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const k = lineKey(lines[i]);
      if (k === startKey) startIdx = i;
      if (k === endKey) endIdx = i;
    }
    if (startIdx === -1 && endIdx === -1) return null;
    if (startIdx === -1) startIdx = endIdx;
    if (endIdx === -1) endIdx = startIdx;
    return {
      startIdx: Math.min(startIdx, endIdx),
      endIdx: Math.max(startIdx, endIdx),
    };
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback for file:// pages.
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } finally {
      document.body.removeChild(ta);
    }
    return ok;
  }

  async function copyAllComments() {
    const md = formatCommentsMarkdown(DATA, state.comments);
    if (!md) {
      showToast('No comments to copy.');
      return;
    }
    const ok = await copyText(md);
    showToast(
      ok
        ? `Copied ${state.comments.length} comment${state.comments.length === 1 ? '' : 's'} as Markdown`
        : 'Copy failed — select from drawer',
    );
  }

  function getNotesForHunk(hunk) {
    if (!Array.isArray(hunk.annotations) || hunk.annotations.length === 0) {
      return [];
    }
    return [...hunk.annotations]
      .sort((a, b) => (a.startLine || 0) - (b.startLine || 0))
      .map((ann, idx) => ({
        id: `${hunk.id}-ann-${idx}`,
        kind:
          ann.kind === 'guard' || ann.kind === 'contract' ? ann.kind : 'why',
        title: ann.title || '',
        body: ann.body || '',
        startLine: ann.startLine ?? null,
        endLine: ann.endLine ?? null,
      }));
  }

  function isLineHighlighted(hunkKey, line) {
    const h = state.highlighted;
    if (!h || h.hunkKey !== hunkKey || line.newLine == null) return false;
    return line.newLine >= h.startLine && line.newLine <= h.endLine;
  }

  function renderInlineComposer(colSpan, lines, range) {
    const c = state.composer;
    const selected = range
      ? lines.slice(range.startIdx, range.endIdx + 1).filter((l) => l.type !== 'gap')
      : [];
    const ref = formatLineRef(selected);
    return `<tr class="inline-box-row" id="active-composer-row"><td colspan="${colSpan}">
      <div class="composer-box">
        <div class="composer-meta">Comment on <strong>${esc(c.file)}:${esc(ref)}</strong> (Shift-click another line's + to extend range · Cmd/Ctrl+Enter to save)</div>
        <textarea id="composer-textarea" placeholder="Write your comment for the AI...">${esc(c.draft)}</textarea>
        <div class="composer-actions">
          <button type="button" class="btn btn-sm" data-action="cancel-composer">Cancel</button>
          <button type="button" class="btn btn-sm btn-primary" data-action="save-composer">${c.editId ? 'Update comment' : 'Add comment'}</button>
        </div>
      </div>
    </td></tr>`;
  }

  function renderStagedCommentsAt(hunkKey, key, colSpan) {
    if (!key) return '';
    const matching = state.comments.filter(
      (c) => c.hunkKey === hunkKey && c.endKey === key,
    );
    if (matching.length === 0) return '';
    const cards = matching
      .map(
        (c) => `<div class="staged-comment-card">
          <div class="staged-comment-header">
            <span class="staged-comment-loc">${esc(c.file)}:${esc(c.lineRef)}</span>
            <div>
              <button type="button" class="btn btn-sm" data-action="edit-comment" data-id="${esc(c.id)}">Edit</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="delete-comment" data-id="${esc(c.id)}">Delete</button>
            </div>
          </div>
          <div class="staged-comment-text">${esc(c.text)}</div>
        </div>`,
      )
      .join('');
    return `<tr class="inline-box-row"><td colspan="${colSpan}">${cards}</td></tr>`;
  }

  function renderDiffTable(hunkKey, file, chapterTitle, baseLines) {
    const { lines, canExpandTop, canExpandBottom } = buildRenderedLines(
      hunkKey,
      file,
      baseLines,
    );
    if (lines.length === 0) {
      return `<div class="empty-state" style="padding:12px 14px">No textual diff lines for this hunk.</div>`;
    }

    const highlightedHtml = highlightDiffLines(file, lines);
    const composerRange =
      state.composer && state.composer.hunkKey === hunkKey
        ? resolveKeyRange(lines, state.composer.startKey, state.composer.endKey)
        : null;
    const inComposer = (idx) =>
      composerRange != null &&
      idx >= composerRange.startIdx &&
      idx <= composerRange.endIdx;

    const colSpan = state.diffLayout === 'split' ? 8 : 5;
    const rows = [];

    if (canExpandTop) {
      rows.push(
        `<tr class="expand-row"><td colspan="${colSpan}"><button type="button" class="expand-btn" data-action="expand-top" data-hunk="${esc(hunkKey)}">↑ Show ${CONTEXT_STEP} lines above</button></td></tr>`,
      );
    }

    if (state.diffLayout === 'unified') {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.type === 'gap') {
          rows.push(
            `<tr class="gap-row"><td colspan="${colSpan}">${esc(l.text)}</td></tr>`,
          );
          continue;
        }
        const key = lineKey(l);
        const cls = [
          'diff-row',
          `type-${l.type}`,
          isLineHighlighted(hunkKey, l) ? 'highlighted' : '',
          inComposer(i) ? 'selected-comment' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        rows.push(`<tr class="${cls}">
          <td class="gutter-action"><button type="button" class="add-comment-btn" title="Add comment (Shift-click to select range)" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-key="${esc(key)}">+</button></td>
          <td class="gutter-num">${l.oldLine ?? ''}</td>
          <td class="gutter-num">${l.newLine ?? ''}</td>
          <td class="gutter-sign">${sign}</td>
          <td class="code-cell">${highlightedHtml[i]}</td>
        </tr>`);
        rows.push(renderStagedCommentsAt(hunkKey, key, colSpan));
        if (composerRange && composerRange.endIdx === i) {
          rows.push(renderInlineComposer(colSpan, lines, composerRange));
        }
      }
    } else {
      const pairs = pairSplitLines(lines);
      for (const pair of pairs) {
        if (pair.gap) {
          rows.push(
            `<tr class="gap-row"><td colspan="${colSpan}">${esc(pair.gap.line.text)}</td></tr>`,
          );
          continue;
        }
        const l = pair.left;
        const r = pair.right;
        const lKey = l ? lineKey(l.line) : null;
        const rKey = r ? lineKey(r.line) : null;
        const leftCls = l
          ? [
              `type-${l.line.type}`,
              isLineHighlighted(hunkKey, l.line) ? 'highlighted' : '',
              inComposer(l.idx) ? 'selected-comment' : '',
            ]
              .filter(Boolean)
              .join(' ')
          : 'split-empty';
        const rightCls = r
          ? [
              `type-${r.line.type}`,
              isLineHighlighted(hunkKey, r.line) ? 'highlighted' : '',
              inComposer(r.idx) ? 'selected-comment' : '',
            ]
              .filter(Boolean)
              .join(' ')
          : 'split-empty';
        const leftAction = l
          ? `<button type="button" class="add-comment-btn" title="Add comment (Shift-click to select range)" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-key="${esc(lKey)}">+</button>`
          : '';
        const rightAction = r
          ? `<button type="button" class="add-comment-btn" title="Add comment (Shift-click to select range)" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-key="${esc(rKey)}">+</button>`
          : '';
        rows.push(`<tr class="diff-row">
          <td class="gutter-action ${leftCls}">${leftAction}</td>
          <td class="gutter-num ${leftCls}">${l?.line.oldLine ?? ''}</td>
          <td class="gutter-sign ${leftCls}">${l?.line.type === 'del' ? '-' : ' '}</td>
          <td class="code-cell split-cell split-divider ${leftCls}">${l ? highlightedHtml[l.idx] : ''}</td>
          <td class="gutter-action ${rightCls}">${rightAction}</td>
          <td class="gutter-num ${rightCls}">${r?.line.newLine ?? ''}</td>
          <td class="gutter-sign ${rightCls}">${r?.line.type === 'add' ? '+' : ' '}</td>
          <td class="code-cell split-cell ${rightCls}">${r ? highlightedHtml[r.idx] : ''}</td>
        </tr>`);
        const endEntries = [];
        if (l) endEntries.push({ idx: l.idx, key: lKey });
        if (r && (!l || r.idx !== l.idx)) endEntries.push({ idx: r.idx, key: rKey });
        for (const entry of endEntries) {
          rows.push(renderStagedCommentsAt(hunkKey, entry.key, colSpan));
          if (composerRange && composerRange.endIdx === entry.idx) {
            rows.push(renderInlineComposer(colSpan, lines, composerRange));
          }
        }
      }
    }

    if (canExpandBottom) {
      rows.push(
        `<tr class="expand-row"><td colspan="${colSpan}"><button type="button" class="expand-btn" data-action="expand-bottom" data-hunk="${esc(hunkKey)}">↓ Show ${CONTEXT_STEP} lines below</button></td></tr>`,
      );
    }

    return `<div class="diff-wrap" data-hunk-wrap="${esc(hunkKey)}"><table class="diff-table"><tbody>${rows.join('')}</tbody></table></div>`;
  }

  function renderWalkthroughView() {
    return DATA.chapters
      .map((ch, idx) => {
        const hunksHtml = ch.hunks
          .map((hunk) => {
            const hunkKey = `wt:${ch.id}:${hunk.id}`;
            const notes = getNotesForHunk(hunk);
            const notesHtml = notes.length
              ? `<div class="annotations-bar">${notes
                  .map((n) => {
                    const active =
                      state.highlighted?.annotationId === n.id ? ' active' : '';
                    const lineLabel =
                      n.startLine != null
                        ? n.endLine != null && n.endLine !== n.startLine
                          ? `L${n.startLine}–${n.endLine}`
                          : `L${n.startLine}`
                        : '';
                    return `<button type="button" class="annotation-item${active}" data-action="highlight-note" data-hunk="${esc(hunkKey)}" data-note="${esc(n.id)}" data-start="${n.startLine ?? ''}" data-end="${n.endLine ?? n.startLine ?? ''}">
                      <span class="badge badge-${esc(n.kind)}">${esc(n.kind)}</span>
                      <div class="annotation-body"><span class="annotation-title">${esc(n.title)}</span>${esc(n.body)}</div>
                      ${lineLabel ? `<span class="annotation-lines">${esc(lineLabel)}</span>` : ''}
                    </button>`;
                  })
                  .join('')}</div>`
              : '';
            const rationaleHtml = hunk.whyItMatters
              ? `<p class="hunk-rationale">${esc(hunk.whyItMatters)}</p>`
              : '';
            const rangeLabel =
              hunk.status === 'deleted' || hunk.isBinary || hunk.lines.length === 0
                ? hunk.status || 'file'
                : hunk.startLine === hunk.endLine
                  ? `L${hunk.startLine}`
                  : `L${hunk.startLine}–L${hunk.endLine}`;
            return `<article class="hunk-card">
              <div class="hunk-header">
                <span class="hunk-file">${esc(hunk.file)}</span>
                <span class="hunk-meta"><span>${esc(rangeLabel)}</span></span>
              </div>
              ${rationaleHtml}
              ${notesHtml}
              ${
                hunk.isBinary
                  ? `<div class="empty-state" style="padding:12px 14px">Binary file changed.</div>`
                  : renderDiffTable(hunkKey, hunk.file, ch.title, hunk.lines)
              }
            </article>`;
          })
          .join('');
        return `<section class="chapter-section" id="${esc(ch.id)}">
          <div class="chapter-header">
            <h2 class="chapter-title">${idx + 1}. ${esc(ch.title)}</h2>
          </div>
          ${ch.summary ? `<p class="chapter-summary">${esc(ch.summary)}</p>` : ''}
          ${hunksHtml}
        </section>`;
      })
      .join('');
  }

  function renderAllFilesView() {
    return DATA.allFiles
      .map((fileDiff) => {
        const hunksHtml = fileDiff.isBinary
          ? `<div class="empty-state" style="padding:12px 14px">Binary file changed.</div>`
          : fileDiff.hunks.length === 0
            ? `<div class="empty-state" style="padding:12px 14px">Empty file (${esc(fileDiff.status)}).</div>`
            : fileDiff.hunks
                .map((gh, gIdx) => {
                  const hunkKey = `all:${fileDiff.file}:${gIdx}`;
                  return renderDiffTable(hunkKey, fileDiff.file, '', gh.lines);
                })
                .join('');
        return `<article class="hunk-card" id="file-${esc(fileDiff.file)}">
          <div class="hunk-header">
            <span class="hunk-file">${esc(fileDiff.file)}</span>
            <span class="hunk-meta">
              <span class="stats-add">+${fileDiff.additions}</span>
              <span class="stats-del">-${fileDiff.deletions}</span>
              <span>${esc(fileDiff.status)}</span>
            </span>
          </div>
          ${hunksHtml}
        </article>`;
      })
      .join('');
  }

  function renderDrawer() {
    if (!state.drawerOpen) return '';
    const listHtml =
      state.comments.length === 0
        ? `<div class="empty-state">No comments yet. Hover any diff line and click <strong>+</strong> to add one.</div>`
        : state.comments
            .map(
              (c, idx) => `<div class="staged-comment-card">
                <div class="staged-comment-header">
                  <span class="staged-comment-loc">${idx + 1}. ${esc(c.file)}:${esc(c.lineRef)}</span>
                  <div>
                    <button type="button" class="btn btn-sm" data-action="edit-comment" data-id="${esc(c.id)}">Edit</button>
                    <button type="button" class="btn btn-sm btn-danger" data-action="delete-comment" data-id="${esc(c.id)}">Delete</button>
                  </div>
                </div>
                ${c.quote ? `<pre class="drawer-quote">${esc(c.quote)}</pre>` : ''}
                <div class="staged-comment-text">${esc(c.text)}</div>
              </div>`,
            )
            .join('');

    return `<div class="drawer-backdrop" data-action="close-drawer"></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="Review Comments">
        <div class="drawer-header">
          <h3 class="drawer-title">Review Comments (${state.comments.length})</h3>
          <button type="button" class="btn btn-sm" data-action="close-drawer">Close</button>
        </div>
        <div class="drawer-body">${listHtml}</div>
        <div class="drawer-footer">
          <button type="button" class="btn btn-sm btn-danger" data-action="clear-comments" ${state.comments.length === 0 ? 'disabled' : ''}>Clear all</button>
          <button type="button" class="btn btn-primary" data-action="copy-comments" ${state.comments.length === 0 ? 'disabled' : ''}>Copy comments for AI</button>
        </div>
      </aside>`;
  }

  function captureScrollState() {
    const sidebar = document.querySelector('.sidebar');
    const drawerBody = document.querySelector('.drawer-body');
    const diffWraps = new Map();
    for (const el of document.querySelectorAll('[data-hunk-wrap]')) {
      if (el.scrollLeft > 0) diffWraps.set(el.dataset.hunkWrap, el.scrollLeft);
    }
    return {
      windowY: window.scrollY,
      sidebarTop: sidebar ? sidebar.scrollTop : 0,
      drawerTop: drawerBody ? drawerBody.scrollTop : 0,
      diffWraps,
    };
  }

  function restoreScrollState(saved) {
    window.scrollTo(0, saved.windowY);
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) sidebar.scrollTop = saved.sidebarTop;
    const drawerBody = document.querySelector('.drawer-body');
    if (drawerBody) drawerBody.scrollTop = saved.drawerTop;
    for (const [key, left] of saved.diffWraps.entries()) {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(key)
          : key.replace(/"/g, '\\"');
      const el = document.querySelector(`[data-hunk-wrap="${escaped}"]`);
      if (el) el.scrollLeft = left;
    }
  }

  function render() {
    const savedScroll = captureScrollState();
    const count = state.comments.length;

    const sidebarChapters = DATA.chapters
      .map(
        (ch, idx) =>
          `<li><a class="chapter-nav-link" href="#${esc(ch.id)}" data-action="jump-chapter" data-chapter="${esc(ch.id)}">${idx + 1}. ${esc(ch.title)}</a></li>`,
      )
      .join('');

    const boundaryHtml =
      DATA.boundaryChanges.length > 0
        ? `<div class="sidebar-section">
            <h3 class="sidebar-heading">Boundary Changes</h3>
            <ul class="boundary-list">${DATA.boundaryChanges.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
          </div>`
        : '';

    const mechanicalHtml =
      DATA.mechanical.length > 0
        ? `<div class="sidebar-section">
            <h3 class="sidebar-heading">Mechanical (${DATA.mechanical.length})</h3>
            <ul class="mechanical-list">${DATA.mechanical
              .map(
                (m) => `<li>
                  <a class="mechanical-link" href="#file-${esc(m.file)}" data-action="jump-file" data-file="${esc(m.file)}">
                    <div class="mechanical-file">${esc(m.file)}</div>
                    ${m.summary ? `<div class="mechanical-summary">${esc(m.summary)}</div>` : ''}
                  </a>
                </li>`,
              )
              .join('')}</ul>
          </div>`
        : '';

    document.getElementById('app').innerHTML = `
      <header class="topbar">
        <div class="topbar-left">
          <span class="repo-title">${esc(DATA.repoName)}</span>
          <span class="ref-pill">${esc(DATA.branch)} ← ${esc(DATA.baseRef)}</span>
          <span class="stats-pill">
            <span class="stats-add">+${DATA.stats.additions}</span>
            <span class="stats-del">-${DATA.stats.deletions}</span>
            · ${DATA.stats.filesCount} file${DATA.stats.filesCount === 1 ? '' : 's'}
          </span>
        </div>
        <div class="topbar-controls">
          <div class="segmented">
            <button type="button" class="${state.viewMode === 'walkthrough' ? 'active' : ''}" data-action="set-view" data-value="walkthrough">Walkthrough</button>
            <button type="button" class="${state.viewMode === 'allfiles' ? 'active' : ''}" data-action="set-view" data-value="allfiles">All Files</button>
          </div>
          <div class="segmented">
            <button type="button" class="${state.diffLayout === 'unified' ? 'active' : ''}" data-action="set-layout" data-value="unified">Unified</button>
            <button type="button" class="${state.diffLayout === 'split' ? 'active' : ''}" data-action="set-layout" data-value="split">Split</button>
          </div>
          <button type="button" class="btn" data-action="toggle-drawer">Comments (${count})</button>
          ${count > 0 ? `<button type="button" class="btn btn-primary" data-action="copy-comments">Copy for AI</button>` : ''}
        </div>
      </header>
      <div class="layout">
        <aside class="sidebar">
          <div class="sidebar-section">
            <h3 class="sidebar-heading">Overview</h3>
            <p class="overview-text">${esc(DATA.overview)}</p>
          </div>
          ${boundaryHtml}
          <div class="sidebar-section">
            <h3 class="sidebar-heading">Chapters (${DATA.chapters.length})</h3>
            <ul class="chapter-nav">${sidebarChapters}</ul>
          </div>
          ${mechanicalHtml}
        </aside>
        <main class="main">
          ${state.viewMode === 'walkthrough' ? renderWalkthroughView() : renderAllFilesView()}
        </main>
      </div>
      ${renderDrawer()}
    `;

    restoreScrollState(savedScroll);
    if (shouldFocusComposer) {
      shouldFocusComposer = false;
      const ta = document.getElementById('composer-textarea');
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    }
  }

  function findBaseLinesForHunk(hunkKey) {
    if (hunkKey.startsWith('wt:')) {
      for (const ch of DATA.chapters) {
        for (const h of ch.hunks) {
          if (`wt:${ch.id}:${h.id}` === hunkKey) return h.lines;
        }
      }
    } else if (hunkKey.startsWith('all:')) {
      for (const f of DATA.allFiles) {
        for (let i = 0; i < f.hunks.length; i++) {
          if (`all:${f.file}:${i}` === hunkKey) return f.hunks[i].lines;
        }
      }
    }
    return [];
  }

  function saveComposer() {
    const c = state.composer;
    if (!c) return;
    const ta = document.getElementById('composer-textarea');
    const text = (ta ? ta.value : c.draft).trim();
    if (!text) return;

    const baseLines = findBaseLinesForHunk(c.hunkKey);
    const { lines } = buildRenderedLines(c.hunkKey, c.file, baseLines);
    const range = resolveKeyRange(lines, c.startKey, c.endKey);
    const selected = range
      ? lines.slice(range.startIdx, range.endIdx + 1).filter((l) => l.type !== 'gap')
      : [];
    const lineRef = formatLineRef(selected);
    const quote = selected.map(formatLineCode).join('\n');

    if (c.editId) {
      const existing = state.comments.find((item) => item.id === c.editId);
      if (existing) {
        existing.text = text;
        existing.lineRef = lineRef;
        existing.quote = quote;
        existing.startKey = c.startKey;
        existing.endKey = c.endKey;
      }
    } else {
      state.comments.push({
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        hunkKey: c.hunkKey,
        file: c.file,
        chapterTitle: c.chapterTitle,
        startKey: c.startKey,
        endKey: c.endKey,
        lineRef,
        quote,
        text,
      });
    }

    state.composer = null;
    savePersisted();
    render();
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'set-view') {
      state.viewMode = target.dataset.value;
      render();
    } else if (action === 'set-layout') {
      state.diffLayout = target.dataset.value;
      render();
    } else if (action === 'toggle-drawer') {
      state.drawerOpen = !state.drawerOpen;
      render();
    } else if (action === 'close-drawer') {
      state.drawerOpen = false;
      render();
    } else if (action === 'copy-comments') {
      copyAllComments();
    } else if (action === 'clear-comments') {
      state.comments = [];
      savePersisted();
      render();
    } else if (action === 'jump-chapter') {
      event.preventDefault();
      const chapterId = target.dataset.chapter;
      if (state.viewMode !== 'walkthrough') {
        state.viewMode = 'walkthrough';
        render();
      }
      document
        .getElementById(chapterId)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (action === 'jump-file') {
      event.preventDefault();
      const file = target.dataset.file;
      if (state.viewMode !== 'allfiles') {
        state.viewMode = 'allfiles';
        render();
      }
      document
        .getElementById(`file-${file}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (action === 'highlight-note') {
      const noteId = target.dataset.note;
      const startLine = Number(target.dataset.start);
      const endLine = Number(target.dataset.end);
      if (state.highlighted?.annotationId === noteId) {
        state.highlighted = null;
      } else if (Number.isFinite(startLine) && startLine > 0) {
        state.highlighted = {
          hunkKey: target.dataset.hunk,
          annotationId: noteId,
          startLine,
          endLine:
            Number.isFinite(endLine) && endLine >= startLine
              ? endLine
              : startLine,
        };
      }
      render();
    } else if (action === 'expand-top' || action === 'expand-bottom') {
      const hunkKey = target.dataset.hunk;
      const cur = state.expanded[hunkKey] || { top: 0, bottom: 0 };
      if (action === 'expand-top') cur.top += CONTEXT_STEP;
      else cur.bottom += CONTEXT_STEP;
      state.expanded[hunkKey] = cur;
      render();
    } else if (action === 'open-composer') {
      const hunkKey = target.dataset.hunk;
      const file = target.dataset.file;
      const chapterTitle = target.dataset.chapter || '';
      const key = target.dataset.key;
      const baseLines = findBaseLinesForHunk(hunkKey);
      const { lines } = buildRenderedLines(hunkKey, file, baseLines);
      if (event.shiftKey && state.composer && state.composer.hunkKey === hunkKey) {
        const range = resolveKeyRange(lines, state.composer.anchorKey, key);
        if (range) {
          state.composer.startKey = lineKey(lines[range.startIdx]);
          state.composer.endKey = lineKey(lines[range.endIdx]);
        }
      } else {
        state.composer = {
          hunkKey,
          file,
          chapterTitle,
          startKey: key,
          endKey: key,
          anchorKey: key,
          draft: '',
          editId: null,
        };
      }
      shouldFocusComposer = true;
      render();
    } else if (action === 'cancel-composer') {
      state.composer = null;
      render();
    } else if (action === 'save-composer') {
      saveComposer();
    } else if (action === 'edit-comment') {
      const existing = state.comments.find((c) => c.id === target.dataset.id);
      if (!existing) return;
      const targetView = existing.hunkKey.startsWith('all:')
        ? 'allfiles'
        : 'walkthrough';
      state.viewMode = targetView;
      state.drawerOpen = false;
      const baseLines = findBaseLinesForHunk(existing.hunkKey);
      ensureKeysVisible(existing.hunkKey, existing.file, baseLines, [
        existing.startKey,
        existing.endKey,
      ]);
      state.composer = {
        hunkKey: existing.hunkKey,
        file: existing.file,
        chapterTitle: existing.chapterTitle,
        startKey: existing.startKey,
        endKey: existing.endKey,
        anchorKey: existing.startKey,
        draft: existing.text,
        editId: existing.id,
      };
      shouldFocusComposer = true;
      render();
      document
        .getElementById('active-composer-row')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (action === 'delete-comment') {
      state.comments = state.comments.filter((c) => c.id !== target.dataset.id);
      savePersisted();
      render();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'composer-textarea' && state.composer) {
      state.composer.draft = event.target.value;
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.id === 'composer-textarea') {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        saveComposer();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        state.composer = null;
        render();
      }
    } else if (event.key === 'Escape' && state.drawerOpen) {
      state.drawerOpen = false;
      render();
    }
  });

  render();
})(typeof globalThis !== 'undefined' ? globalThis : window);
