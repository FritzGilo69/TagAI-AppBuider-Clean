import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appContext = fs.readFileSync(new URL('../context/AppContext.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const server = fs.readFileSync(new URL('../../server.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('Stop aborts active requests but leaves streaming state owned by operation cleanup', () => {
  const start = appContext.indexOf('  const stopStreaming = () => {');
  const end = appContext.indexOf('\n  };', start) + 5;
  assert.ok(start >= 0 && end > start);
  const body = appContext.slice(start, end);
  assert.match(body, /chatAbortRef\.current\.forEach\(\(controller\) => controller\.abort\(\)\)/);
  assert.doesNotMatch(body, /setIsStreaming\(false\)/);
  assert.doesNotMatch(body, /chatAbortRef\.current\.clear\(\)/);
});

test('chat diagnostics never launch project-controlled processes on the host', () => {
  const routeStart = server.indexOf("app.post('/api/chat'");
  const routeEnd = server.indexOf("\n});", routeStart) + 4;
  const route = server.slice(routeStart, routeEnd);
  assert.match(route, /runIsolatedProjectCommand/);
  assert.match(route, /diagnosticsAllowed && projectMode/);
  assert.match(route, /command: 'test'/);
  assert.match(route, /inspectSourceForBlankRender/);
  assert.doesNotMatch(route, /runDiagnosticProcess|execFile\(|spawn\(|npmCommand|diagnosticFile/);
});

test('sendMessage registers cancellation before its async workflow and routes fetches through it', () => {
  const sendStart = appContext.indexOf('  const sendMessage = async');
  const sendEnd = appContext.indexOf('\n  useEffect(() => {\n    if (!pendingModelPrompt', sendStart);
  const send = appContext.slice(sendStart, sendEnd);
  const registration = send.indexOf('const requestController = new AbortController()');
  const iife = send.indexOf('(async () => {');
  assert.ok(registration >= 0 && registration < iife, 'controller is registered before async project preflight starts');
  assert.match(send, /const fetchWithChatSignal = .*\n\s*fetch\(input, \{ \.\.\.init, signal: requestController\.signal \}\)/);
  const rawFetchCalls = send.match(/\bfetch\(/g) || [];
  assert.equal(rawFetchCalls.length, 1, 'only the fetchWithChatSignal helper calls fetch directly');
  assert.ok((send.match(/fetchWithChatSignal\(/g) || []).length >= 10, 'project save, audit, validation, repair, and provider requests use the shared signal');
  assert.match(send, /if \(requestController\.signal\.aborted\) throw new DOMException\('Chat operation stopped\.', 'AbortError'\);/);
});


test('new-project scaffold save is confirmed before the model follow-up can start', () => {
  const sendStart = appContext.indexOf('  const sendMessage = async');
  const sendEnd = appContext.indexOf('\n  useEffect(() => {\n    if (!pendingModelPrompt', sendStart);
  const send = appContext.slice(sendStart, sendEnd);
  const saveStart = send.indexOf('await saveProjectScaffold(fetchWithChatSignal');
  const saveEnd = send.indexOf('setPendingModelPrompt(cleanText)', saveStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart, 'scaffold persistence must precede the generation follow-up');
  const saveBlock = send.slice(saveStart, saveEnd);
  assert.doesNotMatch(saveBlock, /\.catch\(\(\) => \{\}\)/, 'save errors must not be silently swallowed');
  assert.match(send, /Saved to local disk and registered in TagAI’s local project index; no cloud upload was performed/);
});


test('folder-based project creation waits for a successful scaffold save before triggering model generation', () => {
  const start = appContext.indexOf('  const confirmProjectCreation =');
  const end = appContext.indexOf('\n  const createNewChat =', start);
  const confirm = appContext.slice(start, end);
  const save = confirm.indexOf("const projectSavePromise = saveProjectScaffold(fetch, '/api/projects/save'");
  const success = confirm.indexOf('projectSavePromise.then((payload) =>', save);
  const followUp = confirm.indexOf('if (autoGenerate && modelPrompt)', success);
  assert.ok(save >= 0 && success > save && followUp > success, 'model follow-up must be gated by confirmed disk persistence');
  assert.doesNotMatch(confirm.slice(0, save), /setPendingModelPrompt\(modelPrompt\)/);
  assert.match(confirm, /projectSavePromise\.then\(\(payload\) =>/);
  assert.match(confirm, /projectSavePromise\.then\([\s\S]*?\)\.catch\(\(error: any\) =>/);
  assert.match(confirm, /project-save-error/);
  const thenStart = confirm.indexOf('projectSavePromise.then((payload) =>');
  const catchStart = confirm.indexOf('}).catch((error: any) =>', thenStart);
  const successSideEffects = confirm.slice(thenStart, catchStart);
  assert.ok(successSideEffects.includes('registerProjectForSync'), 'local project transfer registration waits for disk persistence');
  assert.ok(successSideEffects.includes("localStorage.setItem('tagai_saved_systems'"), 'saved-project index waits for disk persistence');
});

test('interrupted project mutations attempt disk-checkpoint restoration and report failures', () => {
  assert.match(appContext, /diskCheckpointId = await createProjectCheckpoint\([\s\S]*?requestController\.signal\)/);
  assert.match(appContext, /requestMayHaveMutated = true;[\s\S]*?fetchWithChatSignal\('\/api\/fs\/cleanup'/);
  assert.match(appContext, /restoreProjectAfterMutation\(fetch, diskCheckpointId, effectiveProjectPath, targetChatId\)/);
  assert.match(appContext, /CRITICAL: automatic rollback failed for checkpoint/);
  assert.match(appContext, /if \(error\?\.name === 'AbortError'\) throw error;/);
});

test('successful rollback refreshes the in-memory project tree from restored disk files', () => {
  assert.match(appContext, /const refreshProjectFilesFromDisk = async \(projectId: string, projectPath: string\)/);
  assert.match(appContext, /mapInspectedProjectFiles\(projectId, projectPath, payload\.files/);
  assert.match(appContext, /cacheProjectFiles\(projectPath, restoredFiles\)/);
  assert.equal((appContext.match(/refreshProjectFilesFromDisk\(targetChatId, effectiveProjectPath\)/g) || []).length, 2,
    'both provider-failure and outer abort/error recovery refresh the project tree');
});

test('deferred project prompts stay bound to the project that requested them', () => {
  assert.match(appContext, /setPendingModelPromptChatId\(newChatId\);[\s\S]*?setPendingModelPrompt\(modelPrompt\)/);
  assert.match(appContext, /setPendingModelPromptChatId\(targetChatId\);[\s\S]*?setPendingModelPrompt\(cleanText\)/);
  assert.match(appContext, /activeWorkspace !== 'project' \|\| activeChatId !== pendingModelPromptChatId/);
  assert.match(appContext, /if \(pendingModelPromptChatId && !chats\.some\(\(chat\) => chat\.id === pendingModelPromptChatId\)\)/);
  assert.match(appContext, /const targetChat = chats\.find\(\(chat\) => chat\.id === pendingModelPromptChatId && chat\.kind === 'project'\)/);
  const workspacePage = fs.readFileSync(new URL('../components/pages/WorkspacePage.tsx', import.meta.url), 'utf8');
  assert.match(workspacePage, /pendingInputPromptChatId === activeChat\.id/);
});
