import React, { useMemo } from 'react';

interface CodeHighlighterProps {
  code: string;
  language?: string;
  className?: string;
  showLineNumbers?: boolean;
  maxHeight?: string;
}

// Token types for syntax highlighting
type TokenType = 'keyword' | 'type' | 'builtin' | 'string' | 'comment' | 'number' | 'function' | 'tag' | 'operator' | 'plain';

interface Token {
  type: TokenType;
  text: string;
}

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'import', 'export', 'from', 'default',
  'class', 'interface', 'type', 'extends', 'implements', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'async',
  'await', 'new', 'typeof', 'instanceof', 'void', 'this', 'super', 'as', 'readonly',
  'def', 'self', 'lambda', 'in', 'is', 'not', 'and', 'or', 'yield', 'pass', 'raise',
  'with', 'elif', 'global', 'nonlocal', 'select', 'where', 'insert', 'update', 'delete',
]);

const TYPES = new Set([
  'string', 'number', 'boolean', 'any', 'void', 'unknown', 'never', 'null', 'undefined',
  'Promise', 'React', 'FC', 'Record', 'Array', 'Set', 'Map', 'Function', 'Object',
  'Request', 'Response', 'HTMLElement', 'HTMLDivElement', 'NodeJS', 'Error',
]);

const BUILTINS = new Set(['true', 'false', 'null', 'undefined', 'True', 'False', 'None', 'NaN', 'Infinity']);

function tokenizeLine(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < line.length) {
    // 1. Single-line comment // or #
    if ((line[i] === '/' && line[i + 1] === '/') || line[i] === '#') {
      tokens.push({ type: 'comment', text: line.slice(i) });
      break;
    }

    // 2. Strings
    if (line[i] === '"' || line[i] === "'" || line[i] === '`') {
      const quote = line[i];
      let str = quote;
      i++;
      while (i < line.length) {
        str += line[i];
        if (line[i] === '\\' && i + 1 < line.length) {
          i++;
          str += line[i];
        } else if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ type: 'string', text: str });
      continue;
    }

    // 3. Numbers
    if (/\d/.test(line[i]) && (i === 0 || /[\s,([{:;=+\-*/><!]/.test(line[i - 1]))) {
      let num = '';
      while (i < line.length && /[\d.xXa-fA-F_]/.test(line[i])) {
        num += line[i];
        i++;
      }
      tokens.push({ type: 'number', text: num });
      continue;
    }

    // 4. Words (identifiers, keywords, types, functions)
    if (/[a-zA-Z_$]/.test(line[i])) {
      let word = '';
      while (i < line.length && /[a-zA-Z0-9_$]/.test(line[i])) {
        word += line[i];
        i++;
      }

      // Check if it's followed by '(' -> function call
      let j = i;
      while (j < line.length && /\s/.test(line[j])) j++;
      const isCall = j < line.length && line[j] === '(';

      if (KEYWORDS.has(word)) {
        tokens.push({ type: 'keyword', text: word });
      } else if (BUILTINS.has(word)) {
        tokens.push({ type: 'builtin', text: word });
      } else if (TYPES.has(word)) {
        tokens.push({ type: 'type', text: word });
      } else if (isCall) {
        tokens.push({ type: 'function', text: word });
      } else {
        tokens.push({ type: 'plain', text: word });
      }
      continue;
    }

    // 5. JSX / HTML tags
    if (line[i] === '<' && (line[i + 1] === '/' || /[a-zA-Z]/.test(line[i + 1] || ''))) {
      let tag = line[i];
      i++;
      while (i < line.length && /[a-zA-Z0-9_\-./]/.test(line[i])) {
        tag += line[i];
        i++;
      }
      tokens.push({ type: 'tag', text: tag });
      continue;
    }

    // 6. Operators & punctuation
    if (/[\+\-\*\/=><!&|%?:^~]/.test(line[i])) {
      tokens.push({ type: 'operator', text: line[i] });
      i++;
      continue;
    }

    // Default plain character
    tokens.push({ type: 'plain', text: line[i] });
    i++;
  }

  return tokens;
}

export const CodeHighlighter: React.FC<CodeHighlighterProps> = ({
  code,
  language = 'typescript',
  className = '',
  showLineNumbers = true,
  maxHeight = 'auto',
}) => {
  const lines = useMemo(() => {
    return (code || '').split('\n');
  }, [code]);

  return (
    <div
      style={{ maxHeight }}
      className={`font-mono text-[12px] leading-relaxed bg-[var(--bg)] border border-[var(--border)] rounded-lg overflow-auto select-text cursor-text ${className}`}
    >
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((lineText, idx) => {
            const lineTokens = tokenizeLine(lineText);
            return (
              <tr key={idx} className="hover:bg-[var(--surface-2)]/40 transition-colors">
                {showLineNumbers && (
                  <td className="w-10 pr-3 pl-3 text-right text-[11px] text-[var(--muted)]/50 select-none border-r border-[var(--border)]/40 font-mono align-top py-0.5">
                    {idx + 1}
                  </td>
                )}
                <td className="pl-3 pr-4 py-0.5 whitespace-pre font-mono">
                  {lineTokens.length === 0 ? (
                    <span>&nbsp;</span>
                  ) : (
                    lineTokens.map((t, ti) => {
                      switch (t.type) {
                        case 'keyword':
                          return <span key={ti} className="text-purple-400 font-semibold">{t.text}</span>;
                        case 'type':
                          return <span key={ti} className="text-cyan-400 font-medium">{t.text}</span>;
                        case 'builtin':
                          return <span key={ti} className="text-amber-300 font-medium">{t.text}</span>;
                        case 'string':
                          return <span key={ti} className="text-emerald-400">{t.text}</span>;
                        case 'comment':
                          return <span key={ti} className="text-slate-500 italic">{t.text}</span>;
                        case 'number':
                          return <span key={ti} className="text-amber-400">{t.text}</span>;
                        case 'function':
                          return <span key={ti} className="text-sky-400">{t.text}</span>;
                        case 'tag':
                          return <span key={ti} className="text-pink-400 font-semibold">{t.text}</span>;
                        case 'operator':
                          return <span key={ti} className="text-cyan-300">{t.text}</span>;
                        default:
                          return <span key={ti} className="text-[var(--text)]">{t.text}</span>;
                      }
                    })
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
