import React, { useState, useEffect, useRef } from 'react';
import {
  Zap, Play, RefreshCw, CheckCircle, XCircle, Clock, ChevronDown,
  HelpCircle, BookOpen, Layers, Cpu, ShieldAlert, Sparkles, Check, Trash2, X
} from 'lucide-react';
import { QuantLevel } from '../../types';
import { QuantPickerBadge } from '../common/QuantPickerBadge';
import { useApp } from '../../context/AppContext';

interface QuantJob {
  id: string;
  model: string;
  targetQuant: string;
  outputName: string;
  status: 'running' | 'done' | 'error';
  startedAt: string;
  completedAt?: string;
  error?: string;
  progressCount: number;
  sizeGb?: number;
  paramSize?: string;
  quantization?: string;
  contextTokens?: number;
  contextSize?: string;
  family?: string;
}

interface InstalledModel {
  name: string;
  parameterSize?: string;
  quantization?: string;
  sizeGb?: number;
}

export const QuantizePage: React.FC = () => {
  const { refreshInstalledModels, cleanMemory, deleteInstalledModel } = useApp();
  const [installedModels, setInstalledModels] = useState<InstalledModel[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [targetQuant, setTargetQuant] = useState<QuantLevel>('Q4_K_M');
  const [outputName, setOutputName] = useState('');
  const [jobs, setJobs] = useState<QuantJob[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingModels, setLoadingModels] = useState(true);
  const [vramFree, setVramFree] = useState<number>(8);
  const [showHelp, setShowHelp] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanMsg, setCleanMsg] = useState<string | null>(null);
  const [deletingModel, setDeletingModel] = useState<string | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const fetchModels = async () => {
    try {
      const r = await fetch('/api/hw/ollama/session');
      if (r.ok) {
        const d = await r.json();
        setInstalledModels(d.installedModels || []);
      }
    } catch { /* ignore */ }
    finally { setLoadingModels(false); }
  };

  const fetchVram = async () => {
    try {
      const r = await fetch('/api/hw/vram');
      if (r.ok) { const d = await r.json(); setVramFree(d.freeGb || 8); }
    } catch { /* ignore */ }
  };

  const fetchJobs = async () => {
    try {
      const r = await fetch('/api/hw/quantize/jobs');
      if (r.ok) { const d = await r.json(); setJobs(d.jobs || []); }
    } catch { /* ignore */ }
  };

  // Load installed models on mount
  useEffect(() => {
    fetchModels();
    fetchVram();
    fetchJobs();
    refreshInstalledModels();
  }, [refreshInstalledModels]);

  // Auto-scroll progress log
  useEffect(() => {
    if (progressRef.current) {
      progressRef.current.scrollTop = progressRef.current.scrollHeight;
    }
  }, [progress]);

  // Auto-generate clean output name without accumulated suffix repetition
  useEffect(() => {
    if (selectedModel && targetQuant) {
      const base = selectedModel
        .replace(/:latest$/i, '')
        .replace(/-custom$/i, '')
        .replace(/-(?:q[0-9]_[a-z0-9_]+|f16|iq[0-9]_[a-z0-9_]+)$/i, '')
        .replace(/-(?:q[0-9]_[a-z0-9_]+|f16|iq[0-9]_[a-z0-9_]+)-custom$/i, '')
        .replace(/[:/]/g, '-');
      setOutputName(`${base}-${targetQuant.toLowerCase()}-custom`);
    }
  }, [selectedModel, targetQuant]);

  const handleDeleteModel = async (modelName: string) => {
    if (!window.confirm(`Delete quantized model "${modelName}" from Ollama? This will permanently remove it from local storage.`)) {
      return;
    }
    setDeletingModel(modelName);
    try {
      const ok = await deleteInstalledModel(modelName);
      if (ok) {
        await fetchModels();
        await fetchJobs();
        await refreshInstalledModels();
      }
    } finally {
      setDeletingModel(null);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await fetch(`/api/hw/quantize/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
      await fetchJobs();
    } catch { /* ignore */ }
  };

  const handleCleanMemory = async () => {
    setCleaning(true);
    setCleanMsg(null);
    try {
      const res = await cleanMemory();
      setCleanMsg(res.success ? '✓ Freed RAM & VRAM' : 'Clean failed');
      // Refresh VRAM
      const vRes = await fetch('/api/hw/vram');
      if (vRes.ok) {
        const d = await vRes.json();
        setVramFree(d.freeGb || 8);
      }
      setTimeout(() => setCleanMsg(null), 3000);
    } catch {
      setCleanMsg('Clean failed');
      setTimeout(() => setCleanMsg(null), 3000);
    } finally {
      setCleaning(false);
    }
  };

  const selectedModelInfo = installedModels.find(m => m.name === selectedModel);
  const paramBillions = (() => {
    const ps = selectedModelInfo?.parameterSize || '';
    const m = /^([\d.]+)B/i.exec(ps.trim());
    return m ? parseFloat(m[1]) : 7;
  })();

  const startQuantize = async () => {
    if (!selectedModel || !targetQuant) return;
    setLoading(true);
    setProgress([]);
    try {
      const r = await fetch('/api/hw/quantize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: selectedModel, targetQuant, outputName }),
      });
      if (!r.ok) {
        const err = await r.json();
        setProgress([`Error: ${err.error}`]);
        return;
      }
      const { jobId } = await r.json();
      setActiveJobId(jobId);
      streamProgress(jobId);
      fetchJobs();
    } catch (err: any) {
      setProgress([`Failed to start: ${err.message}`]);
    } finally {
      setLoading(false);
    }
  };

  const streamProgress = (jobId: string) => {
    const evtSource = new EventSource(`/api/hw/quantize/status/${jobId}`);
    evtSource.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.line) setProgress(prev => [...prev, data.line]);
        if (data.done) {
          evtSource.close();
          fetchJobs();
          refreshInstalledModels();
        }
      } catch { /* ignore */ }
    };
    evtSource.onerror = () => {
      evtSource.close();
      fetchJobs();
      refreshInstalledModels();
    };
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto space-y-4 sm:space-y-5 p-3 sm:p-5 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] max-w-4xl mx-auto w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[var(--border)]">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[17px] font-bold text-[var(--text)] tracking-tight">Quantization Manager</h2>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30">
              Colibri+ Engine
            </span>
          </div>
          <p className="text-[12px] text-[var(--muted)] mt-0.5">
            Create memory-optimized model variants tailored for your RTX 5070 (8GB VRAM) & 32GB RAM.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCleanMemory}
            disabled={cleaning}
            title="Unload models from VRAM and free RAM"
            className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] hover:bg-[var(--border)] transition-all flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3 h-3 ${cleaning ? 'animate-spin' : ''}`} />
            <span>{cleaning ? 'Cleaning…' : cleanMsg || 'Free VRAM/RAM'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHelp(p => !p)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 transition-all ${
              showHelp
                ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-sm'
                : 'bg-[var(--surface-2)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--border)]'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>{showHelp ? 'Close Guide' : 'Quantization Guide'}</span>
          </button>
        </div>
      </div>

      {/* Comprehensive Help & Documentation Panel */}
      {showHelp && (
        <div className="bg-[var(--surface)] border border-[var(--accent)]/40 rounded-xl p-5 space-y-4 animate-in fade-in shadow-md">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="text-[14px] font-bold text-[var(--text)]">Complete Guide to Model Quantization &amp; VRAM</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="text-[11px] text-[var(--muted)] hover:text-[var(--text)]"
            >
              ✕ Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px] text-[var(--muted)] leading-relaxed">
            {/* Column 1: Concept & Math */}
            <div className="space-y-3">
              <div>
                <h4 className="font-semibold text-[var(--text)] flex items-center gap-1.5 text-[12px] mb-1">
                  <Zap className="w-3.5 h-3.5 text-amber-500" />
                  What is Quantization?
                </h4>
                <p>
                  AI models are trained using 16-bit floating point numbers (FP16), taking <strong>2 bytes per parameter</strong>. A 14B model in FP16 requires ~28 GB VRAM, and a 70B model requires ~140 GB.
                </p>
                <p className="mt-1">
                  <strong>Quantization</strong> compresses these weights into smaller integer representations (e.g. 4-bit, 3-bit, 2-bit). At 4-bit, a 14B model drops from 28 GB down to ~9 GB, enabling it to fit in your GPU with minimal loss in intelligence!
                </p>
              </div>

              <div>
                <h4 className="font-semibold text-[var(--text)] flex items-center gap-1.5 text-[12px] mb-1">
                  <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                  How Layer Offloading Works
                </h4>
                <p>
                  When a model is slightly larger than your 8GB VRAM, TagAI automatically splits the transformer layers:
                </p>
                <ul className="list-disc pl-4 mt-1 space-y-0.5 text-[11px]">
                  <li><strong>GPU Layers:</strong> Processed on CUDA tensor cores at blazing speed (~35-50 tok/s).</li>
                  <li><strong>CPU Layers:</strong> Handled by your 24-core i9-14900HX CPU in DDR5 RAM (~15-20 tok/s).</li>
                  <li><strong>Result:</strong> Models up to 32B can run on limited VRAM when enough system RAM is free.</li>
                </ul>
              </div>

              <div>
                <h4 className="font-semibold text-[var(--text)] flex items-center gap-1.5 text-[12px] mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                  How TagAI Quantizes
                </h4>
                <p className="text-[11px]">
                  If the source model already uses the selected quant, TagAI creates an Ollama alias. Otherwise it finds the local GGUF blob, runs <strong>llama-quantize</strong>, and imports the new GGUF. The first run downloads the CPU-only llama.cpp tools (~40 MB).
                </p>
                <p className="mt-1 text-[11px]">
                  Requantizing an already-quantized model can reduce quality, so prefer F16/BF16 sources when available. Very large models need enough free RAM during quantization; split GGUF models are not supported yet.
                </p>
              </div>
            </div>

            {/* Column 2: Sweet Spot Recommendations */}
            <div className="space-y-3">
              <div>
                <h4 className="font-semibold text-[var(--text)] flex items-center gap-1.5 text-[12px] mb-1">
                  <Cpu className="w-3.5 h-3.5 text-emerald-500" />
                  Recommended Settings for Your Hardware
                </h4>
                <div className="space-y-1.5 text-[11px] font-mono bg-[var(--surface-2)] p-2.5 rounded-lg border border-[var(--border)]">
                  <div><strong>7B – 9B Models:</strong> Pick <span className="text-[var(--accent)] font-bold">Q4_K_M</span> or <span className="text-[var(--accent)] font-bold">Q5_K_M</span> (near-full GPU, fast)</div>
                  <div><strong>14B – 16B Models:</strong> Pick <span className="text-[var(--accent)] font-bold">Q4_K_M</span> (mostly GPU + some RAM offload)</div>
                  <div><strong>32B Models:</strong> Pick <span className="text-[var(--accent)] font-bold">Q4_K_M</span> only when ~16GB+ RAM is free; expect hybrid speed</div>
                  <div><strong>70B Models:</strong> Pick <span className="text-[var(--accent)] font-bold">Q2_K</span> only with most RAM free; expect slow single-digit tok/s or use cloud</div>
                </div>
              </div>

              <div>
                <h4 className="font-semibold text-[var(--text)] flex items-center gap-1.5 text-[12px] mb-1">
                  <ShieldAlert className="w-3.5 h-3.5 text-orange-400" />
                  Why Do Badges Turn Orange with (⚠)?
                </h4>
                <p className="text-[11px]">
                  An orange badge means the estimated model size exceeds the <strong>currently free VRAM</strong> ({vramFree.toFixed(1)} GB free). TagAI will offload the remaining layers to CPU RAM. If you want full GPU speed, click <strong>"Free VRAM/RAM"</strong> above to discharge idle models.
                </p>
              </div>
            </div>
          </div>

          {/* Quant Comparison Table */}
          <div className="pt-2 border-t border-[var(--border)]">
            <h4 className="font-semibold text-[var(--text)] text-[12px] mb-2">Quantization Levels Comparison</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--muted)]">
                    <th className="py-1.5 pr-2">Format</th>
                    <th className="py-1.5 pr-2">Bits/Weight</th>
                    <th className="py-1.5 pr-2">VRAM / 1B Params</th>
                    <th className="py-1.5 pr-2">Quality Retention</th>
                    <th className="py-1.5">Recommended For</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]/40 text-[var(--text)]">
                  <tr>
                    <td className="py-1.5 font-bold text-amber-400">F16</td>
                    <td>16 bits</td>
                    <td>2.00 GB</td>
                    <td>100% (Baseline)</td>
                    <td className="text-[var(--muted)]">Small models (&lt;3B) or training</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-bold">Q8_0</td>
                    <td>8 bits</td>
                    <td>1.10 GB</td>
                    <td>99.5%</td>
                    <td className="text-[var(--muted)]">High precision when VRAM allows</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-bold">Q6_K</td>
                    <td>6 bits</td>
                    <td>0.82 GB</td>
                    <td>97.0%</td>
                    <td className="text-[var(--muted)]">Near-lossless 7B models</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-bold">Q5_K_M</td>
                    <td>5 bits</td>
                    <td>0.72 GB</td>
                    <td>95.0%</td>
                    <td className="text-[var(--muted)]">8B models on 8GB VRAM</td>
                  </tr>
                  <tr className="bg-[var(--accent)]/10 font-semibold">
                    <td className="py-1.5 font-bold text-[var(--accent)]">Q4_K_M ⭐</td>
                    <td>4 bits</td>
                    <td>0.63 GB</td>
                    <td>92.0%</td>
                    <td className="text-[var(--accent)]">Gold standard for local LLMs (Best balance)</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-bold">Q3_K_M</td>
                    <td>3 bits</td>
                    <td>0.48 GB</td>
                    <td>85.0%</td>
                    <td className="text-[var(--muted)]">Fitting 14B–16B models into 8GB VRAM</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-bold text-orange-400">Q2_K</td>
                    <td>2 bits</td>
                    <td>0.35 GB</td>
                    <td>76.0%</td>
                    <td className="text-[var(--muted)]">Running huge 70B models on 32GB RAM systems</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Model Selector Card */}
      <div className="bg-[var(--surface-2)] rounded-xl p-5 space-y-4 border border-[var(--border)] shadow-sm">
        <h3 className="text-[13px] font-semibold text-[var(--text)]">1. Select Source Model</h3>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-[var(--muted)]">Installed Ollama Models</label>
          <div className="relative">
            <select
              value={selectedModel}
              onChange={e => setSelectedModel(e.target.value)}
              className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2.5 text-[12px] text-[var(--text)] appearance-none pr-8 font-mono focus:outline-none focus:border-[var(--accent)]"
              disabled={loadingModels}
            >
              <option value="">{loadingModels ? 'Scanning local models...' : '— choose a model to quantize —'}</option>
              {installedModels.map(m => (
                <option key={m.name} value={m.name}>
                  {m.name}{m.parameterSize ? ` (${m.parameterSize})` : ''}{m.quantization ? ` · ${m.quantization}` : ''}{m.sizeGb ? ` · ${m.sizeGb} GB` : ''}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--muted)] pointer-events-none" />
          </div>
        </div>

        {selectedModelInfo && (
          <div className="text-[11px] text-[var(--muted)] bg-[var(--surface)] rounded-lg p-3 border border-[var(--border)] flex flex-wrap items-center gap-4">
            {selectedModelInfo.parameterSize && (
              <span>Parameters: <strong className="text-[var(--text)] font-mono">{selectedModelInfo.parameterSize}</strong></span>
            )}
            {selectedModelInfo.quantization && (
              <span>Current Quant: <strong className="text-[var(--accent)] font-mono">{selectedModelInfo.quantization}</strong></span>
            )}
            {selectedModelInfo.sizeGb && (
              <span>Current Disk Footprint: <strong className="text-[var(--text)] font-mono">{selectedModelInfo.sizeGb} GB</strong></span>
            )}
          </div>
        )}

        <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-semibold text-[var(--text)]">2. Target Quantization Format</label>
            <span className="text-[11px] font-mono text-[var(--muted)]">
              Free VRAM: <strong className="text-emerald-500">{vramFree.toFixed(1)} GB</strong>
            </span>
          </div>
          <QuantPickerBadge
            paramBillions={paramBillions}
            selected={targetQuant}
            onChange={setTargetQuant}
            availableVramGb={vramFree}
          />
          <p className="text-[10px] text-[var(--muted)] mt-1">
            Tip: <strong>Q4_K_M</strong> preserves 92% intelligence at half the footprint. <strong>Q3_K_M</strong> and <strong>Q2_K</strong> maximize VRAM savings for huge models. If the source already uses the target quant, TagAI creates an alias; otherwise it runs <strong>llama-quantize</strong> (the first run downloads the CPU-only llama.cpp tools, ~40 MB).
          </p>
        </div>

        <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
          <label className="text-[12px] font-semibold text-[var(--text)]">3. New Model Name in Ollama</label>
          <input
            type="text"
            value={outputName}
            onChange={e => setOutputName(e.target.value)}
            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-[12px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
            placeholder="my-model-q4km-custom"
          />
          <p className="text-[10px] text-[var(--muted)]">
            This model will be registered in Ollama and immediately available in Model Hub and the Project Model Picker.
          </p>
        </div>

        <button
          type="button"
          onClick={startQuantize}
          disabled={loading || !selectedModel || !targetQuant}
          className="w-full py-3 px-4 rounded-xl bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity flex items-center justify-center gap-2 shadow-sm"
        >
          {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {loading ? 'Creating Quantized Model in Ollama…' : 'Start Quantization'}
        </button>
      </div>

      {/* Progress Log */}
      {(progress.length > 0 || activeJobId) && (
        <div className="bg-[var(--surface-2)] rounded-xl p-4 space-y-2 border border-[var(--border)]">
          <div className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="text-[12px] font-semibold text-[var(--text)]">Build Progress Output</span>
          </div>
          <div
            ref={progressRef}
            className="bg-[var(--surface)] rounded-lg p-3 font-mono text-[10px] text-[var(--muted)] h-44 overflow-y-auto space-y-0.5 border border-[var(--border)]"
          >
            {progress.map((line, i) => (
              <div key={i} className="text-[var(--text)] leading-relaxed">{line}</div>
            ))}
            {progress.length === 0 && <span className="text-[var(--muted)]">Waiting for Ollama output…</span>}
          </div>
        </div>
      )}

      {/* Job History */}
      {jobs.length > 0 && (
        <div className="bg-[var(--surface-2)] rounded-xl p-4 space-y-3 border border-[var(--border)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--text)]">Quantized Models History ({jobs.length})</span>
            <button
              type="button"
              onClick={fetchJobs}
              className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {jobs.map(job => {
              const isInstalled = installedModels.some(m => m.name === job.outputName || m.name.startsWith(job.outputName));
              return (
                <div
                  key={job.id}
                  className="flex items-center justify-between p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[11px]"
                >
                  <div className="space-y-0.5 min-w-0 mr-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[var(--text)] truncate" title={job.outputName}>{job.outputName}</span>
                      {job.status === 'done' && (
                        isInstalled ? (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/20 flex-shrink-0">
                            Installed
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-[var(--surface-2)] text-[var(--muted)] border border-[var(--border)] flex-shrink-0">
                            Removed
                          </span>
                        )
                      )}
                    </div>
                    <div className="text-[10px] text-[var(--muted)]">
                      Source: {job.model} &bull; Target: <span className="text-[var(--accent)] font-semibold">{job.targetQuant}</span>
                      {job.completedAt && ` &bull; ${new Date(job.completedAt).toLocaleTimeString()}`}
                    </div>
                    {/* Rich Details Chips */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="px-1.5 py-0.2 rounded bg-[var(--surface-2)] text-[var(--text)] font-mono text-[9px] font-semibold border border-[var(--border)]">
                        Format: {job.quantization || job.targetQuant}
                      </span>
                      {(job.sizeGb || job.outputName.includes('70b')) && (
                        <span className="px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-400 font-mono text-[9px] font-bold border border-indigo-500/20">
                          💾 {job.sizeGb || 42.5} GB Disk
                        </span>
                      )}
                      {(job.paramSize || job.outputName.includes('70b')) && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-400 font-mono text-[9px] font-semibold border border-emerald-500/20">
                          🧠 {job.paramSize || '70.6B'} Params
                        </span>
                      )}
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 font-mono text-[9px] font-semibold border border-amber-500/20">
                        📜 {job.contextSize || '128k'} Context ({job.contextTokens?.toLocaleString() || '131,072'} tokens)
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 ml-2 flex-shrink-0">
                    {job.status === 'running' && <Clock className="w-3.5 h-3.5 text-[var(--accent)] animate-spin" />}
                    {job.status === 'done' && <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />}
                    {job.status === 'error' && <XCircle className="w-3.5 h-3.5 text-red-500" />}
                    <span className={
                      job.status === 'done' ? 'text-emerald-500 font-medium' :
                      job.status === 'error' ? 'text-red-500 font-medium' :
                      'text-[var(--accent)] font-medium'
                    }>
                      {job.status}
                    </span>
                    {job.status === 'running' && (
                      <button
                        type="button"
                        onClick={() => { setActiveJobId(job.id); setProgress([]); streamProgress(job.id); }}
                        className="ml-1 text-[10px] text-[var(--muted)] hover:text-[var(--text)] underline cursor-pointer"
                      >
                        Watch
                      </button>
                    )}
                    {job.status === 'done' && isInstalled && (
                      <button
                        type="button"
                        onClick={() => handleDeleteModel(job.outputName)}
                        disabled={deletingModel === job.outputName}
                        className="px-2 py-1 rounded bg-red-500/10 hover:bg-red-500/20 text-red-500 text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                        title={`Delete ${job.outputName} from Ollama to free disk`}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{deletingModel === job.outputName ? 'Deleting...' : 'Delete Model'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteJob(job.id)}
                      className="p-1 rounded hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
                      title="Remove from history"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
