import React, { useState } from 'react';
import { Copy, Check, Code as CodeIcon, ChevronDown } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [expandedCodeMap, setExpandedCodeMap] = useState<Record<number, boolean>>({});

  const handleCopy = (code: string, idx: number) => {
    try {
      navigator.clipboard?.writeText(code).catch(() => {});
    } catch { /* ignore */ }
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 1600);
  };

  // Models occasionally put the filename and first code line on the same
  // line as the fence, or omit the closing fence. Normalize those responses
  // so they still render as code and match the project-file extractor.
  const normalizedContent = content
    .replace(/```([a-zA-Z0-9_+.-]+)\s+(?:(?:\/\/|#|<!--)\s*)?(?:file|filename)\s*[:=]\s*([^\s]+)\s+/gi, '```$1\n// File: $2\n')
    .replace(/```([a-zA-Z0-9_+.-]+)\s+(?=[A-Za-z])/g, '```$1\n');
  const fenceCount = (normalizedContent.match(/```/g) || []).length;
  const closingFence = String.fromCharCode(96).repeat(3);
  const renderableContent = fenceCount % 2 === 1 ? `${normalizedContent}\n\n${closingFence}` : normalizedContent;
  // Split content by code blocks: ```lang ... ```
  const parts = renderableContent.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[14px] leading-relaxed text-[var(--text)] select-text cursor-text">
      {parts.map((part, index) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const lines = part.slice(3, -3).trimStart().split('\n');
          const firstLine = lines[0].trim();
          let lang = 'code';
          let codeLines = lines;

          if (firstLine && !firstLine.includes(' ') && firstLine.length < 20) {
            lang = firstLine;
            codeLines = lines.slice(1);
          }
          const codeText = codeLines.join('\n').trim();
          const isExpanded = Boolean(expandedCodeMap[index]);

          return (
            <div
              key={index}
              className="my-3 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]"
            >
              <div className="flex h-9 items-center justify-between border-b border-[var(--border)] bg-[var(--surface-2)] px-3 font-mono text-[11px] text-[var(--muted)]">
                <button
                  type="button"
                  onClick={() => setExpandedCodeMap((previous) => ({ ...previous, [index]: !previous[index] }))}
                  className="flex items-center gap-1.5 font-semibold text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
                  title={isExpanded ? 'Collapse code' : 'Expand code'}
                >
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  <CodeIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{lang}</span>
                  <span className="font-normal text-[10px] text-[var(--muted)]">
                    {isExpanded ? 'Hide' : `${codeLines.length} lines`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(codeText, index)}
                  className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
                >
                  {copiedIndex === index ? (
                    <>
                      <Check className="w-3 h-3 text-[var(--success)]" />
                      <span className="text-[var(--success)]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              {isExpanded && (
                <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--text)]">
                  <code>{codeText}</code>
                </pre>
              )}
            </div>
          );
        }

        // Render prose lines
        const paragraphs = part.split(/\n\n+/);
        return (
          <React.Fragment key={index}>
            {paragraphs.map((p, pIdx) => {
              const trimmed = p.trim();
              if (!trimmed) return null;

              // Headings
              if (trimmed.startsWith('#### ')) {
                return (
                  <h4 key={pIdx} className="mt-3 mb-1 text-[13px] font-semibold tracking-tight text-[var(--text)]">
                    {renderInlineFormatting(trimmed.slice(5))}
                  </h4>
                );
              }
              if (trimmed.startsWith('### ')) {
                return (
                  <h3 key={pIdx} className="mt-3.5 mb-1.5 text-[15px] font-semibold tracking-tight text-[var(--text)]">
                    {renderInlineFormatting(trimmed.slice(4))}
                  </h3>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h2 key={pIdx} className="mt-4 mb-2 text-[16px] font-semibold tracking-tight text-[var(--text)]">
                    {renderInlineFormatting(trimmed.slice(3))}
                  </h2>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h1 key={pIdx} className="mt-4 mb-2 text-[18px] font-semibold tracking-tight text-[var(--text)]">
                    {renderInlineFormatting(trimmed.slice(2))}
                  </h1>
                );
              }

              // Table detection
              if (trimmed.includes('|') && trimmed.includes('\n|')) {
                const tableLines = trimmed.split('\n').filter((l) => l.includes('|'));
                if (tableLines.length >= 2) {
                  const headers = tableLines[0].split('|').slice(1, -1).map((h) => h.trim());
                  const rows = tableLines.slice(2).map((r) => r.split('|').slice(1, -1).map((c) => c.trim()));
                  return (
                    <div key={pIdx} className="my-2.5 overflow-x-auto rounded-[8px] border border-[var(--border)]">
                      <table className="w-full text-left text-[12px] font-sans border-collapse">
                        <thead>
                          <tr className="bg-[var(--surface-2)] border-b border-[var(--border)]">
                            {headers.map((h, hIdx) => (
                              <th key={hIdx} className="p-2 font-semibold text-[var(--text)]">
                                {renderInlineFormatting(h)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, rIdx) => (
                            <tr key={rIdx} className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface-2)]/50">
                              {row.map((cell, cIdx) => (
                                <td key={cIdx} className="p-2 text-[var(--text)]">
                                  {renderInlineFormatting(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }
              }

              // Bullet lists
              const lines = trimmed.split('\n');
              const isList = lines.every((l) => /^\s*(\-|\*|\d+\.)\s/.test(l));
              if (isList) {
                return (
                  <ul key={pIdx} className="my-2 list-disc space-y-1 pl-4">
                    {lines.map((l, lIdx) => {
                      const cleanItem = l.replace(/^\s*(\-|\*|\d+\.)\s+/, '');
                      return (
                        <li key={lIdx} className="leading-relaxed">
                          {renderInlineFormatting(cleanItem)}
                        </li>
                      );
                    })}
                  </ul>
                );
              }

              // Regular paragraph
              return (
                <p key={pIdx} className="my-1.5 leading-relaxed">
                  {renderInlineFormatting(trimmed)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

/**
 * Parses bold (**text**), code (`code`), math ($x$), and links inside text lines.
 */
function renderInlineFormatting(text: string): React.ReactNode {
  // Split by inline code: `code`
  const codeParts = text.split(/(`[^`]+`)/g);

  return codeParts.map((chunk, i) => {
    if (chunk.startsWith('`') && chunk.endsWith('`')) {
      return (
        <code
          key={i}
          className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[12px] font-medium text-[var(--accent)]"
        >
          {chunk.slice(1, -1)}
        </code>
      );
    }

    // Split by bold: **bold**
    const boldParts = chunk.split(/(\*\*[^*]+\*\*)/g);
    return boldParts.map((subChunk, j) => {
      if (subChunk.startsWith('**') && subChunk.endsWith('**')) {
        return (
          <strong key={`${i}-${j}`} className="font-semibold text-[var(--text)]">
            {subChunk.slice(2, -2)}
          </strong>
        );
      }

      // Handle simple math tokens like $\mathcal{O}(n)$
      const mathParts = subChunk.split(/(\$[^$]+\$)/g);
      return mathParts.map((mathChunk, k) => {
        if (mathChunk.startsWith('$') && mathChunk.endsWith('$')) {
          return (
            <span key={`${i}-${j}-${k}`} className="font-mono text-[12px] text-[var(--info)] px-0.5">
              {mathChunk.slice(1, -1).replace(/\\mathcal\{O\}/g, 'O').replace(/\\log/g, 'log').replace(/\\le/g, '≤').replace(/\\ge/g, '≥').replace(/\\times/g, '×')}
            </span>
          );
        }
        return mathChunk;
      });
    });
  });
}
