(function (global) {
  'use strict';

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function wrap(cls, text) {
    return `<span class="tok-${cls}">${esc(text)}</span>`;
  }

  const EXT_MAP = {
    js: 'js',
    mjs: 'js',
    cjs: 'js',
    jsx: 'js',
    ts: 'js',
    mts: 'js',
    cts: 'js',
    tsx: 'js',
    json: 'json',
    jsonc: 'json',
    lua: 'lua',
    py: 'python',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    fish: 'shell',
    css: 'css',
    scss: 'css',
    less: 'css',
    html: 'html',
    htm: 'html',
    xml: 'html',
    svg: 'html',
    md: 'markdown',
    markdown: 'markdown',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'yaml',
    rs: 'rust',
    go: 'go',
    rb: 'ruby',
    sql: 'sql',
    c: 'c',
    h: 'c',
    cpp: 'c',
    cc: 'c',
    hpp: 'c',
    java: 'c',
    kt: 'c',
    swift: 'c',
  };

  function detectLanguage(filePath) {
    if (!filePath) return 'plain';
    const base = String(filePath).split('/').pop().toLowerCase();
    if (base === 'makefile' || base === 'gnumakefile') return 'shell';
    if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'shell';
    const dot = base.lastIndexOf('.');
    if (dot === -1) return 'plain';
    return EXT_MAP[base.slice(dot + 1)] || 'plain';
  }

  const KEYWORDS = {
    js: new Set([
      'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
      'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends',
      'finally', 'for', 'from', 'function', 'if', 'implements', 'import', 'in',
      'instanceof', 'interface', 'let', 'new', 'of', 'private', 'protected',
      'public', 'readonly', 'return', 'static', 'super', 'switch', 'this',
      'throw', 'try', 'type', 'typeof', 'var', 'void', 'while', 'with', 'yield',
      'as', 'satisfies', 'declare', 'keyof', 'namespace', 'abstract', 'override',
    ]),
    lua: new Set([
      'and', 'break', 'do', 'else', 'elseif', 'end', 'for', 'function', 'goto',
      'if', 'in', 'local', 'not', 'or', 'repeat', 'return', 'then', 'until',
      'while',
    ]),
    python: new Set([
      'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
      'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global',
      'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass',
      'raise', 'return', 'try', 'while', 'with', 'yield', 'match', 'case',
    ]),
    shell: new Set([
      'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while',
      'until', 'case', 'esac', 'function', 'local', 'export', 'return', 'exit',
      'set', 'end', 'switch', 'begin', 'and', 'or', 'not', 'readonly', 'unset',
    ]),
    rust: new Set([
      'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn',
      'else', 'enum', 'extern', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop',
      'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self',
      'static', 'struct', 'super', 'trait', 'type', 'unsafe', 'use', 'where',
      'while',
    ]),
    go: new Set([
      'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else',
      'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface',
      'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type',
      'var',
    ]),
    ruby: new Set([
      'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'do', 'else',
      'elsif', 'end', 'ensure', 'for', 'if', 'in', 'module', 'next', 'not', 'or',
      'redo', 'rescue', 'retry', 'return', 'self', 'super', 'then', 'undef',
      'unless', 'until', 'when', 'while', 'yield', 'require', 'require_relative',
    ]),
    sql: new Set([
      'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set',
      'delete', 'create', 'table', 'index', 'alter', 'drop', 'join', 'left',
      'right', 'inner', 'outer', 'on', 'as', 'and', 'or', 'not', 'in', 'is',
      'null', 'order', 'by', 'group', 'having', 'limit', 'offset', 'distinct',
      'union', 'all', 'case', 'when', 'then', 'else', 'end', 'primary', 'key',
      'foreign', 'references', 'exists', 'with', 'returning',
    ]),
    c: new Set([
      'auto', 'break', 'case', 'char', 'class', 'const', 'continue', 'default',
      'do', 'double', 'else', 'enum', 'extern', 'final', 'float', 'for', 'goto',
      'if', 'import', 'inline', 'int', 'interface', 'long', 'namespace', 'new',
      'package', 'private', 'protected', 'public', 'register', 'return', 'short',
      'signed', 'sizeof', 'static', 'struct', 'switch', 'template', 'this',
      'throw', 'try', 'catch', 'typedef', 'typename', 'union', 'unsigned',
      'using', 'virtual', 'void', 'volatile', 'while', 'func', 'let', 'var',
    ]),
  };

  const CONSTANTS = new Set([
    'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'nil', 'None',
    'True', 'False', 'Some', 'Ok', 'Err',
  ]);

  function highlightMarkdown(line) {
    if (/^\s*#{1,6}\s/.test(line)) return wrap('heading', line);
    if (/^\s*(`{3,}|~{3,})/.test(line)) return wrap('comment', line);
    if (/^\s*---\s*$/.test(line)) return wrap('comment', line);
    let out = '';
    let i = 0;
    while (i < line.length) {
      if (line[i] === '`') {
        const end = line.indexOf('`', i + 1);
        if (end !== -1) {
          out += wrap('string', line.slice(i, end + 1));
          i = end + 1;
          continue;
        }
      }
      if (line[i] === '*' && line[i + 1] === '*') {
        const end = line.indexOf('**', i + 2);
        if (end !== -1) {
          out += wrap('keyword', line.slice(i, end + 2));
          i = end + 2;
          continue;
        }
      }
      if (line[i] === '[') {
        const mid = line.indexOf('](', i + 1);
        const end = mid !== -1 ? line.indexOf(')', mid + 2) : -1;
        if (mid !== -1 && end !== -1) {
          out += wrap('fn', line.slice(i, mid + 1)) + wrap('string', line.slice(mid + 1, end + 1));
          i = end + 1;
          continue;
        }
      }
      out += esc(line[i]);
      i++;
    }
    return out;
  }

  function highlightHtml(line, state) {
    let out = '';
    let i = 0;
    while (i < line.length) {
      if (state.inBlockComment) {
        const end = line.indexOf('-->', i);
        if (end === -1) {
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + 3));
        state.inBlockComment = false;
        i = end + 3;
        continue;
      }
      if (line.startsWith('<!--', i)) {
        const end = line.indexOf('-->', i + 4);
        if (end === -1) {
          state.inBlockComment = true;
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + 3));
        i = end + 3;
        continue;
      }
      if (line[i] === '<') {
        const m = line.slice(i).match(/^<\/?[A-Za-z_][\w:-]*/);
        if (m) {
          out += wrap('tag', m[0]);
          i += m[0].length;
          while (i < line.length && line[i] !== '>') {
            if (/\s/.test(line[i])) {
              out += line[i++];
            } else if (line[i] === '/' && line[i + 1] === '>') {
              out += wrap('tag', '/>');
              i += 2;
              break;
            } else if (line[i] === '"' || line[i] === "'") {
              const q = line[i];
              let j = i + 1;
              while (j < line.length && line[j] !== q) j++;
              out += wrap('string', line.slice(i, Math.min(j + 1, line.length)));
              i = Math.min(j + 1, line.length);
            } else {
              const am = line.slice(i).match(/^[A-Za-z_:][\w:.-]*/);
              if (am) {
                out += wrap('attr', am[0]);
                i += am[0].length;
              } else {
                out += esc(line[i++]);
              }
            }
          }
          if (i < line.length && line[i] === '>') {
            out += wrap('tag', '>');
            i++;
          }
          continue;
        }
      }
      out += esc(line[i++]);
    }
    return out;
  }

  function highlightCss(line, state) {
    let out = '';
    let i = 0;
    while (i < line.length) {
      if (state.inBlockComment) {
        const end = line.indexOf('*/', i);
        if (end === -1) {
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + 2));
        state.inBlockComment = false;
        i = end + 2;
        continue;
      }
      if (line[i] === '/' && line[i + 1] === '*') {
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          state.inBlockComment = true;
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + 2));
        i = end + 2;
        continue;
      }
      if (line[i] === '"' || line[i] === "'") {
        const q = line[i];
        let j = i + 1;
        while (j < line.length && line[j] !== q) {
          if (line[j] === '\\') j++;
          j++;
        }
        out += wrap('string', line.slice(i, Math.min(j + 1, line.length)));
        i = Math.min(j + 1, line.length);
        continue;
      }
      if (line[i] === '@' && /[a-z-]/i.test(line[i + 1] || '')) {
        const m = line.slice(i).match(/^@[a-z-]+/i);
        out += wrap('keyword', m[0]);
        i += m[0].length;
        continue;
      }
      if (line[i] === '#' && /[0-9a-f]{3,8}\b/i.test(line.slice(i + 1))) {
        const m = line.slice(i).match(/^#[0-9a-f]{3,8}\b/i);
        out += wrap('number', m[0]);
        i += m[0].length;
        continue;
      }
      const propMatch = line.slice(i).match(/^(--[a-zA-Z0-9_-]+|[a-z-]+)(?=\s*:)/);
      if (propMatch && (i === 0 || /[\s{;]/.test(line[i - 1]))) {
        out += wrap('prop', propMatch[0]);
        i += propMatch[0].length;
        continue;
      }
      const numMatch = line
        .slice(i)
        .match(/^-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|fr|deg)?\b/);
      if (numMatch && (i === 0 || /[\s:,(-]/.test(line[i - 1]))) {
        out += wrap('number', numMatch[0]);
        i += numMatch[0].length;
        continue;
      }
      const fnMatch = line.slice(i).match(/^[a-zA-Z_-][\w-]*(?=\()/);
      if (fnMatch) {
        out += wrap('fn', fnMatch[0]);
        i += fnMatch[0].length;
        continue;
      }
      out += esc(line[i++]);
    }
    return out;
  }

  function highlightYaml(line) {
    const commentIdx = line.search(/(^|\s)#/);
    let body = line;
    let commentPart = '';
    if (commentIdx !== -1) {
      const hashPos = line[commentIdx] === '#' ? commentIdx : commentIdx + 1;
      body = line.slice(0, hashPos);
      commentPart = wrap('comment', line.slice(hashPos));
    }
    const kv = body.match(/^(\s*-?\s*)([\w.-]+)(\s*[:=])(.*)$/);
    if (kv) {
      const [, indent, key, sep, rest] = kv;
      return `${esc(indent)}${wrap('prop', key)}${esc(sep)}${highlightYamlValue(rest)}${commentPart}`;
    }
    return `${highlightYamlValue(body)}${commentPart}`;
  }

  function highlightYamlValue(str) {
    const trimmed = str.trim();
    if (!trimmed) return esc(str);
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return esc(str.slice(0, str.indexOf(trimmed))) + wrap('string', trimmed) + esc(str.slice(str.indexOf(trimmed) + trimmed.length));
    }
    if (/^(true|false|null|~)$/i.test(trimmed)) {
      return esc(str.slice(0, str.indexOf(trimmed))) + wrap('number', trimmed);
    }
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      return esc(str.slice(0, str.indexOf(trimmed))) + wrap('number', trimmed);
    }
    return esc(str);
  }

  function highlightCodeLine(line, lang, state) {
    const kwSet = KEYWORDS[lang] || null;
    const hasSlashComments =
      lang === 'js' || lang === 'json' || lang === 'rust' || lang === 'go' || lang === 'c';
    const hasHashComments =
      lang === 'python' || lang === 'shell' || lang === 'ruby';
    const hasDashComments = lang === 'lua' || lang === 'sql';
    const hasBacktickStrings = lang === 'js' || lang === 'go' || lang === 'shell';

    let out = '';
    let i = 0;
    while (i < line.length) {
      if (state.inBlockComment) {
        const endToken = lang === 'lua' ? ']]' : '*/';
        const end = line.indexOf(endToken, i);
        if (end === -1) {
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + endToken.length));
        state.inBlockComment = false;
        i = end + endToken.length;
        continue;
      }

      const ch = line[i];
      const next = line[i + 1];

      if (hasSlashComments && ch === '/' && next === '/') {
        out += wrap('comment', line.slice(i));
        return out;
      }
      if (hasSlashComments && ch === '/' && next === '*') {
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          state.inBlockComment = true;
          out += wrap('comment', line.slice(i));
          return out;
        }
        out += wrap('comment', line.slice(i, end + 2));
        i = end + 2;
        continue;
      }
      if (hasHashComments && ch === '#') {
        out += wrap('comment', line.slice(i));
        return out;
      }
      if (hasDashComments && ch === '-' && next === '-') {
        if (lang === 'lua' && line.slice(i, i + 4) === '--[[') {
          const end = line.indexOf(']]', i + 4);
          if (end === -1) {
            state.inBlockComment = true;
            out += wrap('comment', line.slice(i));
            return out;
          }
          out += wrap('comment', line.slice(i, end + 2));
          i = end + 2;
          continue;
        }
        out += wrap('comment', line.slice(i));
        return out;
      }

      if (
        ch === '"' ||
        ch === "'" ||
        (hasBacktickStrings && ch === '`')
      ) {
        let j = i + 1;
        while (j < line.length && line[j] !== ch) {
          if (line[j] === '\\') j++;
          j++;
        }
        const token = line.slice(i, Math.min(j + 1, line.length));
        const afterStr = line.slice(Math.min(j + 1, line.length));
        const isJsonKey = lang === 'json' && ch === '"' && /^\s*:/.test(afterStr);
        out += wrap(isJsonKey ? 'prop' : 'string', token);
        i = Math.min(j + 1, line.length);
        continue;
      }

      if (lang === 'shell' && ch === '$' && /[A-Za-z_{]/.test(next || '')) {
        const m = line.slice(i).match(/^\$(?:\{[^}]+\}|[A-Za-z_]\w*)/);
        if (m) {
          out += wrap('prop', m[0]);
          i += m[0].length;
          continue;
        }
      }

      if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
        const m = line
          .slice(i)
          .match(/^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?n?)/);
        if (m) {
          out += wrap('number', m[0]);
          i += m[0].length;
          continue;
        }
      }

      if (/[A-Za-z_$]/.test(ch)) {
        const m = line.slice(i).match(/^[A-Za-z_$][\w$]*/);
        const word = m[0];
        const nextIdx = i + word.length;
        const lookup = lang === 'sql' ? word.toLowerCase() : word;
        if (kwSet && kwSet.has(lookup)) {
          out += wrap('keyword', word);
        } else if (CONSTANTS.has(word)) {
          out += wrap('number', word);
        } else if (line[nextIdx] === '(') {
          out += wrap('fn', word);
        } else if (
          lang !== 'shell' &&
          /^[A-Z][A-Za-z0-9_]*$/.test(word) &&
          /[a-z]/.test(word)
        ) {
          out += wrap('type', word);
        } else {
          out += esc(word);
        }
        i = nextIdx;
        continue;
      }

      out += esc(ch);
      i++;
    }
    return out;
  }

  function highlightLine(line, lang, state = { inBlockComment: false }) {
    if (!line) return '';
    if (lang === 'plain') return esc(line);
    if (lang === 'markdown') return highlightMarkdown(line);
    if (lang === 'html') return highlightHtml(line, state);
    if (lang === 'css') return highlightCss(line, state);
    if (lang === 'yaml') return highlightYaml(line);
    return highlightCodeLine(line, lang, state);
  }

  /**
   * Highlights an array of diff lines for `filePath`, tracking block-comment state
   * independently across old (`del` + `context`) and new (`add` + `context`) streams.
   */
  function highlightDiffLines(filePath, lines) {
    const lang = detectLanguage(filePath);
    const oldState = { inBlockComment: false };
    const newState = { inBlockComment: false };
    return lines.map((line) => {
      if (line.type === 'gap') return esc(line.text);
      if (line.type === 'del') return highlightLine(line.text, lang, oldState);
      if (line.type === 'add') return highlightLine(line.text, lang, newState);
      // Context line advances both streams; clone state from newState.
      const html = highlightLine(line.text, lang, newState);
      oldState.inBlockComment = newState.inBlockComment;
      return html;
    });
  }

  global.WalkthroughHighlight = {
    detectLanguage,
    highlightLine,
    highlightDiffLines,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
