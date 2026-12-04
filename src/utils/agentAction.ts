export type AgentActionTool = 'list_files' | 'read_file' | 'search_text' | 'write_file' | 'git_status' | 'git_diff' | 'git_log' | 'rag_index' | 'rag_search' | 'list_skills' | 'read_skill' | 'run_check' | 'android_emulator' | 'windows_emulator';
export type ParsedAgentAction =
  | { done: true; summary: string }
  | { done: false; tool: AgentActionTool; reason: string; input: Record<string, string> };

const ALLOWED_TOOLS = new Set<AgentActionTool>(['list_files', 'read_file', 'search_text', 'write_file', 'git_status', 'git_diff', 'git_log', 'rag_index', 'rag_search', 'list_skills', 'read_skill', 'run_check', 'android_emulator', 'windows_emulator']);

/** Parse one bounded action from a small model; server-side tools revalidate every argument. */
export function parseAgentActionResponse(rawResponse: string): ParsedAgentAction {
  const raw = String(rawResponse || '').trim();
  if (!raw) throw new Error('The model returned an empty agent action.');
  if (raw.length > 24_000) throw new Error('The model action exceeded the 24 KB safety limit.');
  const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed: any;
  try { parsed = JSON.parse(jsonText); }
  catch { throw new Error('The model did not return valid action JSON. No tool was executed.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The model action must be a JSON object.');
  if (parsed.done === true) return { done: true, summary: typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 1000) : 'The agent reported that the task is complete.' };
  if (typeof parsed.tool !== 'string' || !ALLOWED_TOOLS.has(parsed.tool)) throw new Error('The model requested a tool that is not in TagAI’s allowlist.');
  const input: Record<string, string> = {};
  if (parsed.input !== undefined && (!parsed.input || typeof parsed.input !== 'object' || Array.isArray(parsed.input))) throw new Error('Tool input must be a JSON object.');
  if (parsed.input && typeof parsed.input === 'object') {
    const entries = Object.entries(parsed.input);
    if (entries.length > 6) throw new Error('Tool input contains too many fields.');
    for (const [key, value] of entries) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new Error('Unsafe tool input property.');
      if (typeof value !== 'string') throw new Error(`Tool input ${key} must be text.`);
      input[key] = value;
    }
  }
  const allowedInputKeys: Record<AgentActionTool, ReadonlySet<string>> = {
    list_files: new Set(), read_file: new Set(['path', 'startLine', 'lineCount']),
    search_text: new Set(['query']), write_file: new Set(['path', 'content']),
    git_status: new Set(), git_diff: new Set(), git_log: new Set(),
    rag_index: new Set(), rag_search: new Set(['query', 'topK']),
    list_skills: new Set(), read_skill: new Set(['name']), run_check: new Set(['check']), android_emulator: new Set(['operation', 'apkPath', 'packageName', 'sessionId']), windows_emulator: new Set(['operation', 'sourceRepository', 'sourceRef', 'appPath', 'installMsi', 'runId', 'requestId']),
  };
  for (const key of Object.keys(input)) if (!allowedInputKeys[parsed.tool as AgentActionTool].has(key)) throw new Error(`Unexpected input field for ${parsed.tool}: ${key}.`);
  if (parsed.tool === 'read_file' && (!input.path || input.path.length > 500)) throw new Error('read_file requires a valid relative path.');
  if (parsed.tool === 'search_text' && (!input.query || input.query.length > 300)) throw new Error('search_text requires a query of at most 300 characters.');
  if (parsed.tool === 'read_skill' && (!input.name || input.name.length > 64 || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(input.name))) throw new Error('read_skill requires a valid skill name.');
  if (parsed.tool === 'run_check' && !['test', 'build', 'typecheck'].includes(input.check || '')) throw new Error('run_check requires check to be test, build, or typecheck.');
  if (parsed.tool === 'android_emulator' && input.operation === 'install_launch' && (!input.apkPath || input.apkPath.length > 500 || /^[\\/]/.test(input.apkPath) || /^[A-Za-z]:/.test(input.apkPath) || input.apkPath.split(/[\\/]+/).some((segment) => segment === '..') || !input.packageName || input.packageName.length > 255 || !/^(?:[A-Za-z_][A-Za-z0-9_]*\.)+[A-Za-z_][A-Za-z0-9_]*$/.test(input.packageName))) throw new Error('android_emulator install_launch requires a relative APK path and a valid package name.');
  if (parsed.tool === 'android_emulator' && input.operation === 'capture' && (!input.sessionId || !/^[0-9a-f-]{36}$/i.test(input.sessionId))) throw new Error('android_emulator capture requires a valid session ID.');
  if (parsed.tool === 'android_emulator' && !['install_launch', 'capture'].includes(input.operation || '')) throw new Error('android_emulator operation must be install_launch or capture.');
  if (parsed.tool === 'windows_emulator' && input.operation === 'dispatch' && (!input.sourceRepository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.sourceRepository) || !input.sourceRef || input.sourceRef.length > 255 || !input.appPath || input.appPath.length > 500 || /^[\\/]/.test(input.appPath) || /^[A-Za-z]:/.test(input.appPath) || input.appPath.split(/[\\/]+/).some((segment) => !segment || segment === '..' || segment === '.') || !['true', 'false'].includes(input.installMsi || 'false'))) throw new Error('windows_emulator dispatch requires a valid repository, ref, relative EXE/MSI path, and installMsi boolean.');
  if (parsed.tool === 'windows_emulator' && input.operation === 'status' && !(/^\d{1,20}$/.test(input.runId || '') || /^[0-9a-f-]{36}$/i.test(input.requestId || ''))) throw new Error('windows_emulator status requires a numeric runId or UUID requestId.');
  if (parsed.tool === 'windows_emulator' && !['dispatch', 'status'].includes(input.operation || '')) throw new Error('windows_emulator operation must be dispatch or status.');
  if (parsed.tool === 'list_skills' && Object.keys(input).length > 0) throw new Error('list_skills does not accept additional input fields.');
  if (parsed.tool === 'rag_search' && (!input.query || input.query.length > 1000)) throw new Error('rag_search requires a query of at most 1000 characters.');
  if (parsed.tool === 'rag_index' && Object.keys(input).length > 0) throw new Error('rag_index does not accept additional input fields.');
  if (parsed.tool === 'rag_search' && input.topK && (!Number.isInteger(Number(input.topK)) || Number(input.topK) < 1 || Number(input.topK) > 10)) throw new Error('rag_search topK must be a number from 1 to 10.');
  if (parsed.tool === 'write_file') {
    if (!input.path || input.path.length > 500 || typeof input.content !== 'string') throw new Error('write_file requires a relative path and string content.');
    if (new TextEncoder().encode(input.content).byteLength > 512 * 1024) throw new Error('The requested file content exceeds 512 KB.');
  }
  return {
    done: false,
    tool: parsed.tool,
    reason: typeof parsed.reason === 'string' ? parsed.reason.trim().slice(0, 500) : '',
    input,
  };
}
