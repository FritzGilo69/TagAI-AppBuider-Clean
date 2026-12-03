import React from 'react';
import { FileCode, FileText, Copy, Check } from 'lucide-react';

interface DiffViewerProps {
  filename: string;
  before: string;
  after: string;
  language?: string;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ filename, before, after, language = 'text' }) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Simple line-by-line diff (you can enhance this with a proper diff library later)
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');

  return (
    <div className="rounded-lg border border-[var(--border)] overflow-hidden bg-[var(--surface)]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[var(--surface-2)] border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <FileCode className="w-4 h-4 text-[var(--accent)]" />
          <span className="font-mono text-[12px] text-[var(--text)] font-semibold">{filename}</span>
          {language && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent)]/10 text-[var(--accent)] font-mono">
              {language}
            </span>
          )}
        </div>
        <span className="text-[10px] text-[var(--muted)]">Showing changes</span>
      </div>

      {/* Diff Content - Side by Side */}
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border)]">
        {/* Before */}
        <div className="bg-red-500/5">
          <div className="px-3 py-1.5 text-[10px] font-semibold text-red-400 border-b border-[var(--border)] flex items-center justify-between">
            <span>Before</span>
            <button
              onClick={() => handleCopy(before)}
              className="p-1 hover:bg-[var(--surface-2)] rounded cursor-pointer"
              title="Copy before content"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
          <div className="p-3 overflow-x-auto max-h-[400px] overflow-y-auto">
            <pre className="text-[11px] font-mono text-[var(--text)]">
              {before || <span className="text-[var(--muted)] italic">(empty file)</span>}
            </pre>
          </div>
        </div>

        {/* After */}
        <div className="bg-green-500/5">
          <div className="px-3 py-1.5 text-[10px] font-semibold text-green-400 border-b border-[var(--border)] flex items-center justify-between">
            <span>After</span>
            <button
              onClick={() => handleCopy(after)}
              className="p-1 hover:bg-[var(--surface-2)] rounded cursor-pointer"
              title="Copy after content"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
          <div className="p-3 overflow-x-auto max-h-[400px] overflow-y-auto">
            <pre className="text-[11px] font-mono text-[var(--text)]">
              {after || <span className="text-[var(--muted)] italic">(empty file)</span>}
            </pre>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="px-3 py-1.5 bg-[var(--surface-2)] border-t border-[var(--border)] flex items-center gap-3 text-[10px]">
        <span className="text-red-400">
          −{beforeLines.length} lines
        </span>
        <span className="text-green-400">
          +{afterLines.length} lines
        </span>
        <span className="text-[var(--muted)] ml-auto">
          {afterLines.length - beforeLines.length > 0 ? '+' : ''}{afterLines.length - beforeLines.length} lines changed
        </span>
      </div>
    </div>
  );
};
