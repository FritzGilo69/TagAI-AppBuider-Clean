import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const serverSource = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8').replace(/\r\n/g, '\n');

function sliceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  assert.notEqual(startIndex, -1, `Missing source marker: ${start}`);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.notEqual(endIndex, -1, `Missing source marker: ${end}`);
  return source.slice(startIndex, endIndex);
}

test('write-file and run-script endpoints use canonical project-target checks', () => {
  const writeRoute = sliceBetween(serverSource, "app.post('/api/fs/write-file'", "// Open project folder");
  const runRoute = sliceBetween(serverSource, "app.post('/api/fs/run-script'", "app.get('/api/conversations/state'");
  assert.match(writeRoute, /resolveProjectTarget\(resolvedProject, safeRel/);
  assert.match(writeRoute, /fs\.renameSync\(tempPath, finalGuard\.absolute\)/);
  assert.match(runRoute, /resolveProjectTarget\(resolvedPath, cleanScript/);
  assert.match(runRoute, /fs\.lstatSync\(resolvedScript\)\.isFile\(\)/);
});

test('generated multi-file edits use one rollback-capable write transaction', () => {
  const batchRoute = sliceBetween(serverSource, "app.post('/api/fs/write-files'", "// Write / update a project file directly");
  const appContext = fs.readFileSync(path.join(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  const writeBlock = sliceBetween(appContext, '// Commit all model-generated files as one disk transaction.', '// Update in-memory project files');
  assert.match(batchRoute, /writeProjectFilesTransaction\(guard\.absolute, entries\)/);
  assert.match(batchRoute, /transactional:\s*true/);
  assert.match(batchRoute, /filesWritten:\s*transaction\.writtenCount/);
  assert.match(batchRoute, /ProjectFileTransactionError/);
  assert.match(writeBlock, /fetchWithChatSignal\('\/api\/fs\/write-files'/);
  assert.match(writeBlock, /writeResult\?\.transactional !== true/);
  assert.match(writeBlock, /writeResult\?\.filesWritten !== modifiedScripts\.length/);
  assert.match(writeBlock, /writeResult\?\.previewWarnings/);
  assert.match(writeBlock, /Preview refresh warning/);
  assert.doesNotMatch(writeBlock, /fetchWithChatSignal\('\/api\/fs\/write-file'/);
  assert.doesNotMatch(writeBlock, /catch\s*\{\s*\/\* ignore \*\//);
  assert.match(appContext, /checkResp\.ok && checkResult\?\.ok === true/);
  assert.match(appContext, /!validationResponse\.ok \|\| validationResult\?\.ok !== true/);
});

test('transactional multi-file writes refresh active preview staging and expose sync failures', () => {
  const batchRoute = sliceBetween(serverSource, "app.post('/api/fs/write-files'", "// Write / update a project file directly");
  assert.match(batchRoute, /for \(const session of previewSessions\.values\(\)\)/);
  assert.match(batchRoute, /session\.projectPath !== guard\.absolute/);
  assert.match(batchRoute, /resolveProjectTarget\(session\.stagingPath, entry\.relativePath/);
  assert.match(batchRoute, /tagai-preview-sync-/);
  assert.match(batchRoute, /previewSyncWarnings\.push/);
  assert.match(batchRoute, /previewSynced: previewSyncWarnings\.length === 0/);
  assert.match(batchRoute, /const sessionWarnings: string\[\] = \[\]/);
  assert.match(batchRoute, /if \(sessionWarnings\.length === 0\)/);
  assert.match(batchRoute, /warnings: transaction\.cleanupWarnings/);
  assert.match(batchRoute, /previewWarnings: previewSyncWarnings/);
});

test('project update never reports preview readiness from malformed or failed diagnostics', () => {
  const appContext = fs.readFileSync(path.join(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  const diagnosticBlock = sliceBetween(appContext, 'let previewVerificationNote =', 'if (previewVerificationNote)');
  assert.match(diagnosticBlock, /diagResp\.ok/);
  assert.match(diagnosticBlock, /typeof diagData\?\.ok === 'boolean'/);
  assert.match(diagnosticBlock, /Array\.isArray\(diagData\?\.issues\)/);
  assert.match(diagnosticBlock, /preview readiness is unknown/);
  assert.match(diagnosticBlock, /diagnosticError\?\.name === 'AbortError'/);
  assert.doesNotMatch(diagnosticBlock, /catch\s*\{\s*\/\* ignore diagnostic network errors \*\//);
});

test('project save stages writes and has rollback handling', () => {
  const saveRoute = sliceBetween(serverSource, "app.post('/api/projects/save'", "app.get('/api/projects/list'");
  const transactionSource = fs.readFileSync(path.join(process.cwd(), 'server/projectFiles.ts'), 'utf8');
  assert.match(saveRoute, /writeProjectFilesTransaction\(projectFolder, writeEntries\)/);
  assert.match(saveRoute, /registryUpdated/);
  assert.match(saveRoute, /No cloud synchronization was performed/);
  assert.match(transactionSource, /tagai-stage-/);
  assert.match(transactionSource, /tagai-backup-/);
  assert.match(transactionSource, /Rollback failed/);
  assert.match(transactionSource, /resolveProjectTarget/);
});

test('preview staging rejects symlinks and never repairs the real source before copying', () => {
  const stageFunction = sliceBetween(serverSource, 'function stageGeneratedProjectForPreview', '// Auto-heal: remove duplicate/stray component files');
  assert.doesNotMatch(stageFunction, /repairBrokenRelativeImports\(projectPath\)/);
  assert.match(stageFunction, /lstatSync\(source\)\.isSymbolicLink\(\)/);
});

test('preview Vite filesystem access is strict and excludes process working directory', () => {
  const config = sliceBetween(serverSource, 'server: {\n            host: \'127.0.0.1\'', 'await viteServer.listen();');
  assert.match(config, /strict:\s*true/);
  assert.match(config, /allow:\s*\[stagingPath, resolveNodeModulesDir\(\) \|\| stagingPath\]/);
  assert.doesNotMatch(config, /process\.cwd\(\)/);
});

test('preview static-file route resolves the final file through the project guard', () => {
  const previewRoute = sliceBetween(serverSource, "previewApp.get('/p/:token/*'", "previewApp.post('/log'");
  assert.match(previewRoute, /resolveProjectTarget\(projectPath, requestedFile/);
  assert.match(previewRoute, /resolveProjectTarget\(projectPath, path\.join\(requestedFile, 'index\.html'\)/);
});

test('legacy API-key settings save persists managed keys without writing them to .env', () => {
  const route = sliceBetween(serverSource, "app.post('/api/settings/keys'", '// ─── Provider Multi-Key Store');
  assert.match(route, /upsertOllamaCloudKey\(value, 'Default'\)/);
  assert.match(route, /getProviderStore\(provider\)/);
  assert.match(route, /syncProviderEnvKey\(provider, entry\.key\)/);
  assert.match(route, /saveProviderKeyDb\(\)/);
  assert.doesNotMatch(route, /envMap|writeFileSync\(envPath/);
});

test('Ollama Cloud keys reject .env assignment injection characters', () => {
  const upsert = sliceBetween(serverSource, 'function upsertOllamaCloudKey', 'function clientOllamaCloudKey');
  assert.match(upsert, /const hasUnsafeKeyCharacter = Array\.from\(trimmed\)\.some/);
  assert.match(upsert, /code < 0x20 \|\| code === 0x7f/);
  assert.match(upsert, /if \(!trimmed \|\| hasUnsafeKeyCharacter\)/);
  assert.match(upsert, /line breaks, control characters, quotes, or backslashes/);
  assert.match(upsert, /syncOllamaCloudEnvKey\(activeKey\)/);
});

test('adding a secondary Ollama Cloud key preserves the selected active credential', () => {
  const upsert = sliceBetween(serverSource, 'function upsertOllamaCloudKey', 'function clientOllamaCloudKey');
  assert.match(upsert, /if \(!store\.activeId\) store\.activeId = entry\.id/);
  assert.match(upsert, /const activeKey = store\.keys\.find\(\(candidate\) => candidate\.id === store\.activeId\)\?\.key \?\? null/);
  assert.match(upsert, /syncOllamaCloudEnvKey\(activeKey\)/);
  assert.doesNotMatch(upsert, /syncOllamaCloudEnvKey\(entry\.key\)/);
});

test('Ollama preflight uses shared memory estimation and does not invent a layer count', () => {
  const router = sliceBetween(serverSource, '// Use the same estimator as the hardware UI.', '// num_gpu semantics:');
  assert.match(router, /getOllamaModelDetails\(candidateModel, effectiveEndpoint\)/);
  assert.match(router, /computeOffloadEstimate\(/);
  assert.match(router, /estimateVramGb\(/);
  assert.match(router, /Automatic cloud fallback is not implemented/);
  assert.doesNotMatch(router, /paramBillions\s*\*\s*3\.2/);
});

test('Agent page uses a real model response and does not simulate tool completion', () => {
  const agentPage = fs.readFileSync(path.join(process.cwd(), 'src/components/pages/AgentPage.tsx'), 'utf8');
  assert.match(agentPage, /fetchAgentModelWithRetry\('\/api\/chat'/);
  assert.match(agentPage, /parseAgentPlanResponse\(rawText\)/);
  assert.match(agentPage, /run_check \{check\}/);
  assert.match(agentPage, /Linux bubblewrap isolation backend/);
  assert.match(agentPage, /fetch\('\/api\/agent\/tool'/);
  assert.match(serverSource, /app\.post\('\/api\/agent\/tool'/);
  assert.match(serverSource, /controller\.abort\(\)/);
  assert.match(serverSource, /verifyProjectCheckpoint\(CHECKPOINTS_DIR, projectPath, projectId, checkpointId\)/);
  assert.match(agentPage, /permissionMode === 'Plan'/);
  assert.doesNotMatch(agentPage, /handleApproveStep|setTimeout\(/);
  assert.match(agentPage, /writesAwaitingVerification/);
  assert.match(agentPage, /run_check/);
  assert.match(agentPage, /Verified checks:/);
  assert.match(agentPage, /No plan steps are marked complete/);
  assert.doesNotMatch(agentPage, /status: 'completed'/);
  assert.match(agentPage, /checkpointId/);
  assert.match(agentPage, /restoreResponse/);
  assert.match(agentPage, /Execute plan with selected model \(Auto\)/);
  assert.match(agentPage, /aria-label="Agent model"/);
  assert.match(agentPage, /selectedAgentModelId/);
  assert.match(agentPage, /list_skills, read_skill, run_check/);
  assert.match(agentPage, /android_emulator capture/);
  assert.match(agentPage, /windows_emulator dispatch/);
  assert.match(agentPage, /capabilities\.vision/);
  assert.match(agentPage, /runParallelSpecialistReviews/);
  assert.match(agentPage, /specialistModelByRole/);
  assert.match(agentPage, /alternateSpecialistModels/);
  assert.match(agentPage, /fetchAgentModelWithRetry/);
  assert.match(agentPage, /trying another configured provider/);
  assert.match(agentPage, /Model used:/);
  assert.match(agentPage, /requestActionWithRepair/);
  assert.match(agentPage, /schema-only correction/);
  assert.match(agentPage, /Completion rejected: a successful isolated check is required/);
  assert.match(agentPage, /parseAgentActionResponse\(raw\)/);
});


test('checkpoint routes use disk snapshots for create, restore and physical fork', () => {
  assert.match(serverSource, /app\.post\('\/api\/projects\/checkpoints'/);
  assert.match(serverSource, /createDiskCheckpoint\(CHECKPOINTS_DIR/);
  assert.match(serverSource, /restoreDiskCheckpoint\(CHECKPOINTS_DIR/);
  assert.match(serverSource, /forkDiskCheckpoint\(CHECKPOINTS_DIR/);
  assert.match(serverSource, /registerWriteRoot\(fork\.savedPath\)/);
});

test('cloud sync UI and runtime do not claim remote success or send phantom uploads', () => {
  const appContext = fs.readFileSync(path.join(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  const syncContext = fs.readFileSync(path.join(process.cwd(), 'src/context/SyncContext.tsx'), 'utf8');
  const syncUi = fs.readFileSync(path.join(process.cwd(), 'src/components/sync/FilesAndSyncSection.tsx'), 'utf8');
  assert.doesNotMatch(appContext, /fetch\(['"]\/api\/cloud\/sync/);
  assert.doesNotMatch(syncContext, /setSyncStatus\(['"]synced['"]\)/);
  assert.match(syncContext, /normalizeTransfersToLocalOnly/);
  assert.match(syncUi, /Sync unavailable|Unavailable/);
  assert.doesNotMatch(syncContext, /gilofritz@gmail\.com/i);
});


test('project audit endpoint verifies real files through the canonical project inventory checker', () => {
  assert.match(serverSource, /app\.post\('\/api\/projects\/audit-files'/);
  assert.match(serverSource, /verifyProjectInventory\(guard\.absolute, files\)/);
  const helper = fs.readFileSync(path.join(process.cwd(), 'server/projectFiles.ts'), 'utf8');
  assert.match(helper, /diskVerified: fileEntries\.length > 0 && filesVerified === fileEntries\.length/);
  assert.match(helper, /resolveProjectTarget\(canonicalRoot, relativePath, \{ allowMissing: false \}\)/);
});

test('main chat route propagates browser disconnect cancellation to provider fetches', () => {
  const chatRoute = sliceBetween(serverSource, "app.post('/api/chat'", '// 2. Windows Filesystem API');
  assert.match(chatRoute, /res\.on\('close',[\s\S]*clientController\.abort/);
  assert.match(chatRoute, /createDisconnectAwareFetch\(clientController\.signal\)/);
  const streamTransport = fs.readFileSync(path.join(process.cwd(), 'server/chatStreamTransport.ts'), 'utf8');
  assert.match(streamTransport, /AbortSignal\.any\(\[clientSignal, init\.signal\]\)/);
  assert.match(streamTransport, /return fetch\(input, \{ \.\.\.init, signal \}\)/);
  assert.ok((chatRoute.match(/await upstreamFetch\(/g) || []).length >= 10, 'provider calls must use the cancellation-aware fetch wrapper');
  assert.match(chatRoute, /clientController\.signal\.aborted \|\| res\.destroyed/);
});

test('main chat streams Ollama deltas over SSE and propagates client disconnects', () => {
  const chatRoute = sliceBetween(serverSource, "app.post('/api/chat'", '// 2. Windows Filesystem API');
  const appContext = fs.readFileSync(path.join(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  assert.match(chatRoute, /createChatSseWriter\(res, clientController\.signal\)/);
  const streamTransport = fs.readFileSync(path.join(process.cwd(), 'server/chatStreamTransport.ts'), 'utf8');
  assert.match(streamTransport, /Content-Type', 'text\/event-stream/);
  assert.match(streamTransport, /Cache-Control', 'no-cache, no-transform/);
  assert.match(chatRoute, /readOllamaNdjsonStream\(\s*chatResp/);
  assert.match(chatRoute, /sendChatEvent\('delta', \{ text: delta \}\)/);
  assert.match(chatRoute, /sendChatEvent\('done', responsePayload\)/);
  assert.match(chatRoute, /readOllamaNdjsonStream\(\s*chatResp/);
  assert.doesNotMatch(chatRoute, /JSON\.parse\(line\)[\s\S]{0,300}Skip malformed JSON lines/);
  assert.match(chatRoute, /createDisconnectAwareFetch\(clientController\.signal\)/);
  assert.match(appContext, /resp\.headers\.get\('content-type'\).*text\/event-stream/);
  assert.match(appContext, /readTagAiChatStream\(resp,/);
  assert.match(appContext, /liveStreamMessageId/);
  assert.match(appContext, /message\.id === liveStreamMessageId/);
});

test('Chat workspace delegates SSE parsing to the tested incremental stream reader', () => {
  const appContext = fs.readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
  const streamReader = fs.readFileSync(new URL('../src/utils/chatStream.ts', import.meta.url), 'utf8');
  assert.match(appContext, /readTagAiChatStream\(resp,/);
  assert.match(streamReader, /eventName === 'delta'/);
  assert.match(streamReader, /buffer\.split\(\/\\r\?\\n\\r\?\\n\//);
  assert.match(streamReader, /buffer \+= decoder\.decode\(\);/);
  assert.match(streamReader, /if \(buffer\.trim\(\)\) processFrame\(buffer\);/);
});

test('project repair uses the selected FreeLLM adapter and applies the validator-approved source', () => {
  const appContext = fs.readFileSync(path.join(process.cwd(), 'src/context/AppContext.tsx'), 'utf8');
  const repairBlock = sliceBetween(appContext, 'const requestProjectRepair = async', '// The server may have transparently selected');
  assert.match(repairBlock, /freeLlmTarget\s*\?\s*await requestFreeLlmChat/);
  assert.match(repairBlock, /readTagAiChatStream\(repairResp,\s*\(\)\s*=>\s*\{\}\)/);
  assert.match(repairBlock, /repairContextFiles/);
  assert.match(repairBlock, /applyValidatedProjectFiles\(repairScripts, checkResult\?\.repairedFiles\)/);
  assert.match(repairBlock, /if \(requestController\.signal\.aborted\) throw repairError/);
});

test('source validation route uses the strict complete-batch validator and never reports partial success', () => {
  const server = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const route = sliceBetween(server, "app.post('/api/fs/validate-source'", "// Atomically write a related set");
  assert.match(route, /validateSourceValidationBatch\(files\)/);
  assert.match(route, /if \(!batch\.ok\) return res\.status\(batch\.status\)\.json\(batch\)/);
  assert.match(route, /results\.length !== candidates\.length/);
  assert.match(route, /ok: invalid\.length === 0 && results\.length === candidates\.length/);
});

test('chat endpoint accepts bounded base64 image data and forwards it to vision-capable providers', () => {
  assert.ok(serverSource.includes("rawImageDataUrl.match(/^data:(image\\/(?:png|jpeg|webp|gif));base64,"), 'only supported image data URLs are accepted');
  assert.match(serverSource, /inlineData: \{ mimeType: visionImage\.mimeType, data: visionImage\.base64 \}/);
  assert.match(serverSource, /images: \[visionImage\.base64\]/);
  assert.match(serverSource, /type: 'image_url'/);
  assert.match(serverSource, /Image recognition is currently supported/);
});


test('chat diagnostics never execute project-controlled scripts on the TagAI host', () => {
  const diagnosticBlock = sliceBetween(serverSource, '// ── Diagnostic intent detection', '// Keep the prompt inside the local model');
  assert.match(diagnosticBlock, /runIsolatedProjectCommand/);
  assert.match(diagnosticBlock, /diagnosticsAllowed && projectMode/);
  assert.match(diagnosticBlock, /command: 'test'/);
  assert.match(diagnosticBlock, /inspectSourceForBlankRender/);
  assert.doesNotMatch(diagnosticBlock, /runDiagnosticProcess|execFile\(|spawn\(|npmCommand|diagnosticFile/);
  assert.doesNotMatch(serverSource, /import \{ runDiagnosticProcess \} from '\.\/server\/diagnosticProcess\.ts'/);
});


test('preview refuses direct host execution for projects requiring their own npm scripts', () => {
  const previewRoute = sliceBetween(serverSource, "app.post('/api/fs/preview/start'", "app.post('/api/fs/preview/stop'");
  const nodeRuntime = sliceBetween(previewRoute, "if (runtime.kind === 'node-web' && runtime.script)", "// Electron, Python, .NET");
  assert.match(nodeRuntime, /code: 'ISOLATED_RUNTIME_UNAVAILABLE'/);
  assert.match(nodeRuntime, /Direct host execution is disabled/);
  assert.doesNotMatch(nodeRuntime, /safeSpawn\(|execFile\(|spawn\(/);
});

test('preview refuses Electron and other native runtimes without OS isolation', () => {
  const previewRoute = sliceBetween(serverSource, "app.post('/api/fs/preview/start'", "app.post('/api/fs/preview/stop'");
  const nativeRuntime = sliceBetween(previewRoute, "// Electron, Python, .NET", "  } catch (previewErr: any)");
  assert.match(nativeRuntime, /return res\.status\(501\)/);
  assert.match(nativeRuntime, /ISOLATED_RUNTIME_UNAVAILABLE/);
  assert.doesNotMatch(nativeRuntime, /safeSpawn\(|execFile\(|spawn\(/);
});


test('generated preview staging excludes project secrets and credential files', () => {
  const stageFunction = sliceBetween(serverSource, 'function stageGeneratedProjectForPreview', '// Auto-heal: remove duplicate/stray component files');
  assert.ok(stageFunction.includes("env.example"), 'staging must preserve only the documented .env.example template');
  assert.match(stageFunction, /\.env/);
  assert.match(stageFunction, /\.npmrc/);
  assert.match(stageFunction, /\.netrc/);
  assert.match(stageFunction, /credentials\?/);
  assert.match(stageFunction, /secrets\?/);
  assert.match(stageFunction, /service\[-_\]\?account/);
  assert.ok(stageFunction.includes('(?:pem|key|p12'), 'staging must exclude private-key and certificate extensions');
  assert.match(stageFunction, /\.ssh/);
  assert.match(stageFunction, /\.aws/);
});
