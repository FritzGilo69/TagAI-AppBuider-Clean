import React, { useState } from 'react';
import {
  Gauge,
  Play,
  RefreshCw,
  Trophy,
  Download,
} from 'lucide-react';
import { ALL_MODELS } from '../../data/models';
import { useApp } from '../../context/AppContext';
import type { BenchmarkResult, LeaderboardEntry } from '../../types';

export const BenchmarkPage: React.FC = () => {
  const { telemetry } = useApp();
  const hardwareLabel = telemetry.gpuAvailable && telemetry.gpuName ? telemetry.gpuName : 'local hardware';
  const memoryLabel =
    telemetry.ramTotalGb > 0
      ? `${telemetry.gpuAvailable && telemetry.vramTotalGb ? `${telemetry.vramTotalGb} GB VRAM • ` : ''}${telemetry.ramTotalGb} GB RAM`
      : 'system memory unavailable';
  const [activeTab, setActiveTab] = useState<'current' | 'leaderboard'>('current');
  const [selectedModels, setSelectedModels] = useState<string[]>([
    'qwen2.5-coder:7b',
    'llama3.2:3b',
    'deepseek-r1:8b',
    'kilo-auto/free',
  ]);
  const [isRunning, setIsRunning] = useState(false);
  const [progressPercent, setProgressPercent] = useState(100);
  const [currentPhase, setCurrentPhase] = useState(
    `Ready to run live requests on ${hardwareLabel}`
  );

  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [runErrors, setRunErrors] = useState<string[]>([]);
  const [leaderboard] = useState<LeaderboardEntry[]>([]);

  const toggleModelSelection = (name: string) => {
    setSelectedModels((prev) =>
      prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]
    );
  };

  const readSetting = (key: string, fallback: string) => {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  };

  const handleRunBenchmark = async () => {
    if (isRunning || selectedModels.length === 0) return;
    setIsRunning(true);
    setResults([]);
    setRunErrors([]);
    const nextResults: BenchmarkResult[] = [];
    const errors: string[] = [];
    const models = selectedModels.slice();
    for (let index = 0; index < models.length; index += 1) {
      const modelName = models[index];
      const descriptor = ALL_MODELS.find((model) => model.name === modelName || model.id === modelName);
      setProgressPercent(Math.round((index / models.length) * 100));
      setCurrentPhase(`Running real provider request ${index + 1}/${models.length}: ${modelName}`);
      if (!descriptor) {
        errors.push(`${modelName}: model is not present in the current catalog.`);
        continue;
      }
      const startedAt = performance.now();
      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Write a concise TypeScript function that checks whether a string is a palindrome. Include a short explanation and one edge case.',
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
        const output = String(payload?.text || payload?.message || '').trim();
        if (!output) throw new Error('Provider returned an empty response.');
        const elapsedMs = Math.max(1, performance.now() - startedAt);
        const completionTokens = Number(payload?.eval_count || payload?.usage?.completion_tokens || 0);
        nextResults.push({
          id: `benchmark-${Date.now()}-${index}`,
          modelName: descriptor.name,
          provider: descriptor.provider,
          loadTimeMs: 0,
          ttftMs: elapsedMs,
          throughputTokPerSec: completionTokens > 0 ? completionTokens / (elapsedMs / 1000) : 0,
          codingScorePercent: 0,
          toolCallScorePercent: 0,
          vramUsedGb: 0,
          status: 'passed',
        });
      } catch (error) {
        errors.push(`${modelName}: ${error instanceof Error ? error.message : String(error)}`);
        nextResults.push({
          id: `benchmark-${Date.now()}-${index}`,
          modelName: descriptor.name,
          provider: descriptor.provider,
          loadTimeMs: 0,
          ttftMs: 0,
          throughputTokPerSec: 0,
          codingScorePercent: 0,
          toolCallScorePercent: 0,
          vramUsedGb: 0,
          status: 'failed',
        });
      }
      setResults([...nextResults]);
      setRunErrors([...errors]);
    }
    setRunErrors([...errors]);
    setProgressPercent(100);
    setCurrentPhase(`Completed ${nextResults.filter((item) => item.status === 'passed').length}/${models.length} live requests. No coding/tool score was inferred.`);
    setIsRunning(false);
  };

  const handleExportCSV = () => {
    const headers = 'Model,Provider,RequestElapsedMs,EstimatedTokPerSec,CodingScore,ToolCallScore,VRAM_GB,Status\n';
    const rows = results
      .map(
        (r) =>
          `"${r.modelName}","${r.provider}",${r.ttftMs || 'N/A'},${r.throughputTokPerSec > 0 ? r.throughputTokPerSec.toFixed(2) : 'N/A'},N/A,N/A,N/A,${r.status}`
      )
      .join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tagai-benchmark-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--bg)] overflow-hidden select-none">
      {/* Top Header */}
      <div className="min-h-12 h-auto py-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-[8px] bg-emerald-500/15 text-[var(--success)] flex items-center justify-center flex-shrink-0">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--text)] leading-tight">Hardware Benchmark (UI-14)</h2>
            <p className="text-[11px] text-[var(--muted)]">{hardwareLabel} &bull; {memoryLabel}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Tabs: Active vs Leaderboard (UI-14) */}
          <div className="flex items-center p-0.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setActiveTab('current')}
              className={`px-3 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                activeTab === 'current'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              Current Run
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('leaderboard')}
              className={`px-3 py-1 rounded-[4px] text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                activeTab === 'leaderboard'
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <Trophy className="w-3 h-3" />
              <span>Personal Leaderboard</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCSV}
            className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[11px] text-[var(--text)] flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[var(--muted)]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom,0px))] space-y-5">
        <div className="max-w-5xl mx-auto space-y-5">
          {/* Multi-Select Model Picker & Run Card (UI-14) */}
          <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--text)]">Select Models to Benchmark</h3>
                <p className="text-[11px] text-[var(--muted)]">Choose local or free cloud models for comparative evaluation.</p>
              </div>

              <button
                type="button"
                onClick={handleRunBenchmark}
                disabled={isRunning || selectedModels.length === 0}
                className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold text-[12px] flex items-center justify-center gap-2 cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs"
              >
                {isRunning ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Benchmarking...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Run Benchmark ({selectedModels.length} models)</span>
                  </>
                )}
              </button>
            </div>

            {/* Model Multi-Select Chips (UI-14) */}
            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              {ALL_MODELS.filter((m) => m.category === 'text').map((model) => {
                const isSelected = selectedModels.includes(model.name);
                return (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => toggleModelSelection(model.name)}
                    className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium border cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--accent)] font-semibold'
                        : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {model.name}
                  </button>
                );
              })}
            </div>

            {runErrors.length > 0 && <div role="alert" className="text-[11px] text-red-400">{runErrors.join(' | ')}</div>}

          {/* Progress Bar & Phase Status (live request progress) */}
            <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
              <div className="flex justify-between text-[11px]">
                <span className="text-[var(--muted)] font-mono">{currentPhase}</span>
                <span className="font-mono text-[var(--text)] font-semibold">{progressPercent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                <div
                  style={{ width: `${progressPercent}%` }}
                  className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-300"
                />
              </div>
            </div>
          </div>

          {/* Tab 1: Current Run Results Table (UI-14) */}
          {activeTab === 'current' ? (
            <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between">
                <span className="font-semibold text-[13px] text-[var(--text)]">
                  Benchmark Results Table
                  <span className="ml-2 px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]">
                    live run only
                  </span>
                </span>
                <span className="text-[11px] text-[var(--muted)] font-mono">{hardwareLabel} · live requests</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--muted)] font-mono text-[11px]">
                    <tr>
                      <th className="p-3 pl-4">Model &amp; Provider</th>
                      <th className="p-3">Request Time</th>
                      <th className="p-3">Request Elapsed</th>
                      <th className="p-3">Throughput</th>
                      <th className="p-3">Coding Score</th>
                      <th className="p-3">Tool Score</th>
                      <th className="p-3">VRAM</th>
                      <th className="p-3 pr-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)] font-mono">
                    {results.length === 0 && <tr><td colSpan={8} className="p-5 text-center text-[var(--muted)]">No benchmark run yet. Run selected models to collect real request measurements.</td></tr>}
                    {results.map((row) => (
                      <tr key={row.id} className="hover:bg-[var(--surface-2)]/50 transition-colors">
                        <td className="p-3 pl-4">
                          <div className="font-semibold text-[var(--text)] font-sans">{row.modelName}</div>
                          <div className="text-[10px] text-[var(--muted)]">{row.provider}</div>
                        </td>
                        <td className="p-3 text-[var(--text)]">Not measured</td>
                        <td className="p-3 text-[var(--text)]">{row.ttftMs > 0 ? `${Math.round(row.ttftMs)} ms total` : '—'}</td>
                        <td className="p-3">
                          <span className="text-[var(--success)] font-semibold font-mono">
                            {row.throughputTokPerSec > 0 ? `~${row.throughputTokPerSec.toFixed(1)} tok/s` : 'Unavailable'}
                          </span>
                        </td>
                        <td className="p-3 text-[var(--text)]">Not scored</td>
                        <td className="p-3 text-[var(--text)]">Not scored</td>
                        <td className="p-3 text-[var(--muted)]">Not measured</td>
                        <td className="p-3 pr-4">
                          <span className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold ${row.status === 'passed' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'}`}>
                            {row.status === 'passed' ? 'REQUEST OK' : 'FAILED'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* Tab 2: Personal Leaderboard (UI-14) */
            <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <span className="font-semibold text-[13px] text-[var(--text)]">Personal Hardware Leaderboard</span>
                </div>
                <span className="text-[11px] text-[var(--muted)]">No historical runs are stored yet</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--muted)] font-mono text-[11px]">
                    <tr>
                      <th className="p-3 pl-4">Rank</th>
                      <th className="p-3">Model</th>
                      <th className="p-3">Throughput</th>
                      <th className="p-3">Coding Score</th>
                      <th className="p-3">Efficiency</th>
                      <th className="p-3 pr-4">Tested</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)] font-mono">
                    {leaderboard.length === 0 && <tr><td colSpan={6} className="p-5 text-center text-[var(--muted)]">No verified historical leaderboard data. Run a benchmark first; only measured metrics will be eligible for ranking.</td></tr>}
                    {leaderboard.map((item) => (
                      <tr key={item.rank} className="hover:bg-[var(--surface-2)]/50 transition-colors">
                        <td className="p-3 pl-4">
                          <span
                            className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                              item.rank === 1
                                ? 'bg-amber-400/20 text-amber-300'
                                : item.rank === 2
                                ? 'bg-slate-300/20 text-slate-200'
                                : item.rank === 3
                                ? 'bg-amber-700/20 text-amber-500'
                                : 'bg-[var(--surface-2)] text-[var(--muted)]'
                            }`}
                          >
                            {item.rank}
                          </span>
                        </td>
                        <td className="p-3 font-semibold text-[var(--text)] font-sans">
                          {item.modelName}
                          <div className="text-[10px] text-[var(--muted)] font-normal">{item.provider}</div>
                        </td>
                        <td className="p-3 text-[var(--success)] font-semibold">{item.throughputTokPerSec} tok/s</td>
                        <td className="p-3 text-[var(--text)]">{item.codingScorePercent}%</td>
                        <td className="p-3">
                          <span className="font-bold text-[var(--accent)]">{item.efficiencyScore}</span>
                        </td>
                        <td className="p-3 pr-4 text-[var(--muted)] text-[11px] font-sans">{item.testedAt}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
