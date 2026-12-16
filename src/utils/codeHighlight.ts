export type HighlightTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'type'
  | 'punctuation';

export interface HighlightToken {
  text: string;
  kind: HighlightTokenKind;
}

const COMMON_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'defer',
  'def', 'delete', 'do', 'elif', 'else', 'enum', 'export', 'extends', 'extern', 'false', 'finally',
  'fn', 'for', 'from', 'fun', 'func', 'function', 'if', 'impl', 'import', 'in', 'inline', 'interface',
  'is', 'lambda', 'let', 'loop', 'match', 'mod', 'mut', 'namespace', 'new', 'nil', 'none', 'None',
  'not', 'null', 'or', 'and', 'override', 'package', 'private', 'protected', 'pub', 'public',
  'readonly', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'switch', 'template',
  'this', 'throw', 'trait', 'true', 'True', 'False', 'try', 'type', 'typedef', 'typeof', 'undefined',
  'unsafe', 'use', 'using', 'var', 'virtual', 'void', 'where', 'while', 'with', 'yield',
  'vec2', 'vec3', 'vec4', 'mat4', 'uniform', 'varying', 'attribute', 'storage', 'workgroup',
  'theorem', 'lemma', 'axiom', 'inductive', 'structure', 'abbrev', 'opaque', 'instance',
  'variable', 'universe', 'section', 'end', 'open', 'by', 'have', 'show', 'calc', 'exact',
  'apply', 'rw', 'simp', 'intro', 'intros', 'rfl', 'sorry', 'mutual', 'deriving', 'macro',
  'syntax', 'elab', 'example', 'then', 'forall', 'exists', 'Prop', 'Type', 'Sort',
]);

const HASH_COMMENT_LANGS = new Set([
  'python', 'shell', 'bash', 'yaml', 'toml', 'ruby', 'dockerfile', 'makefile', 'r', 'perl',
]);

const DASH_COMMENT_LANGS = new Set(['lean', 'haskell', 'sql', 'lua']);

export const TOKEN_COLOR_CLASS: Record<HighlightTokenKind, string> = {
  plain: 'text-zinc-200',
  comment: 'text-zinc-500 italic',
  string: 'text-emerald-300',
  keyword: 'text-indigo-300 font-medium',
  number: 'text-amber-300',
  type: 'text-sky-300',
  punctuation: 'text-zinc-400',
};

/**
 * Lightweight, zero-dependency, XSS-safe single-line syntax tokenizer for the
 * Atlas hover code peek and in-page code viewer.
 */
export function tokenizeCodeLine(line: string, language?: string): HighlightToken[] {
  if (!line) return [];
  const lang = (language ?? '').toLowerCase();
  const useHashComment = HASH_COMMENT_LANGS.has(lang);
  const useDashComment = DASH_COMMENT_LANGS.has(lang);
  const useLeanBlockComment = lang === 'lean';
  const tokens: HighlightToken[] = [];
  const n = line.length;
  let i = 0;

  const push = (kind: HighlightTokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ kind, text });
  };

  while (i < n) {
    const ch = line[i];
    const next = i + 1 < n ? line[i + 1] : '';

    // Line comments: //, # (Python/Shell/YAML/TOML) or -- (Lean/Haskell/SQL/Lua)
    if (
      (ch === '/' && next === '/') ||
      (useHashComment && ch === '#') ||
      (useDashComment && ch === '-' && next === '-')
    ) {
      push('comment', line.slice(i));
      break;
    }

    // Inline block comment /* ... */ or Lean /- ... -/
    if ((ch === '/' && next === '*') || (useLeanBlockComment && ch === '/' && next === '-')) {
      const closeMarker = next === '-' ? '-/' : '*/';
      const end = line.indexOf(closeMarker, i + 2);
      if (end === -1) {
        push('comment', line.slice(i));
        break;
      }
      push('comment', line.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // Strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // Numbers (hex, float, int)
    if (
      (ch >= '0' && ch <= '9') &&
      (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))
    ) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxX._]/.test(line[j])) j += 1;
      push('number', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords & PascalCase types
    if (/[A-Za-z_$@]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      if (COMMON_KEYWORDS.has(word) || word.startsWith('@')) {
        push('keyword', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        push('type', word);
      } else {
        push('plain', word);
      }
      i = j;
      continue;
    }

    // Punctuation / operators
    if (/[{}()[\].,;:+\-*/=<>!&|?~^]/.test(ch)) {
      push('punctuation', ch);
      i += 1;
      continue;
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}
