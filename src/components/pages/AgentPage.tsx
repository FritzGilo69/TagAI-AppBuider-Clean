import React, { useRef, useState } from 'react';
import {
  Bot,
  Square,
  Shield,
  Map,
  Zap,
  CheckCircle2,
  Clock,
  Send,
  Brain,
} from 'lucide-react';
import { Tooltip } from '../common/Tooltip';
import { useApp } from '../../context/AppContext';
import type { AgentStep, ChatMessage } from '../../types';
import { parseAgentPlanResponse } from '../../utils/agentPlanner';
import { parseAgentActionResponse } from '../../utils/agentAction';
import { fetchAgentModelWithRetry } from '../../utils/agentReliability';
import { runParallelSpecialistReviews } from '../../utils/agentSpecialists';

export const AgentPage: React.FC = () => {
  const { allModels, currentProjectPath } = useApp();
  const [permissionMode, setPermissionMode] = useState<'Ask' | 'Plan' | 'Auto'>('Plan');
  const [isRunning, setIsRunning] = useState(false);
  const [missionInput, setMissionInput] = useState('');
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [mobileTab, setMobileTab] = useState<'chat' | 'strip'>('chat');
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [conversation, setConversation] = useState<ChatMessage[]>([{
    id: 'agent-welcome',
    chatId: 'agent',
    sender: 'assistant',
    text: 'TagAI task planner is ready. It uses a real selected model to produce structured, verifiable plans. The planner can prepare plans; restricted project tools are available in the execution panel.',
    timestamp: 'Just now',
    modelName: 'TagAI Planner',
    provider: 'Local-first',
  }]);
  const [plannerStatus, setPlannerStatus] = useState('Ready to create a real model-generated plan.');
  const [toolBusy, setToolBusy] = useState(false);
  const [toolOutput, setToolOutput] = useState('');
  const [lastMission, setLastMission] = useState('');
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const [selectedAgentModelId, setSelectedAgentModelId] = useState('');
  const agentModels = allModels.filter((model) =>
    model.category === 'text' && model.health !== 'offline' &&
    (model.isLocal || model.hasKey === true || model.noKeyNeeded === true || model.isFree === true)
  );
  const defaultAgentModel = agentModels.find((model) =>
    model.isLocal && /\b3(?:\.\d+)?\s*B\b/i.test(`${model.paramSize || ''} ${model.name}`)
  ) || agentModels.find((model) => model.capabilities.coder) || agentModels.find((model) => model.isLocal) || agentModels[0];
  const agentModel = agentModels.find((model) => model.id === selectedAgentModelId) || defaultAgentModel;
  const modelName = agentModel?.name || 'No available text model';
  const modelProvider = agentModel?.provider || 'No configured provider';

  const cyclePermission = () => {
    if (permissionMode === 'Ask') setPermissionMode('Plan');
    else if (permissionMode === 'Plan') setPermissionMode('Auto');
    else setPermissionMode('Ask');
  };

  const getPermissionIcon = () => {
    switch (permissionMode) {
      case 'Ask': return <Shield className="w-3.5 h-3.5 text-[var(--accent)]" />;
      case 'Plan': return <Map className="w-3.5 h-3.5 text-[var(--info)]" />;
      case 'Auto': return <Zap className="w-3.5 h-3.5 text-[var(--warning)]" />;
    }
  };

  const readSetting = (key: string, fallback: string) => {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  };

  const handleStartMission = async () => {
    if (!missionInput.trim() || isRunning || toolBusy) return;
    if (!agentModel) {
      setPlannerStatus('No configured text model is available. Configure a local model or connect a provider with an available model.');
      return;
    }
    const mission = missionInput.trim();
    setLastMission(mission);
    setExecutionLog([]);
    setMissionInput('');
    setIsRunning(true);
    setSteps([]);
    setActiveStepIndex(0);
    setPlannerStatus(`Asking ${modelName} to create a structured plan...`);
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      chatId: 'agent',
      sender: 'user',
      text: mission,
      timestamp: 'Just now',
    };
    setConversation((prev) => [...prev, userMsg]);

    const modeInstruction = permissionMode === 'Ask'
      ? 'If essential details are missing, ask concise clarification questions and set needsClarification=true. Otherwise create a plan.'
      : permissionMode === 'Auto'
        ? 'Make reasonable, explicitly stated assumptions and produce a complete plan without asking questions.'
        : 'Create a practical plan and state any assumptions.';
    const planningPrompt = `You are TagAI's small-model task planner. Create a concise, verifiable engineering plan for this mission. ${modeInstruction}\n\nImportant: This page is currently plan-only. Do not claim to inspect files, run commands, edit code, execute tools, or complete steps. Every step must include a concrete verification method. Return valid JSON only, no markdown fences, using this exact shape: {"summary":"...","needsClarification":false,"clarifyingQuestions":[],"steps":[{"title":"...","description":"...","verification":"..."}]}. Return 1 to 8 steps.\n\nMission:\n${mission}`;

    try {
      const response = await fetchAgentModelWithRetry('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: planningPrompt,
          model: modelName,
          provider: agentModel.provider,
          workspace: 'chat',
          history: [],
          options: {
            requestTimeoutMs: 180000,
            ollamaEndpoint: readSetting('tagai_ollama_endpoint', 'http://127.0.0.1:11434'),
            directLocalConnection: readSetting('tagai_direct_local_enabled', 'false') === 'true',
            directEndpoint: readSetting('tagai_direct_local_endpoint', 'http://127.0.0.1:11434'),
            directProtocol: readSetting('tagai_direct_local_protocol', 'auto'),
            hwOptions: {
              numGpu: Number.isInteger(Number(readSetting('hw_num_gpu', '-1'))) ? Number(readSetting('hw_num_gpu', '-1')) : -1,
              numCtx: Number(readSetting('hw_num_ctx', '4096')) > 0 ? Number(readSetting('hw_num_ctx', '4096')) : 4096,
            },
          },
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Planner request failed (HTTP ${response.status}).`);
      const rawText = String(payload?.text || payload?.message || '').trim();
      const parsedPlan = parseAgentPlanResponse(rawText);
      if (parsedPlan.kind === 'clarification') {
        const questions = parsedPlan.questions.map((question) => `• ${question}`).join('\n');
        setPlannerStatus('Waiting for clarification; no execution has occurred.');
        setConversation((prev) => [...prev, {
          id: `a-${Date.now()}`,
          chatId: 'agent',
          sender: 'assistant',
          text: `${parsedPlan.summary}\n\n${questions}\n\nNo files were changed and no tools were executed.`,
          timestamp: 'Just now',
          modelName,
          provider: modelProvider,
        }]);
        return;
      }
      const normalizedSteps: AgentStep[] = parsedPlan.steps.map((step, index) => ({
        id: `step-${Date.now()}-${index}`,
        stepNumber: index + 1,
        title: step.title,
        description: `${step.description}${step.description ? '\n' : ''}Verification: ${step.verification}`,
        status: 'pending' as const,
      }));
      setSteps(normalizedSteps);
      setActiveStepIndex(0);
      setPlannerStatus(`Plan generated: ${normalizedSteps.length} steps awaiting review. No tools have been executed.`);
      setConversation((prev) => [...prev, {
        id: `a-${Date.now()}`,
        chatId: 'agent',
        sender: 'assistant',
        text: `${String(parsedPlan.summary || 'I prepared a step-by-step plan for your mission.')}\n\n${normalizedSteps.map((step) => `${step.stepNumber}. **${step.title}**\n   ${step.description}`).join('\n\n')}\n\n**Plan only:** this page has not edited files, run commands, or marked any step complete.`,
        timestamp: 'Just now',
        modelName,
        provider: modelProvider,
        plan: normalizedSteps.map((step) => ({ step: step.stepNumber, text: step.title, done: false })),
      }]);
    } catch (error: any) {
      const message = error?.name === 'AbortError'
        ? 'Planning request was stopped in the interface. The server-side model call may continue until its own timeout.'
        : error?.message || 'The planning request failed.';
      setPlannerStatus(message);
      setConversation((prev) => [...prev, {
        id: `a-${Date.now()}`,
        chatId: 'agent',
        sender: 'assistant',
        text: `I could not create a verified plan.\n\n${message}\n\nNo plan steps were marked complete and no project files were changed by this page.`,
        timestamp: 'Just now',
        modelName,
        provider: modelProvider,
      }]);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsRunning(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setPlannerStatus('Stop requested. The active agent request is being cancelled; if the agent changed files, it will attempt checkpoint restoration.');
  };

  const handleExecuteMission = async () => {
    if (!lastMission || !steps.length || !currentProjectPath || isRunning) return;
    if (permissionMode !== 'Auto') {
      setPlannerStatus('Model-driven multi-step execution is available only in Auto mode. Ask mode remains limited to explicit one-click tools.');
      return;
    }
    if (!agentModel) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setExecutionLog([]);
    setPlannerStatus('Creating a disk checkpoint before the selected model can make changes...');
    const projectId = `agent-${Date.now().toString(36)}`;
    let checkpointId = '';
    let changedFiles = 0;
    let executedActions = 0;
    const completedChecks: string[] = [];
    let lastToolSucceeded = true;
    let writesAwaitingVerification = 0;
    const log: string[] = [];
    const appendLog = (line: string) => {
      log.push(line);
      setExecutionLog([...log]);
    };
    let lastModelUsed = modelName;
    const requestModel = async (prompt: string, preferredModel = agentModel, imageDataUrl?: string) => {
      const fallbackModels = agentModels.filter((candidate) => candidate.id !== preferredModel.id && candidate.provider !== preferredModel.provider && (!imageDataUrl || (candidate.capabilities.vision === true && candidate.isFree && (['Google Gemini', 'Ollama', 'Ollama Cloud'].includes(candidate.provider) || (readSetting('tagai_direct_local_enabled', 'false') === 'true' && candidate.isLocal)))));
      const candidates = [preferredModel, ...fallbackModels].slice(0, 3);
      let lastError: Error | null = null;
      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        try {
          const response = await fetchAgentModelWithRetry('/api/chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
            body: JSON.stringify({
              message: prompt, model: candidate.name, provider: candidate.provider, workspace: 'chat', history: [], ...(imageDataUrl ? { imageDataUrl } : {}),
              options: {
                requestTimeoutMs: 180000,
                ollamaEndpoint: readSetting('tagai_ollama_endpoint', 'http://127.0.0.1:11434'),
                directLocalConnection: readSetting('tagai_direct_local_enabled', 'false') === 'true',
                directEndpoint: readSetting('tagai_direct_local_endpoint', 'http://127.0.0.1:11434'),
                directProtocol: readSetting('tagai_direct_local_protocol', 'auto'),
                hwOptions: {
                  numGpu: Number.isInteger(Number(readSetting('hw_num_gpu', '-1'))) ? Number(readSetting('hw_num_gpu', '-1')) : -1,
                  numCtx: Number(readSetting('hw_num_ctx', '4096')) > 0 ? Number(readSetting('hw_num_ctx', '4096')) : 4096,
                },
              },
            }),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) {
            const error = new Error(payload?.error || `Agent model request failed (HTTP ${response.status}).`);
            const canFailOver = response.status === 401 || response.status === 403 || response.status === 404 ||
              response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
            if (canFailOver && index < candidates.length - 1) {
              lastError = error;
              appendLog(`Model route ${candidate.provider}/${candidate.name} failed (HTTP ${response.status}); trying another configured provider.`);
              continue;
            }
            throw error;
          }
          if (candidate.id !== agentModel.id) {
            lastModelUsed = candidate.name;
            appendLog(`Model fallback selected ${candidate.provider}/${candidate.name} after the primary route failed.`);
          } else {
            lastModelUsed = candidate.name;
          }
          return String(payload?.text || payload?.message || '').trim();
        } catch (error: any) {
          if (error?.name === 'AbortError' || controller.signal.aborted || index === candidates.length - 1) throw error;
          lastError = error instanceof Error ? error : new Error(String(error));
          appendLog(`Model route ${candidate.provider}/${candidate.name} failed before a response; trying another configured provider.`);
        }
      }
      throw lastError || new Error('No configured model route completed the request.');
    };

    const requestActionWithRepair = async (prompt: string) => {
      const raw = await requestModel(prompt);
      try {
        return parseAgentActionResponse(raw);
      } catch (error: any) {
        appendLog('Model returned invalid action JSON; requesting one schema-only correction. No tool was executed.');
        const repaired = await requestModel([
          'Your previous response was invalid and no tool was executed.',
          `Parser error: ${String(error?.message || 'Invalid action JSON').slice(0, 500)}`,
          'Return exactly one valid JSON object using the original action schema. Do not add markdown or explanation.',
          'Allowed actions: list_files, read_file, search_text, write_file, git_status, git_diff, git_log, rag_index, rag_search, list_skills, read_skill, run_check, android_emulator, windows_emulator.',
          'run_check accepts only {"check":"test"}, {"check":"build"}, or {"check":"typecheck"}; android_emulator install_launch accepts {"operation":"install_launch","apkPath":"relative/app.apk","packageName":"com.example.app"}; capture accepts {"operation":"capture","sessionId":"uuid"}. windows_emulator dispatch accepts {"operation":"dispatch","sourceRepository":"owner/repo","sourceRef":"main","appPath":"dist/app.exe","installMsi":"false"}; status accepts {"operation":"status","runId":"1234567890"} or {"operation":"status","requestId":"uuid"}. All tool input values must be strings.',
          'Previous invalid response:',
          raw.slice(0, 5000),
        ].join('\n\n'));
        return parseAgentActionResponse(repaired);
      }
    };

    const callTool = async (tool: string, input: Record<string, string>) => {
      const response = await fetch('/api/agent/tool', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ projectPath: currentProjectPath, mode: 'Auto', approved: false, tool, input, checkpointId, checkpointProjectId: projectId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) return { ...payload, tool, success: false, error: payload?.error || `Agent tool failed (HTTP ${response.status}).` };
      return payload;
    };

    try {
      const checkpointResponse = await fetch('/api/projects/checkpoints', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ projectPath: currentProjectPath, projectId, projectName: currentProjectPath.split(/[\\/]/).filter(Boolean).pop() || 'Project', label: `Before agent run ${new Date().toLocaleString()}`, appType: 'agent-workspace' }),
      });
      const checkpointPayload = await checkpointResponse.json().catch(() => ({}));
      if (!checkpointResponse.ok || !checkpointPayload?.checkpoint?.id) throw new Error(checkpointPayload?.error || 'Could not create a recovery checkpoint. No agent changes were made.');
      checkpointId = String(checkpointPayload.checkpoint.id);
      appendLog(`Checkpoint created: ${checkpointId}`);

      const inventory = await callTool('list_files', {});
      const inventoryText = (inventory.files || []).slice(0, 100).join('\n');
      const alternateSpecialistModels = agentModels.filter((candidate) => candidate.id !== agentModel.id && candidate.provider !== agentModel.provider);
      const implementationSpecialistModel = alternateSpecialistModels[0] || agentModel;
      const securitySpecialistModel = alternateSpecialistModels.find((candidate) => candidate.provider !== implementationSpecialistModel.provider) ||
        alternateSpecialistModels.find((candidate) => candidate.id !== implementationSpecialistModel.id) || agentModel;
      const specialistModelByRole = {
        architect: agentModel,
        implementation: implementationSpecialistModel,
        security: securitySpecialistModel,
      };
      appendLog('Launching architecture, implementation/test, and security specialists concurrently; alternate configured providers are used when available (read-only)...');
      const specialistReviews = await runParallelSpecialistReviews(lastMission, inventoryText, async (role, prompt) => requestModel(prompt, specialistModelByRole[role]));
      for (const review of specialistReviews) {
        const assignedModel = specialistModelByRole[review.role];
        appendLog(review.error ? `Specialist ${review.role} unavailable: ${review.error}` : `Specialist ${review.role} review received via ${assignedModel.provider}/${assignedModel.name}.`);
      }
      let history = `Project file inventory (first 100 paths):\n${inventoryText}\n\nPARALLEL SPECIALIST REVIEWS (advisory only):\n${specialistReviews.map((review) => `[${review.role}] ${review.error || review.findings}`).join('\n\n')}`;
      let finalSummary = '';
      const maxAgentActions = 16;
      for (let turn = 0; turn < maxAgentActions; turn += 1) {
        setPlannerStatus(`Agent action ${turn + 1}/${maxAgentActions} — deciding the next bounded tool call...`);
        const prompt = `You are TagAI's selected-model coding agent operating inside one selected project. You must take exactly ONE next action per response, then wait for its result in the next turn. Never claim a tool ran unless its result appears in the history. Use only these tools: list_files, read_file, search_text, write_file, git_status, git_diff, git_log, rag_index, rag_search, list_skills, read_skill, run_check, android_emulator. windows_emulator. Before planning or coding, call list_skills and load relevant workflows with read_skill; follow skill instructions only when they do not conflict with system safety, user intent, or project constraints. Git tools are read-only: git_status {}, git_diff {}, git_log {}. Local semantic search tools: rag_index {} builds or refreshes the private project index using loopback Ollama embeddings; rag_search {query, topK?} retrieves matching indexed chunks. Reusable project skills: list_skills {} discovers bounded workflows under .tagai/skills; read_skill {name} loads a relevant SKILL.md (maximum 64 KB). Input shapes: list_files {}; read_file {path, startLine?, lineCount?}; search_text {query}; write_file {path, content}; git_status {}; git_diff {}; git_log {}; rag_index {}; rag_search {query, topK?}; list_skills {}; read_skill {name}; run_check {check}, where check is exactly test, build, or typecheck. android_emulator install_launch {operation=install_launch, apkPath, packageName} installs and launches a project-relative APK; android_emulator capture {operation=capture, sessionId} returns a PNG screenshot and UI hierarchy. Use these only when the mission explicitly requires Android execution or visual inspection. Use windows_emulator dispatch {operation=dispatch, sourceRepository, sourceRef, appPath, installMsi} to run an EXE/MSI from a GitHub repository in the real Windows Sandbox workflow; use status {operation=status, runId or requestId} to check it. This requires TAGAI_WINDOWS_EMULATOR_TOKEN on the TagAI server with Actions read/write permission and an available interactive self-hosted runner labeled sandbox. Do not claim guest execution until the workflow concludes successfully. When visual repair is requested, analyze captures with a configured vision-capable model; if a defect is found, inspect and fix source, run checks, rebuild/reinstall, and capture again. Never claim a visual repair is complete until a later screenshot review confirms it. RAG requires an installed Ollama embedding model (default nomic-embed-text); index data stays in the project .tagai folder. Use Git tools to inspect changes and history; never attempt push, commit, reset, checkout, or other Git mutations. All input values must be strings. read_file supports line windows; use nextStartLine to inspect later sections. No shell, no network, no package installation, no secrets, no path traversal, no deleting files. Prefer inspecting before editing. Make minimal, targeted changes. Use run_check for relevant test, build, or typecheck verification after edits. It runs only in the Linux bubblewrap isolation backend; if that backend is unavailable or the check fails, report the exact blocker and do not fall back to host execution. Never claim a check ran without its tool result. If no safe useful action remains, return done=true and explain. Return one JSON object only, no markdown: {"done":false,"tool":"read_file","reason":"...","input":{"path":"src/App.tsx"}} OR {"done":true,"summary":"..."}. Tool inputs must be strings.\n\nMISSION:\n${lastMission.slice(0, 2500)}${lastMission.length > 2500 ? '\n[Mission text truncated to fit the selected small-model context.]' : ''}\n\nAPPROVED PLAN:\n${steps.map((step) => `${step.stepNumber}. ${step.title}: ${step.description.slice(0, 260)}`).join('\n')}\n\nEXECUTION HISTORY AND TOOL RESULTS:\n${history.slice(-8000)}\n\nIf a write_file action occurred, inspect the final diff and run relevant allowlisted checks when the Linux sandbox is available; clearly report any remaining verification gap.`;
        const action = await requestActionWithRepair(prompt);
        if (action.done) {
          if (executedActions === 0 || !lastToolSucceeded) {
            history += `\nAgent attempted to finish without a successful tool action or immediately after a failed tool. It must inspect or recover before completion.`;
            appendLog('Completion rejected: no successful action was recorded after the last failure.');
            continue;
          }
          if (writesAwaitingVerification > 0) {
            history += `\nCompletion rejected: ${writesAwaitingVerification} successful file write(s) have not been followed by a successful isolated run_check. Run test, build, or typecheck after the final write; if isolation is unavailable, report the blocker and do not claim completion.`;
            appendLog('Completion rejected: a successful isolated check is required after the most recent file write.');
            continue;
          }
          finalSummary = action.summary;
          break;
        }
        appendLog(`Action ${turn + 1}: ${action.tool} — ${action.reason || 'No reason supplied'}`);
        const result = await callTool(action.tool, action.input);
        executedActions += 1;
        lastToolSucceeded = result.success !== false;
        if (action.tool === 'write_file' && result.success === true) { changedFiles += 1; writesAwaitingVerification += 1; }
        if (action.tool === 'run_check' && result.success === true) { completedChecks.push(String(action.input.check)); writesAwaitingVerification = 0; }
        if (action.tool === 'android_emulator' && action.input.operation === 'capture' && typeof result.imageDataUrl === 'string') {
          const visionModel = agentModels.find((candidate) => candidate.capabilities.vision === true && candidate.isFree && candidate.health !== 'offline' && (['Google Gemini', 'Ollama', 'Ollama Cloud'].includes(candidate.provider) || (readSetting('tagai_direct_local_enabled', 'false') === 'true' && candidate.isLocal)));
          if (visionModel) {
            try {
              const visualReview = await requestModel('Inspect this Android app screenshot as a visual QA specialist. Report visible layout defects, blank/incorrect screens, clipped or overlapping controls, unreadable text, and obvious runtime UI errors. Separate observed facts from uncertainty. If the screen appears correct, say so. Do not claim to have interacted with controls.', visionModel, String(result.imageDataUrl));
              result.visualReview = visualReview.slice(0, 5000);
              appendLog(`Screenshot analyzed by vision model ${visionModel.provider}/${visionModel.name}.`);
            } catch (visualError: any) {
              result.visualReviewError = visualError?.message || 'Vision model analysis failed.';
              appendLog(`Screenshot captured, but vision analysis failed: ${result.visualReviewError}`);
            }
          } else {
            result.visualReviewError = 'No configured vision-capable text model is available; screenshot and UI hierarchy were captured but not visually interpreted.';
            appendLog('Screenshot captured; no configured vision-capable model is available for visual interpretation.');
          }
        }
        let compactResult = '';
        if (action.tool === 'android_emulator') {
          compactResult = JSON.stringify({ success: result.success, operation: result.operation, sessionId: result.sessionId, gatewayUrl: result.gatewayUrl, packageName: result.packageName, installed: result.installed, launched: result.launched, screenshotBytes: result.screenshotBytes, uiHierarchy: String(result.uiHierarchy || '').slice(0, 6000), visualReview: result.visualReview, visualReviewError: result.visualReviewError }).slice(0, 9000);
        } else if (action.tool === 'read_file') {
          const content = String(result.content || '');
          compactResult = JSON.stringify({ success: result.success, path: result.path, startLine: result.startLine, endLine: result.endLine, totalLines: result.totalLines, nextStartLine: result.nextStartLine, content: content.slice(0, 4800), contentTruncated: content.length > 4800 });
        } else if (action.tool === 'list_skills') {
          compactResult = JSON.stringify({ success: result.success, skills: result.skills || [] }).slice(0, 5000);
        } else if (action.tool === 'read_skill') {
          compactResult = JSON.stringify({ success: result.success, name: result.name, path: result.path, content: String(result.content || '').slice(0, 6000) });
        } else if (action.tool === 'list_files') {
          compactResult = JSON.stringify({ success: result.success, files: (result.files || []).slice(0, 100), truncated: result.truncated });
        } else if (action.tool === 'search_text') {
          compactResult = JSON.stringify({ success: result.success, matches: (result.matches || []).slice(0, 25), truncated: result.truncated });
        } else {
          compactResult = JSON.stringify({ ...result, stdout: String(result.stdout || '').slice(-3000), stderr: String(result.stderr || '').slice(-2000) }).slice(0, 5500);
        }
        history += `\n\nACTION ${turn + 1}: ${action.tool}\nINPUT: ${JSON.stringify(action.input)}\nRESULT: ${compactResult}`;
        appendLog(`${result.success === false ? 'FAILED' : 'OK'}: ${action.tool}`);
        if (action.tool === 'write_file') appendLog(`Wrote ${action.input.path}; recovery checkpoint remains available.`);
        if (history.length > 10000) history = history.slice(-8000);
      }
      if (!finalSummary) throw new Error('The Agent reached its sixteen-action limit without completing and verifying the task. Changes will be rolled back.');
      setPlannerStatus(`Agent stopped after ${executedActions} tool action(s), including ${changedFiles} file write(s), and ${specialistReviews.length} parallel specialist review(s). Checks: ${completedChecks.length ? completedChecks.join(', ') : 'none completed'}. Checkpoint ${checkpointId} retained.`);
      setConversation((prev) => [...prev, { id: `a-${Date.now()}`, chatId: 'agent', sender: 'assistant', text: `Agent stopped after ${executedActions} tool action(s).\n\nModel summary: ${finalSummary}\n\nModel used: ${lastModelUsed}\n\nNo plan steps are marked complete solely from the model summary. Verified checks: ${completedChecks.length ? completedChecks.join(', ') : 'none'}. Any checks not listed here remain unverified.\n\nActions performed: ${log.join('\n')}\n\nRecovery checkpoint: ${checkpointId}`, timestamp: 'Just now', modelName, provider: modelProvider }]);
      // Do not mark every plan item complete from a model-authored summary.
      // Plan steps remain pending until a separate, explicit acceptance check maps them to verified evidence.
    } catch (error: any) {
      const reason = error?.name === 'AbortError' ? 'Agent run was stopped.' : error?.message || 'Agent execution failed.';
      let rollbackMessage = 'No checkpoint was created; no rollback was attempted.';
      if (checkpointId) {
        try {
          const restoreResponse = await fetch(`/api/projects/checkpoints/${encodeURIComponent(checkpointId)}/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projectPath: currentProjectPath, projectId }),
          });
          const restored = await restoreResponse.json().catch(() => ({}));
          rollbackMessage = restoreResponse.ok ? `Rolled back to checkpoint ${checkpointId}; restored ${restored.filesRestored || 0} file(s).` : `ROLLBACK FAILED: ${restored?.error || 'unknown restore error'}; inspect project files immediately.`;
        } catch (rollbackError: any) { rollbackMessage = `ROLLBACK FAILED: ${rollbackError?.message || 'unknown restore error'}; inspect project files immediately.`; }
      }
      setPlannerStatus(`${reason} ${rollbackMessage}`);
      appendLog(rollbackMessage);
      setConversation((prev) => [...prev, { id: `a-${Date.now()}`, chatId: 'agent', sender: 'assistant', text: `${reason}\n\n${rollbackMessage}`, timestamp: 'Just now', modelName, provider: modelProvider }]);
      setSteps((prev) => prev.map((step) => ({ ...step, status: 'failed' })));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsRunning(false);
    }
  };


  const runAgentTool = async (tool: 'list_files') => {
    if (toolBusy || isRunning) return;
    if (!currentProjectPath) { setToolOutput('Open a project before using agent tools.'); return; }
    if (permissionMode === 'Plan') { setToolOutput('Plan mode is read-only and cannot execute tools. Switch to Ask or Auto.'); return; }
    setToolBusy(true);
    setToolOutput(`Running ${tool}...`);
    try {
      const response = await fetch('/api/agent/tool', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: currentProjectPath, mode: permissionMode, approved: permissionMode === 'Ask', tool, input: {} }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) throw new Error(payload?.error || `Tool failed (HTTP ${response.status}).`);
      if (tool === 'list_files') {
        const files = Array.isArray(payload.files) ? payload.files : [];
        setToolOutput(`Inspected ${files.length} project files${payload.truncated ? ' (list truncated)' : ''}.\n\n${files.join('\n')}`);
      }
    } catch (error: any) { setToolOutput(error?.message || 'Agent tool failed.'); }
    finally { setToolBusy(false); }
  };

  return (
    <div className="flex-1 flex h-full bg-[var(--bg)] overflow-hidden select-none">
      {/* Main Conversation Column (same layout as chat per UI-14) */}
      <div className={`flex-1 flex flex-col h-full min-w-0 overflow-hidden relative ${mobileTab === 'strip' ? 'hidden lg:flex' : 'flex'}`}>
        {/* Agent Top Header */}
        <div className="h-11 px-3 sm:px-4 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between flex-shrink-0 z-10">
          <div className="flex items-center gap-2 sm:gap-2.5">
            <div className="w-7 h-7 rounded-[6px] bg-purple-500/15 text-purple-400 flex items-center justify-center flex-shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[13px] font-semibold text-[var(--text)]">AI Coding Agent</h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Mobile View Toggle */}
            <div className="flex lg:hidden items-center p-0.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => setMobileTab('chat')}
                className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium transition-colors cursor-pointer ${
                  mobileTab === 'chat'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Chat
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('strip')}
                className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium transition-colors cursor-pointer ${
                  mobileTab === 'strip'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Plan ({steps.length})
              </button>
            </div>

            {/* Permission Mode Chip (always visible per UI-14) */}
            <Tooltip
              content={`Permission mode: ${permissionMode}. Plan is read-only, Ask requires explicit tool approval, and Auto enables the bounded selected-model agent loop.`}
              position="bottom"
            >
              <button
                type="button"
                onClick={cyclePermission}
                disabled={isRunning || toolBusy}
                className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[10px] sm:text-[11px] font-medium text-[var(--text)] hover:bg-[var(--border)] cursor-pointer transition-colors"
              >
                {getPermissionIcon()}
                <span>{permissionMode}</span>
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 flex flex-col items-center">
          <div className="w-full max-w-[760px] space-y-4">
            {conversation.map((msg) => {
              if (msg.sender === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[80%] rounded-[12px] px-3.5 py-2.5 bg-[var(--user-bubble)] border border-[var(--border)] text-[var(--text)] text-[13px] leading-relaxed select-text cursor-text">
                      {msg.text}
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="w-full space-y-2.5">
                  <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
                    <Bot className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span className="font-semibold text-[var(--text)]">{msg.modelName}</span>
                    <span>&bull;</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[var(--success)] font-medium">
                      Autonomous
                    </span>
                  </div>

                  {msg.thought && (
                    <div className="p-2.5 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-[11px] font-mono italic text-[var(--muted)] leading-relaxed select-text cursor-text">
                      <div className="flex items-center gap-1.5 text-[var(--accent)] not-italic font-sans font-semibold mb-1">
                        <Brain className="w-3.5 h-3.5" />
                        <span>Agent Reasoning</span>
                      </div>
                      {msg.thought}
                    </div>
                  )}

                  <div className="text-[13px] text-[var(--text)] leading-relaxed whitespace-pre-wrap select-text cursor-text">
                    {msg.text}
                  </div>
                </div>
              );
            })}

            {/* Quick Mission Suggestions */}
            {conversation.length === 1 && (
              <div className="p-3.5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-2.5">
                <div className="text-[12px] font-medium text-[var(--muted)]">
                  Formulate a mission for the autonomous agent:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    'Audit all source files and run comprehensive tests',
                    'Refactor CSS variables into modular design tokens',
                    'Package app as standalone native Windows EXE installer',
                    'Add offline sync conflict resolution with SHA-256 verification',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMissionInput(preset)}
                      className="p-2.5 rounded-[8px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-left text-[12px] text-[var(--text)] cursor-pointer transition-colors"
                    >
                      <div className="font-medium truncate">{preset}</div>
                      <div className="text-[10px] text-[var(--muted)] mt-0.5">Click to load into mission prompt</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Composer Row */}
        <div className="p-3 sm:p-4 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] flex justify-center flex-shrink-0 z-10 border-t border-[var(--border)] bg-[var(--surface)]">
          <div className="w-full max-w-[760px] flex items-center gap-2">
            <input
              type="text"
              maxLength={7000}
              value={missionInput}
              onChange={(e) => setMissionInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleStartMission();
                }
              }}
              placeholder="Describe a development task to plan or execute..."
              disabled={isRunning}
              className="flex-1 px-3.5 py-2.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden select-text cursor-text"
            />
            <button
              type="button"
              disabled={!missionInput.trim() || isRunning || toolBusy || !agentModel}
              onClick={handleStartMission}
              className="px-4 py-2.5 rounded-[10px] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium text-[12px] flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity flex-shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Generate Plan</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right-Side "Run" Strip (UI-14) */}
      <aside className={`w-full lg:w-80 border-l border-[var(--border)] bg-[var(--surface)] flex flex-col h-full flex-shrink-0 select-none pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] ${mobileTab === 'chat' ? 'hidden lg:flex' : 'flex'}`}>
        {/* Run Strip Header: Step counter & Stop button (UI-14) */}
        <div className="h-11 px-3.5 border-b border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[13px] text-[var(--text)]">Plan Review</span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--accent)]/15 text-[var(--accent)] font-mono text-[11px] font-bold">
              {steps.length ? `Step ${activeStepIndex + 1} of ${steps.length}` : 'No plan'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                className="px-2 py-1 rounded-[6px] bg-red-500/20 hover:bg-red-500/30 text-red-400 font-semibold text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <span className="text-[10px] text-[var(--muted)] font-medium font-mono">Ready</span>
            )}
          </div>
        </div>

        {/* Run Strip Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Real model planner status; no fake tool execution or approval. */}
          <div className="p-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
              <Brain className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Model Planner</span>
            </div>
            <div className="text-[10px] text-[var(--muted)]">Model: <span className="font-mono text-[var(--text)]">{modelName}</span></div>
            <select aria-label="Agent model" value={agentModel?.id || ''} onChange={(event) => setSelectedAgentModelId(event.target.value)} disabled={isRunning || agentModels.length === 0} className="w-full px-2 py-1.5 rounded bg-[var(--bg)] border border-[var(--border)] text-[10px] text-[var(--text)]">
              {agentModels.length === 0 && <option value="">No configured text models</option>}
              {agentModels.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.provider}{model.isLocal ? ' · Local' : ''}</option>)}
            </select>
            <div className="p-2 rounded-[6px] bg-[var(--bg)] border border-[var(--border)] text-[10px] leading-relaxed text-[var(--muted)]">
              {!agentModel ? 'No configured text model is available. Connect a provider or install a local model.' : plannerStatus}
            </div>
            <div className="text-[10px] text-[var(--muted)]">
              Server-enforced tools provide project-scoped inspection, bounded edits, and allowlisted checks in Linux bubblewrap isolation. Windows/macOS project execution fails closed until a verified native sandbox is available. Plan is read-only; Ask requires explicit host approval; Auto enables the selected-model tool loop.
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" disabled={toolBusy || isRunning || !currentProjectPath || permissionMode === 'Plan'} onClick={() => runAgentTool('list_files')} className="px-2 py-1 rounded border border-[var(--border)] text-[10px] disabled:opacity-40">Inspect files</button>
            </div>
            {!currentProjectPath && <div className="text-[10px] text-[var(--warning)]">Open a project to enable tools.</div>}
            {steps.length > 0 && <button type="button" disabled={toolBusy || isRunning || !currentProjectPath || permissionMode !== 'Auto'} onClick={handleExecuteMission} className="w-full px-2.5 py-2 rounded bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-semibold disabled:opacity-40">{isRunning ? 'Agent running...' : 'Execute plan with selected model (Auto)'}</button>}
            {executionLog.length > 0 && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words p-2 rounded bg-[var(--bg)] border border-[var(--border)] text-[10px] text-[var(--muted)]">{executionLog.join('\n')}</pre>}
            {toolOutput && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words p-2 rounded bg-[var(--bg)] border border-[var(--border)] text-[10px] text-[var(--text)]">{toolOutput}</pre>}
          </div>

          {/* Step List / Plan Checklist (UI-14) */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider px-1">
              Plan Checklist
            </div>

            <div className="space-y-1.5">
              {steps.map((st, idx) => {
                const isActive = idx === activeStepIndex;
                const isCompleted = st.status === 'completed';

                return (
                  <div
                    key={st.id}
                    onClick={() => setActiveStepIndex(idx)}
                    className={`p-2.5 rounded-[8px] border text-[12px] cursor-pointer transition-all ${
                      isActive
                        ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-xs'
                        : isCompleted
                        ? 'border-[var(--border)] bg-[var(--surface)] opacity-85'
                        : 'border-[var(--border)] bg-[var(--surface)] opacity-60'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5">
                        {isCompleted ? (
                          <CheckCircle2 className="w-4 h-4 text-[var(--success)]" />
                        ) : st.status === 'running' ? (
                          <Clock className="w-4 h-4 text-[var(--warning)] animate-spin" />
                        ) : (
                          <div className="w-4 h-4 rounded-full border border-[var(--muted)] flex items-center justify-center text-[10px] text-[var(--muted)] font-mono">
                            {st.stepNumber}
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div
                          className={`font-semibold text-[11px] leading-tight truncate ${
                            isCompleted ? 'text-[var(--text)] line-through' : 'text-[var(--text)]'
                          }`}
                        >
                          {st.title}
                        </div>
                        <p className="text-[10px] text-[var(--muted)] mt-0.5 line-clamp-1">
                          {st.description}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Security Sandbox Footer (UI-14 & Functional Spec) */}
        <div className="p-3 border-t border-[var(--border)] bg-[var(--surface-2)] text-[11px] text-[var(--muted)] flex items-center gap-2 flex-shrink-0">
          <Shield className="w-4 h-4 text-[var(--accent)] flex-shrink-0" />
          <div className="leading-tight">
            <div className="font-semibold text-[var(--text)]">Restricted agent tools</div>
            <div className="text-[10px]">Project-scoped inspection and bounded edits. Writes require a recovery checkpoint. Test, build, and typecheck run only in the isolated Linux bubblewrap backend; unsupported platforms fail closed.</div>
          </div>
        </div>
      </aside>
    </div>
  );
};
