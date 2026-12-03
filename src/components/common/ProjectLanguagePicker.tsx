import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Braces,
  Check,
  ChevronDown,
  CircleDot,
  Code2,
  Coffee,
  Cog,
  FileCode2,
  Gem,
  Globe2,
  Hash,
  Terminal,
  Workflow,
} from 'lucide-react';
import { ProjectLanguageId } from '../../types';
import { getProjectLanguage, PROJECT_LANGUAGES } from '../../utils/projectLanguages';

const LANGUAGE_ICONS = {
  javascript: Braces,
  python: Bot,
  powershell: Terminal,
  shell: Code2,
  ruby: Gem,
  php: Globe2,
  lua: CircleDot,
  perl: FileCode2,
  go: Workflow,
  java: Coffee,
  rust: Cog,
  csharp: Hash,
} as const;

const LANGUAGE_COLORS: Record<ProjectLanguageId, string> = {
  javascript: 'text-amber-500',
  python: 'text-blue-500',
  powershell: 'text-sky-500',
  shell: 'text-emerald-500',
  ruby: 'text-red-500',
  php: 'text-indigo-500',
  lua: 'text-cyan-500',
  perl: 'text-violet-500',
  go: 'text-cyan-600',
  java: 'text-orange-600',
  rust: 'text-orange-500',
  csharp: 'text-purple-500',
};

export const ProjectLanguageIcon: React.FC<{
  language?: ProjectLanguageId | string;
  className?: string;
  title?: string;
}> = ({ language, className = 'w-4 h-4', title }) => {
  const option = getProjectLanguage(language);
  const Icon = LANGUAGE_ICONS[option.id];
  return <Icon className={`${LANGUAGE_COLORS[option.id]} ${className}`} aria-label={title || option.label} />;
};

export const ProjectLanguagePicker: React.FC<{
  value?: ProjectLanguageId;
  onChange: (language: ProjectLanguageId) => void;
  compact?: boolean;
  className?: string;
}> = ({ value, onChange, compact = false, className = '' }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selected = getProjectLanguage(value);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={`flex items-center gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] text-left text-[12px] text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer ${compact ? 'px-2 py-1.5' : 'w-full px-3 py-2'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Primary project language: ${selected.label}`}
      >
        <ProjectLanguageIcon language={selected.id} className="w-4 h-4 flex-shrink-0" />
        <span className={compact ? 'hidden sm:inline truncate' : 'truncate'}>{selected.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-[var(--muted)] flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-[290px] max-h-[min(420px,70vh)] overflow-y-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl" role="listbox" aria-label="Project language">
          {PROJECT_LANGUAGES.map((language) => {
            const Icon = LANGUAGE_ICONS[language.id];
            const selectedLanguage = language.id === selected.id;
            return (
              <button
                key={language.id}
                type="button"
                role="option"
                aria-selected={selectedLanguage}
                onClick={() => {
                  onChange(language.id);
                  setOpen(false);
                }}
                className={`w-full flex items-start gap-2.5 rounded-[7px] px-2.5 py-2 text-left cursor-pointer transition-colors ${selectedLanguage ? 'bg-[var(--accent)]/10' : 'hover:bg-[var(--surface-2)]'}`}
              >
                <Icon className={`${LANGUAGE_COLORS[language.id]} w-4 h-4 mt-0.5 flex-shrink-0`} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text)]">
                    <span>{language.label}</span>
                    <span className="font-mono text-[10px] text-[var(--muted)]">{language.shortLabel}</span>
                  </span>
                  <span className="block text-[10px] text-[var(--muted)] mt-0.5">{language.description} · {language.extensions}</span>
                </span>
                {selectedLanguage && <Check className="w-3.5 h-3.5 text-[var(--accent)] mt-0.5 flex-shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
