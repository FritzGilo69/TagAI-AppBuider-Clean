import React, { useState } from 'react';
import {
  Columns,
  Scale,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Send,
  Trophy,
  Brain,
  Layers,
} from 'lucide-react';
import { ALL_MODELS } from '../../data/models';
import { useApp } from '../../context/AppContext';

interface ModelAnswer {
  modelId: string;
  modelName: string;
  provider: string;
  isLocal: boolean;
  tokPerSec: number;
  ttftMs: number;
  thought: string;
  text: string;
  code?: {
    language: string;
    code: string;
  };
  rating?: 'up' | 'down';
}

export const ComparePage: React.FC = () => {
  const { openInCanvas, telemetry } = useApp();
  const hardwareLabel =
    telemetry.gpuAvailable && telemetry.gpuName ? telemetry.gpuName : 'local hardware';
  const [columnCount, setColumnCount] = useState<2 | 3>(2);
  const [prompt, setPrompt] = useState('Implement a thread-safe LRU Cache with O(1) operations in TypeScript.');
  const [isRunning, setIsRunning] = useState(false);
  const [isJudging, setIsJudging] = useState(false);
  const [selectedModels, setSelectedModels] = useState<string[]>([
    'qwen2.5-coder:7b',
    'llama3.2:3b',
    'deepseek-r1:8b',
  ]);
  const [judgeModel, setJudgeModel] = useState('deepseek-r1:8b');
  const [judgeResult, setJudgeResult] = useState<{
    winner: string;
    reasoning: string;
    rubric: { criterion: string; modelA: number; modelB: number; modelC?: number }[];
  } | null>(null);

  const [answers, setAnswers] = useState<Record<string, ModelAnswer>>({});
  const [runError, setRunError] = useState('');

  const activeColumns = selectedModels.slice(0, columnCount);

  const readSetting = (key: string, fallback: string) => {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  };

  const handleRunComparison = async () => {
    if (!prompt.trim() || isRunning) return;
    const modelsToRun = selectedModels.slice(0, columnCount);
    if (modelsToRun.length < 2) {
      setRunError('Select at least two models to compare.');
      return;
    }
    setIsRunning(true);
    setRunError('');
    setJudgeResult(null);
    setAnswers({});
    const outcomes = await Promise.all(modelsToRun.map(async (modelName) => {
      const descriptor = ALL_MODELS.find((model) => model.name === modelName || model.id === modelName);
      if (!descriptor) return { modelName, error: 'Model is not present in the current model catalog.' };
      const startedAt = performance.now();
      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: prompt,
            model: descriptor.name,
            provider: descriptor.provider,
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
        if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
        const text = String(payload?.text || payload?.message || '').trim();
        if (!text) throw new Error('Provider returned an empty response.');
        const elapsedMs = Math.max(1, performance.now() - startedAt);
        const tokenCount = Number(payload?.eval_count || payload?.usage?.completion_tokens || 0);
        const measuredTokPerSec = tokenCount > 0 ? tokenCount / (elapsedMs / 1000) : 0;
        const codeMatch = text.match(/```([\w+-]*)\n([\s\S]*?)```/);
        const answer: ModelAnswer = {
          modelId: descriptor.name,
          modelName: descriptor.name,
          provider: descriptor.provider,
          isLocal: descriptor.isLocal,
          tokPerSec: measuredTokPerSec,
          ttftMs: elapsedMs,
          thought: '',
          text: text.replace(/```[\w+-]*\n[\s\S]*?```/g, '').trim() || text,
          ...(codeMatch ? { code: { language: codeMatch[1] || 'text', code: codeMatch[2].trim() } } : {}),
        };
        return { modelName, answer };
      } catch (error) {
        return { modelName, error: error instanceof Error ? error.message : String(error) };
      }
    }));
    const nextAnswers: Record<string, ModelAnswer> = {};
    const errors: string[] = [];
    outcomes.forEach((outcome) => {
      if ('answer' in outcome && outcome.answer) nextAnswers[outcome.modelName] = outcome.answer;
      else errors.push(`${outcome.modelName}: ${outcome.error || 'Unknown error'}`);
    });
    setAnswers(nextAnswers);
    if (errors.length) setRunError(errors.join(' | '));
    if (!Object.keys(nextAnswers).length) setRunError((prev) => prev || 'No model returned a usable answer.');
    setIsRunning(false);
  };

  const handleJudge = async () => {
    const availableAnswers = activeColumns.map((id) => answers[id]).filter(Boolean);
    if (availableAnswers.length < 2 || isJudging) return;
    const judgeDescriptor = ALL_MODELS.find((model) => model.name === judgeModel || model.id === judgeModel);
    if (!judgeDescriptor) {
      setRunError('The selected judge model is not in the model catalog.');
      return;
    }
    setIsJudging(true);
    setRunError('');
    const judgingPrompt = `Evaluate these candidate responses to the same programming task. Score each from 0-10 for correctness, completeness, clarity, and practical usefulness. Do not assume claims are correct without evidence. Return JSON only: {"winner":"exact model name","reasoning":"...","rubric":[{"criterion":"Correctness","scores":{"model name":0}}]}. Task: ${prompt}\n\nCandidates:\n${availableAnswers.map((answer) => `MODEL ${answer.modelName}:\n${answer.text}\n${answer.code?.code || ''}`).join('\n\n')}`;
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: judgingPrompt, model: judgeDescriptor.name, provider: judgeDescriptor.provider, workspace: 'chat', history: [], options: { requestTimeoutMs: 180000, ollamaEndpoint: readSetting('tagai_ollama_endpoint', 'http://127.0.0.1:11434') } }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Judge request failed (HTTP ${response.status}).`);
      const responseText = String(payload?.text || payload?.message || '').trim();
      const raw = responseText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const jsonCandidate = raw.match(/\{[\s\S]*\}/)?.[0];
      if (!jsonCandidate) throw new Error('Judge did not return a JSON evaluation.');
      const parsed = JSON.parse(jsonCandidate);
      const validNames = availableAnswers.map((answer) => answer.modelName);
      const winner = validNames.includes(parsed.winner) ? parsed.winner : '';
      if (!winner || typeof parsed.reasoning !== 'string' || !Array.isArray(parsed.rubric)) throw new Error('Judge response did not match the required schema or named a non-participant.');
      const rubricItems = parsed.rubric as Array<{ criterion?: unknown; scores?: Record<string, unknown> }>;
      const scoreFor = (item: { scores?: Record<string, unknown> }, modelName: string) => {
        const score = Number(item.scores?.[modelName] ?? 0);
        return Number.isFinite(score) ? Math.min(10, Math.max(0, score)) : 0;
      };
      setJudgeResult({
        winner,
        reasoning: parsed.reasoning,
        rubric: rubricItems.slice(0, 8).map((item) => ({
          criterion: String(item.criterion || 'Criterion'),
          modelA: scoreFor(item, validNames[0]),
          modelB: scoreFor(item, validNames[1]),
          ...(validNames[2] ? { modelC: scoreFor(item, validNames[2]) } : {}),
        })),
      });
    } catch (error) {
      setRunError(`Live judge failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsJudging(false);
    }
  };

  const toggleRating = (modelId: string, type: 'up' | 'down') => {
    if (!answers[modelId]) return;
    setAnswers((prev) => ({
      ...prev,
      [modelId]: {
        ...prev[modelId],
        rating: prev[modelId]?.rating === type ? undefined : type,
      },
    }));
  };

  const handleModelChange = (colIndex: number, newModelId: string) => {
    setSelectedModels((prev) => {
      const copy = [...prev];
      copy[colIndex] = newModelId;
      return copy;
    });
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--bg)] overflow-hidden select-none">
      {/* Top Header Bar */}
      <div className="min-h-12 h-auto py-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-[8px] bg-indigo-500/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
            <Columns className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--text)] leading-tight">Compare Models (UI-14)</h2>
            <p className="text-[11px] text-[var(--muted)]">Side-by-side multi-model benchmarking on {hardwareLabel}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Column Count Segmented Control (UI-14) */}
          <div className="flex items-center p-0.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setColumnCount(2)}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                columnCount === 2
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              2 Columns
            </button>
            <button
              type="button"
              onClick={() => setColumnCount(3)}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                columnCount === 3
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              3 Columns
            </button>
          </div>

          {/* Judge Model Picker & Judge Button (UI-14) */}
          <div className="flex items-center gap-1.5 sm:pl-2 sm:border-l border-[var(--border)]">
            <select
              value={judgeModel}
              onChange={(e) => setJudgeModel(e.target.value)}
              className="bg-[var(--surface-2)] border border-[var(--border)] rounded-[6px] px-2 py-1 text-[11px] text-[var(--text)] outline-hidden cursor-pointer"
            >
              {ALL_MODELS.filter((model) => model.category === 'text').map((model) => (
                <option key={model.id} value={model.name}>Judge: {model.name} ({model.provider})</option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleJudge}
              disabled={isJudging || isRunning || activeColumns.filter((id) => Boolean(answers[id])).length < 2}
              className="px-3 py-1 rounded-[6px] bg-purple-600 hover:bg-purple-500 text-white font-medium text-[11px] flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
            >
              {isJudging ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Judging...</span>
                </>
              ) : (
                <>
                  <Scale className="w-3.5 h-3.5" />
                  <span>Judge Answers</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Judge Result Banner (UI-14) */}
      {judgeResult && (
        <div className="p-3.5 bg-purple-950/30 border-b border-purple-500/30 px-6 animate-in slide-in-from-top duration-200 flex-shrink-0">
          <div className="max-w-5xl mx-auto flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-purple-500/20 text-purple-400 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Trophy className="w-4 h-4 text-amber-400" />
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[13px] text-purple-200">
                  AI Judge Crowned Winner:
                </span>
                <span className="px-2 py-0.5 rounded-[4px] bg-amber-500/20 text-amber-300 font-mono text-[11px] font-bold">
                  {judgeResult.winner}
                </span>
                <span className="text-[11px] text-[var(--muted)]">Evaluated by {judgeModel}</span>
              </div>
              <p className="text-[12px] text-[var(--text)] leading-relaxed select-text cursor-text">
                {judgeResult.reasoning}
              </p>
              {/* Score matrix */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px]">
                {judgeResult.rubric.map((r) => (
                  <div key={r.criterion} className="p-2 rounded-[6px] bg-[var(--surface)] border border-[var(--border)]">
                    <div className="text-[10px] text-[var(--muted)] truncate">{r.criterion}</div>
                    <div className="flex justify-between mt-1 text-[var(--text)]">
                      <span className="text-amber-400 font-bold">{r.modelA}</span>
                      <span className="text-[var(--muted)]">vs</span>
                      <span>{r.modelB}</span>
                      {columnCount === 3 && r.modelC && (
                        <>
                          <span className="text-[var(--muted)]">vs</span>
                          <span>{r.modelC}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Side-by-Side Comparison Columns (UI-14) */}
      <div className="flex-1 overflow-y-auto p-4 flex min-h-0">
        <div
          className={`grid gap-4 w-full h-full ${
            columnCount === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-3'
          }`}
        >
          {activeColumns.map((modelId, colIdx) => {
            const answer = answers[modelId];
            const isWinner = judgeResult?.winner === modelId;

            return (
              <div
                key={modelId}
                className={`flex flex-col rounded-[12px] border bg-[var(--surface)] overflow-hidden transition-all duration-200 shadow-sm ${
                  isWinner ? 'border-amber-400/60 ring-1 ring-amber-400/30' : 'border-[var(--border)]'
                }`}
              >
                {/* Column Header: Model Picker + Telemetry (UI-14) */}
                <div className="h-11 px-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between flex-shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <select
                      value={modelId}
                      onChange={(e) => handleModelChange(colIdx, e.target.value)}
                      className="bg-[var(--surface)] border border-[var(--border)] rounded-[6px] px-2 py-1 text-[12px] font-semibold text-[var(--text)] outline-hidden cursor-pointer truncate max-w-[170px]"
                    >
                      {ALL_MODELS.filter((m) => m.category === 'text').map((m) => (
                        <option key={m.id} value={m.name}>
                          {m.name} ({m.provider})
                        </option>
                      ))}
                    </select>

                    <span className="text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--success)] font-mono font-medium">
                      {answer ? (answer.tokPerSec > 0 ? `~${answer.tokPerSec.toFixed(1)} tok/s (estimated)` : 'Speed unavailable') : 'Not run'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {isWinner && (
                      <span className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold font-mono">
                        <Trophy className="w-3 h-3" /> Winner
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-[var(--muted)] hidden sm:inline">
                      Elapsed: {answer ? `${Math.round(answer.ttftMs)}ms` : '—'}
                    </span>
                  </div>
                </div>

                {/* Answer Area (same renderer as chat per UI-14) */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 text-[13px] leading-relaxed">
                  {/* Thought trace */}
                  {answer?.thought && (
                    <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[11px] font-mono italic text-[var(--muted)] leading-relaxed select-text cursor-text">
                      <div className="flex items-center gap-1.5 font-sans not-italic text-[var(--accent)] font-semibold mb-1">
                        <Brain className="w-3 h-3" />
                        <span>Reasoning trace</span>
                      </div>
                      {answer.thought}
                    </div>
                  )}

                  {/* Text description */}
                  <div className="text-[var(--text)] select-text cursor-text">{answer ? answer.text : (isRunning ? 'Waiting for live model response…' : 'Run a comparison to generate a real response from this model.')}</div>

                  {/* Code snippet */}
                  {answer?.code && (
                    <div className="border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--bg)]">
                      <div className="h-7 px-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between text-[11px] font-mono text-[var(--muted)]">
                        <span>{answer.code.language}</span>
                        <button
                          type="button"
                          onClick={() =>
                            openInCanvas(
                              `${answer.modelName} Implementation`,
                              answer.code!.code,
                              'code',
                              answer.code!.language
                            )
                          }
                          className="flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          <Layers className="w-3 h-3" />
                          <span>Open in Canvas</span>
                        </button>
                      </div>
                      <pre className="p-3 font-mono text-[11px] overflow-x-auto text-[var(--text)] leading-relaxed select-text cursor-text">
                        <code>{answer.code.code}</code>
                      </pre>
                    </div>
                  )}
                </div>

                {/* Column Footer: Thumbs Ratings (UI-14) */}
                <div className="h-9 px-3 bg-[var(--surface-2)] border-t border-[var(--border)] flex items-center justify-between text-[11px] flex-shrink-0">
                  <span className="text-[var(--muted)]">{answer?.provider || 'No result yet'}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleRating(modelId, 'up')}
                      aria-label="Thumbs up"
                      className={`p-1.5 rounded-[4px] cursor-pointer transition-colors ${
                        answer?.rating === 'up'
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleRating(modelId, 'down')}
                      aria-label="Thumbs down"
                      className={`p-1.5 rounded-[4px] cursor-pointer transition-colors ${
                        answer?.rating === 'down'
                          ? 'bg-red-500/20 text-red-400'
                          : 'hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Shared Prompt Box at Bottom (UI-14) */}
      <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-[var(--border)] bg-[var(--surface)] space-y-2 flex-shrink-0">
        {runError && <div role="alert" className="text-[11px] text-red-400">{runError}</div>}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px]">
          <span className="text-[var(--muted)] font-medium">Quick comparison prompts:</span>
          {[
            'Implement an LRU Cache in TypeScript with O(1) operations',
            'Compare Go channels vs Rust async mpsc primitives',
            'Write a high-performance SSE streaming server in Node.js',
            'Explain Transformer multi-head attention with matrix math',
          ].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => setPrompt(sample)}
              className="px-2 py-0.5 rounded-[4px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] whitespace-nowrap cursor-pointer transition-colors"
            >
              {sample}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 p-1.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)]">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleRunComparison();
              }
            }}
            placeholder="Type prompt to compare models simultaneously..."
            className="flex-1 bg-transparent px-2 text-[13px] text-[var(--text)] placeholder-[var(--muted)] outline-hidden select-text cursor-text"
          />
          <button
            type="button"
            disabled={!prompt.trim() || isRunning}
            onClick={handleRunComparison}
            className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium text-[12px] flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition-opacity flex-shrink-0"
          >
            {isRunning ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Running...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Run Comparison</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
