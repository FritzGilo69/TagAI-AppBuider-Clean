import type { ProjectLanguageId } from '../types/index.ts';

export interface ProjectLanguageOption {
  id: ProjectLanguageId;
  label: string;
  shortLabel: string;
  description: string;
  extensions: string;
}

export const DEFAULT_PROJECT_LANGUAGE: ProjectLanguageId = 'javascript';

export const PROJECT_LANGUAGES: ProjectLanguageOption[] = [
  { id: 'javascript', label: 'JavaScript', shortLabel: 'JS', description: 'Web, Node.js, and general application code', extensions: '.js, .jsx, .mjs' },
  { id: 'python', label: 'Python', shortLabel: 'PY', description: 'Automation, data, APIs, and desktop tools', extensions: '.py' },
  { id: 'powershell', label: 'PowerShell', shortLabel: 'PS', description: 'Windows automation and administration', extensions: '.ps1' },
  { id: 'shell', label: 'Shell', shortLabel: 'SH', description: 'Unix, Linux, and portable command scripts', extensions: '.sh, .bash, .zsh' },
  { id: 'ruby', label: 'Ruby', shortLabel: 'RB', description: 'Ruby applications and scripting', extensions: '.rb' },
  { id: 'php', label: 'PHP', shortLabel: 'PHP', description: 'Server-rendered web applications and APIs', extensions: '.php' },
  { id: 'lua', label: 'Lua', shortLabel: 'LUA', description: 'Embedded tools, games, and scripting', extensions: '.lua' },
  { id: 'perl', label: 'Perl', shortLabel: 'PL', description: 'Text processing and automation', extensions: '.pl, .pm' },
  { id: 'go', label: 'Go', shortLabel: 'GO', description: 'Compiled services, CLIs, and tooling', extensions: '.go' },
  { id: 'java', label: 'Java', shortLabel: 'JAVA', description: 'JVM applications and services', extensions: '.java' },
  { id: 'rust', label: 'Rust', shortLabel: 'RS', description: 'Safe, high-performance systems software', extensions: '.rs' },
  { id: 'csharp', label: 'C#', shortLabel: 'C#', description: '.NET applications, services, and desktop tools', extensions: '.cs' },
];

export function isProjectLanguageId(value: unknown): value is ProjectLanguageId {
  return typeof value === 'string' && PROJECT_LANGUAGES.some((language) => language.id === value);
}

export function getProjectLanguage(value?: string | null): ProjectLanguageOption {
  return PROJECT_LANGUAGES.find((language) => language.id === value) || PROJECT_LANGUAGES[0];
}
