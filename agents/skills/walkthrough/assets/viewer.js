(function () {
  'use strict';

  const DATA = JSON.parse(
    document.getElementById('walkthrough-data').textContent,
  );
  const STORAGE_KEY = `walkthrough:${DATA.diffHash}`;
  const CONTEXT_STEP = 15;

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { checked: {}, comments: [] };
      const parsed = JSON.parse(raw);
      return {
        checked: parsed.checked && typeof parsed.checked === 'object' ? parsed.checked : {},
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
      };
    } catch {
      return { checked: {}, comments: [] };
    }
  }

  function savePersisted() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          checked: state.checked,
          comments: state.comments,
        }),
      );
    } catch {
      // Ignore storage quota / private-mode failures.
    }
  }

  const persisted = loadPersisted();
  const state = {
    viewMode: 'walkthrough', // 'walkthrough' | 'allfiles'
    diffLayout: 'unified', // 'unified' | 'split'
    checked: persisted.checked,
    comments: persisted.comments,
    drawerOpen: false,
    highlighted: null, // { hunkKey, startLine, endLine, annotationId }
    expanded: {}, // { [hunkKey]: { top: number, bottom: number } }
    composer: null, // { hunkKey, file, chapterTitle, startIdx, endIdx, anchorIdx, lines, draft, editId }
    toast: null,
  };

  let toastTimer = null;

  function showToast(msg) {
    state.toast = msg;
    render();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      render();
    }, 2200);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

  function pairSplitLines(lines) {
    const pairs = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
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

  function formatCommentsMarkdown() {
    if (state.comments.length === 0) return '';
    const header = `## Walkthrough Feedback (${DATA.repoName} · ${DATA.branch} vs ${DATA.baseRef})\n`;
    const items = state.comments.map((c, idx) => {
      const chapterNote = c.chapterTitle ? ` (${c.chapterTitle})` : '';
      const quote = c.quote ? `\n\`\`\`\n${c.quote}\n\`\`\`\n` : '\n';
      return `${idx + 1}. **\`${c.file}:${c.lineRef}\`**${chapterNote}${quote}${c.text}\n`;
    });
    return `${header}\n${items.join('\n')}`;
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
    const md = formatCommentsMarkdown();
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
    if (Array.isArray(hunk.annotations) && hunk.annotations.length > 0) {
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
    if (hunk.whyItMatters) {
      return [
        {
          id: `${hunk.id}-why`,
          kind: 'why',
          title: 'Why this matters',
          body: hunk.whyItMatters,
          startLine: hunk.startLine ?? null,
          endLine: hunk.endLine ?? null,
        },
      ];
    }
    return [];
  }

  function isLineHighlighted(hunkKey, line) {
    const h = state.highlighted;
    if (!h || h.hunkKey !== hunkKey || line.newLine == null) return false;
    return line.newLine >= h.startLine && line.newLine <= h.endLine;
  }

  function isLineInComposer(hunkKey, idx) {
    const c = state.composer;
    if (!c || c.hunkKey !== hunkKey) return false;
    return idx >= c.startIdx && idx <= c.endIdx;
  }

  function renderInlineComposer(colSpan) {
    const c = state.composer;
    const selected = c.lines.slice(c.startIdx, c.endIdx + 1);
    const ref = formatLineRef(selected);
    return `<tr class="inline-box-row"><td colspan="${colSpan}">
      <div class="composer-box">
        <div class="composer-meta">Comment on <strong>${esc(c.file)}:${esc(ref)}</strong> (Shift-click another line's + to extend range · Cmd/Ctrl+Enter to save)</div>
        <textarea id="composer-textarea" placeholder="Write your comment for the AI...">${esc(c.draft)}</textarea>
        <div class="composer-actions">
          <button class="btn btn-sm" data-action="cancel-composer">Cancel</button>
          <button class="btn btn-sm btn-primary" data-action="save-composer">${c.editId ? 'Update comment' : 'Add comment'}</button>
        </div>
      </div>
    </td></tr>`;
  }

  function renderStagedCommentsAt(hunkKey, lineIdx, colSpan) {
    const matching = state.comments.filter(
      (c) => c.hunkKey === hunkKey && c.endIdx === lineIdx,
    );
    if (matching.length === 0) return '';
    const cards = matching
      .map(
        (c) => `<div class="staged-comment-card">
          <div class="staged-comment-header">
            <span class="staged-comment-loc">${esc(c.file)}:${esc(c.lineRef)}</span>
            <div>
              <button class="btn btn-sm" data-action="edit-comment" data-id="${esc(c.id)}">Edit</button>
              <button class="btn btn-sm btn-danger" data-action="delete-comment" data-id="${esc(c.id)}">Delete</button>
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

    const colSpan = state.diffLayout === 'split' ? 8 : 5;
    const rows = [];

    if (canExpandTop) {
      rows.push(
        `<tr class="expand-row"><td colspan="${colSpan}"><button class="expand-btn" data-action="expand-top" data-hunk="${esc(hunkKey)}">↑ Show ${CONTEXT_STEP} lines above</button></td></tr>`,
      );
    }

    if (state.diffLayout === 'unified') {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const cls = [
          'diff-row',
          `type-${l.type}`,
          isLineHighlighted(hunkKey, l) ? 'highlighted' : '',
          isLineInComposer(hunkKey, i) ? 'selected-comment' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        rows.push(`<tr class="${cls}">
          <td class="gutter-action"><button class="add-comment-btn" title="Add comment (Shift-click to select range)" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-idx="${i}">+</button></td>
          <td class="gutter-num">${l.oldLine ?? ''}</td>
          <td class="gutter-num">${l.newLine ?? ''}</td>
          <td class="gutter-sign">${sign}</td>
          <td class="code-cell">${esc(l.text)}</td>
        </tr>`);
        rows.push(renderStagedCommentsAt(hunkKey, i, colSpan));
        if (
          state.composer &&
          state.composer.hunkKey === hunkKey &&
          state.composer.endIdx === i
        ) {
          rows.push(renderInlineComposer(colSpan));
        }
      }
    } else {
      const pairs = pairSplitLines(lines);
      for (const pair of pairs) {
        const l = pair.left;
        const r = pair.right;
        const leftCls = l ? `type-${l.line.type}` : '';
        const rightCls = r ? `type-${r.line.type}` : '';
        const leftAction = l
          ? `<button class="add-comment-btn" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-idx="${l.idx}">+</button>`
          : '';
        const rightAction = r
          ? `<button class="add-comment-btn" data-action="open-composer" data-hunk="${esc(hunkKey)}" data-file="${esc(file)}" data-chapter="${esc(chapterTitle)}" data-idx="${r.idx}">+</button>`
          : '';
        rows.push(`<tr class="diff-row">
          <td class="gutter-action ${leftCls}">${leftAction}</td>
          <td class="gutter-num ${leftCls}">${l?.line.oldLine ?? ''}</td>
          <td class="gutter-sign ${leftCls}">${l?.line.type === 'del' ? '-' : ' '}</td>
          <td class="code-cell split-cell split-divider ${leftCls}">${l ? esc(l.line.text) : ''}</td>
          <td class="gutter-action ${rightCls}">${rightAction}</td>
          <td class="gutter-num ${rightCls}">${r?.line.newLine ?? ''}</td>
          <td class="gutter-sign ${rightCls}">${r?.line.type === 'add' ? '+' : ' '}</td>
          <td class="code-cell split-cell ${rightCls}">${r ? esc(r.line.text) : ''}</td>
        </tr>`);
        const endIndices = new Set([l?.idx, r?.idx].filter((v) => v != null));
        for (const idx of endIndices) {
          rows.push(renderStagedCommentsAt(hunkKey, idx, colSpan));
          if (
            state.composer &&
            state.composer.hunkKey === hunkKey &&
            state.composer.endIdx === idx
          ) {
            rows.push(renderInlineComposer(colSpan));
          }
        }
      }
    }

    if (canExpandBottom) {
      rows.push(
        `<tr class="expand-row"><td colspan="${colSpan}"><button class="expand-btn" data-action="expand-bottom" data-hunk="${esc(hunkKey)}">↓ Show ${CONTEXT_STEP} lines below</button></td></tr>`,
      );
    }

    return `<div class="diff-wrap"><table class="diff-table"><tbody>${rows.join('')}</tbody></table></div>`;
  }

  function renderWalkthroughView() {
    return DATA.chapters
      .map((ch, idx) => {
        const isChecked = Boolean(state.checked[ch.id]);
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
                    return `<div class="annotation-item${active}" data-action="highlight-note" data-hunk="${esc(hunkKey)}" data-note="${esc(n.id)}" data-start="${n.startLine ?? ''}" data-end="${n.endLine ?? n.startLine ?? ''}">
                      <span class="badge badge-${esc(n.kind)}">${esc(n.kind)}</span>
                      <div class="annotation-body"><span class="annotation-title">${esc(n.title)}</span>${esc(n.body)}</div>
                      ${lineLabel ? `<span class="annotation-lines">${esc(lineLabel)}</span>` : ''}
                    </div>`;
                  })
                  .join('')}</div>`
              : '';
            const rangeLabel =
              hunk.startLine === 1 && hunk.endLine === 1
                ? hunk.status || 'file'
                : `L${hunk.startLine}–L${hunk.endLine}`;
            return `<article class="hunk-card">
              <div class="hunk-header">
                <span class="hunk-file">${esc(hunk.file)}</span>
                <span class="hunk-meta"><span>${esc(rangeLabel)}</span></span>
              </div>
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
            <label style="font-size:12px;color:var(--ink-500);cursor:pointer;display:flex;align-items:center;gap:6px">
              <input type="checkbox" data-action="toggle-chapter" data-chapter="${esc(ch.id)}" ${isChecked ? 'checked' : ''}>
              Reviewed
            </label>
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
                    <button class="btn btn-sm" data-action="edit-comment" data-id="${esc(c.id)}">Edit</button>
                    <button class="btn btn-sm btn-danger" data-action="delete-comment" data-id="${esc(c.id)}">Delete</button>
                  </div>
                </div>
                ${c.quote ? `<pre class="drawer-quote">${esc(c.quote)}</pre>` : ''}
                <div class="staged-comment-text">${esc(c.text)}</div>
              </div>`,
            )
            .join('');

    return `<div class="drawer-backdrop" data-action="close-drawer"></div>
      <aside class="drawer">
        <div class="drawer-header">
          <h3 class="drawer-title">Review Comments (${state.comments.length})</h3>
          <button class="btn btn-sm" data-action="close-drawer">Close</button>
        </div>
        <div class="drawer-body">${listHtml}</div>
        <div class="drawer-footer">
          <button class="btn btn-sm btn-danger" data-action="clear-comments" ${state.comments.length === 0 ? 'disabled' : ''}>Clear all</button>
          <button class="btn btn-primary" data-action="copy-comments" ${state.comments.length === 0 ? 'disabled' : ''}>Copy comments for AI</button>
        </div>
      </aside>`;
  }

  function render() {
    const scrollY = window.scrollY;
    const count = state.comments.length;

    const sidebarChapters = DATA.chapters
      .map((ch, idx) => {
        const isChecked = Boolean(state.checked[ch.id]);
        return `<li class="chapter-nav-item${isChecked ? ' checked' : ''}">
          <input type="checkbox" data-action="toggle-chapter" data-chapter="${esc(ch.id)}" ${isChecked ? 'checked' : ''}>
          <a class="chapter-nav-link" href="#${esc(ch.id)}" data-action="jump-chapter" data-chapter="${esc(ch.id)}">${idx + 1}. ${esc(ch.title)}</a>
        </li>`;
      })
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
                  <div class="mechanical-file">${esc(m.file)}</div>
                  ${m.summary ? `<div class="mechanical-summary">${esc(m.summary)}</div>` : ''}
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
            <button class="${state.viewMode === 'walkthrough' ? 'active' : ''}" data-action="set-view" data-value="walkthrough">Walkthrough</button>
            <button class="${state.viewMode === 'allfiles' ? 'active' : ''}" data-action="set-view" data-value="allfiles">All Files</button>
          </div>
          <div class="segmented">
            <button class="${state.diffLayout === 'unified' ? 'active' : ''}" data-action="set-layout" data-value="unified">Unified</button>
            <button class="${state.diffLayout === 'split' ? 'active' : ''}" data-action="set-layout" data-value="split">Split</button>
          </div>
          <button class="btn" data-action="toggle-drawer">Comments (${count})</button>
          ${count > 0 ? `<button class="btn btn-primary" data-action="copy-comments">Copy for AI</button>` : ''}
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
      ${state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ''}
    `;

    window.scrollTo(0, scrollY);
    const ta = document.getElementById('composer-textarea');
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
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

    const selected = c.lines.slice(c.startIdx, c.endIdx + 1);
    const lineRef = formatLineRef(selected);
    const quote = selected.map(formatLineCode).join('\n');

    if (c.editId) {
      const existing = state.comments.find((item) => item.id === c.editId);
      if (existing) {
        existing.text = text;
        existing.lineRef = lineRef;
        existing.quote = quote;
        existing.startIdx = c.startIdx;
        existing.endIdx = c.endIdx;
      }
    } else {
      state.comments.push({
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        hunkKey: c.hunkKey,
        file: c.file,
        chapterTitle: c.chapterTitle,
        startIdx: c.startIdx,
        endIdx: c.endIdx,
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
    } else if (action === 'toggle-chapter') {
      const id = target.dataset.chapter;
      state.checked[id] = Boolean(target.checked);
      savePersisted();
      render();
    } else if (action === 'jump-chapter') {
      if (state.viewMode !== 'walkthrough') {
        state.viewMode = 'walkthrough';
        render();
      }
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
          endLine: Number.isFinite(endLine) && endLine >= startLine ? endLine : startLine,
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
      const idx = Number(target.dataset.idx);
      const baseLines = findBaseLinesForHunk(hunkKey);
      const { lines } = buildRenderedLines(hunkKey, file, baseLines);
      if (event.shiftKey && state.composer && state.composer.hunkKey === hunkKey) {
        const anchor = state.composer.anchorIdx;
        state.composer.startIdx = Math.min(anchor, idx);
        state.composer.endIdx = Math.max(anchor, idx);
        state.composer.lines = lines;
      } else {
        state.composer = {
          hunkKey,
          file,
          chapterTitle,
          startIdx: idx,
          endIdx: idx,
          anchorIdx: idx,
          lines,
          draft: '',
          editId: null,
        };
      }
      render();
    } else if (action === 'cancel-composer') {
      state.composer = null;
      render();
    } else if (action === 'save-composer') {
      saveComposer();
    } else if (action === 'edit-comment') {
      const existing = state.comments.find((c) => c.id === target.dataset.id);
      if (!existing) return;
      const baseLines = findBaseLinesForHunk(existing.hunkKey);
      const { lines } = buildRenderedLines(existing.hunkKey, existing.file, baseLines);
      state.drawerOpen = false;
      state.composer = {
        hunkKey: existing.hunkKey,
        file: existing.file,
        chapterTitle: existing.chapterTitle,
        startIdx: existing.startIdx,
        endIdx: existing.endIdx,
        anchorIdx: existing.startIdx,
        lines,
        draft: existing.text,
        editId: existing.id,
      };
      render();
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
})();
