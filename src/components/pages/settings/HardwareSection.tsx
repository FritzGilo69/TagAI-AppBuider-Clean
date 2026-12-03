import React, { useState, useEffect, useCallback } from 'react';
import {
  Cpu, Zap, Thermometer, Layers, Settings2, Download,
  RefreshCw, Check, Info,
  Sliders, Server, Trash2, Box, HardDrive
} from 'lucide-react';
import { HardwareProfile, MemoryProfile, QuantLevel } from '../../../types';
import { HardwareMonitorCard } from '../../common/HardwareMonitorCard';
import { LayerMapSlider } from '../../common/LayerMapSlider';
import { DEFAULT_MEMORY_PROFILES } from '../../../utils/hardwareEngine';
import { ToggleSwitch } from '../../common/ToggleSwitch';

function readHwSetting<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch { return fallback; }
}
function saveHwSetting(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

type HwSubSection = 'monitor' | 'inference' | 'offload' | 'context' | 'thermal' | 'profiles' | 'advanced';

export const HardwareSection: React.FC = () => {
  const [activeTab, setActiveTab] = useState<HwSubSection>('monitor');
  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfile | null>(null);
  const [probing, setProbing] = useState(false);

  // Inference engine settings
  const [numGpu, setNumGpu] = useState<number>(() => readHwSetting('hw_num_gpu', -1));
  const [numCtx, setNumCtx] = useState<number>(() => readHwSetting('hw_num_ctx', 8192));
  const [batchSize, setBatchSize] = useState<number>(() => readHwSetting('hw_batch_size', 512));
  const [flashAttn, setFlashAttn] = useState<boolean>(() => readHwSetting('hw_flash_attn', true));
  const [mmap, setMmap] = useState<boolean>(() => readHwSetting('hw_mmap', true));
  const [numa, setNuma] = useState<boolean>(() => readHwSetting('hw_numa', false));
  const [ropeScaling, setRopeScaling] = useState<string>(() => readHwSetting('hw_rope_scaling', 'none'));

  // Offload settings
  const [gpuLayerOverride, setGpuLayerOverride] = useState<number>(() => readHwSetting('hw_gpu_layer_override', -1));

  // Context settings
  const [chunkingEnabled, setChunkingEnabled] = useState<boolean>(() => readHwSetting('hw_chunking', false));
  const [chunkSize, setChunkSize] = useState<number>(() => readHwSetting('hw_chunk_size', 2048));
  const [chunkOverlap, setChunkOverlap] = useState<number>(() => readHwSetting('hw_chunk_overlap', 128));
  const [kvCachePrec, setKvCachePrec] = useState<string>(() => readHwSetting('hw_kv_cache_prec', 'F16'));

  // Thermal settings
  const [thermalTarget, setThermalTarget] = useState<string>(() => readHwSetting('hw_thermal_target', 'balanced'));
  const [tempThreshold, setTempThreshold] = useState<number>(() => readHwSetting('hw_temp_threshold', 80));
  const [autoThrottle, setAutoThrottle] = useState<boolean>(() => readHwSetting('hw_auto_throttle', true));
  const [throttleAction, setThrottleAction] = useState<string>(() => readHwSetting('hw_throttle_action', 'reduce-layers'));

  // CPU threads
  const [numThreads, setNumThreads] = useState<number>(() => readHwSetting('hw_num_threads', -1));

  // Seed
  const [seed, setSeed] = useState<number>(() => readHwSetting('hw_seed', -1));

  // Raw modelfile params (Advanced tab)
  const [rawModelfileParams, setRawModelfileParams] = useState<string>(() => readHwSetting('hw_raw_modelfile_params', ''));

  // Cloud fallback
  const [cloudFallback, setCloudFallback] = useState<string>(() => readHwSetting('hw_cloud_fallback', 'ask'));

  // Auto-route setting (preserves setting, strictly disabled by default unless manually enabled)
  const [autoRoute, setAutoRoute] = useState<boolean>(() => readHwSetting('tagai_auto_route', false));

  // Avoid locking memory setting
  const [avoidMemoryLock, setAvoidMemoryLock] = useState<boolean>(() => readHwSetting('tagai_avoid_memory_lock', true));

  // Ollama Keep-Alive setting (default 5m for fast follow-ups without locking indefinitely)
  const [keepAlive, setKeepAlive] = useState<string>(() => readHwSetting('tagai_ollama_keep_alive', '5m'));

  // Memory cleaning state
  const [cleaningMemory, setCleaningMemory] = useState(false);
  const [cleanStatus, setCleanStatus] = useState<string | null>(null);

  const handleCleanMemory = async () => {
    setCleaningMemory(true);
    setCleanStatus(null);
    try {
      const res = await fetch('/api/hw/memory/clean', { method: 'POST' });
      if (res.ok) {
        setCleanStatus('AI memory unlocked and VRAM cleared successfully.');
        probeHardware();
        fetchOllamaSession();
      } else {
        setCleanStatus('Memory clean requested.');
      }
    } catch {
      setCleanStatus('Failed to clean memory.');
    } finally {
      setCleaningMemory(false);
      setTimeout(() => setCleanStatus(null), 3500);
    }
  };

  // Profiles
  const [memoryProfiles] = useState<MemoryProfile[]>(() => {
    const saved = readHwSetting<MemoryProfile[] | null>('hw_user_profiles', null);
    return saved || DEFAULT_MEMORY_PROFILES;
  });
  const [activeProfileId, setActiveProfileId] = useState<string>(() => readHwSetting('hw_active_profile', 'balanced'));

  // Session inspector state
  const [ollamaSessionData, setOllamaSessionData] = useState<{
    loadedModels: Array<{ name: string; size?: number; expires_at?: string; size_vram?: number }>;
    installedModels: Array<{ name: string; parameterSize?: string; quantization?: string; sizeGb?: number }>;
    endpoint?: string;
  } | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [unloadMsg, setUnloadMsg] = useState<string | null>(null);

  // Saved state
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const save = useCallback((key: string, value: unknown) => {
    saveHwSetting(key, value);
    setSavedKey(key);
    setTimeout(() => setSavedKey(null), 1500);
  }, []);

  const probeHardware = useCallback(async () => {
    setProbing(true);
    try {
      const res = await fetch('/api/hw/probe');
      if (res.ok) setHardwareProfile(await res.json());
    } catch { /* silent */ }
    finally { setProbing(false); }
  }, []);

  const fetchOllamaSession = async () => {
    setLoadingSession(true);
    setUnloadMsg(null);
    try {
      const res = await fetch('/api/hw/ollama/session');
      if (res.ok) {
        setOllamaSessionData(await res.json());
      }
    } catch { /* silent */ }
    finally { setLoadingSession(false); }
  };

  const handleUnloadModel = async (modelName: string) => {
    try {
      const res = await fetch('/api/hw/ollama/unload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName }),
      });
      if (res.ok) {
        setUnloadMsg(`Unloaded ${modelName} from VRAM`);
        fetchOllamaSession();
      }
    } catch { /* silent */ }
  };

  useEffect(() => { probeHardware(); }, [probeHardware]);

  const applyProfile = (profile: MemoryProfile) => {
    setActiveProfileId(profile.id);
    saveHwSetting('hw_active_profile', profile.id);
    setNumCtx(profile.contextTokens);
    saveHwSetting('hw_num_ctx', profile.contextTokens);
    setGpuLayerOverride(profile.gpuLayersOverride);
    saveHwSetting('hw_gpu_layer_override', profile.gpuLayersOverride);
    // This is a preferred quant for model selection/estimation only. Ollama
    // cannot change an installed model's on-disk quantization at request time.
    saveHwSetting('hw_quant_level', profile.quantLevel);
    setChunkingEnabled(profile.chunking);
    saveHwSetting('hw_chunking', profile.chunking);
    setFlashAttn(profile.flashAttention);
    saveHwSetting('hw_flash_attn', profile.flashAttention);
    setThermalTarget(profile.thermalTarget);
    saveHwSetting('hw_thermal_target', profile.thermalTarget);
    setCloudFallback(profile.cloudFallback);
    saveHwSetting('hw_cloud_fallback', profile.cloudFallback);
  };

  const tabs: { id: HwSubSection; label: string; icon: React.ReactNode }[] = [
    { id: 'monitor', label: 'Monitor', icon: <Zap className="w-3.5 h-3.5" /> },
    { id: 'inference', label: 'Inference', icon: <Server className="w-3.5 h-3.5" /> },
    { id: 'offload', label: 'Offload', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'context', label: 'Context', icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'thermal', label: 'Thermal', icon: <Thermometer className="w-3.5 h-3.5" /> },
    { id: 'profiles', label: 'Profiles', icon: <Download className="w-3.5 h-3.5" /> },
    { id: 'advanced', label: 'Advanced', icon: <Settings2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="flex flex-col h-full">
      {/* Sub-nav */}
      <div className="flex gap-1 flex-wrap mb-4 pb-3 border-b border-[var(--border)]">
        {tabs.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors
              ${activeTab === t.id
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--border)]'
              }`}
          >
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto space-y-4 pr-1">

        {/* ── Monitor ── */}
        {activeTab === 'monitor' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--text)]">Live Hardware Monitor</h3>
                <p className="text-[11px] text-[var(--muted)] mt-0.5">Real-time GPU, VRAM, CPU and thermal readings</p>
              </div>
              <button
                type="button"
                onClick={probeHardware}
                disabled={probing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-2)] text-[11px] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
              >
                <RefreshCw className={`w-3 h-3 ${probing ? 'animate-spin' : ''}`} />
                Re-probe
              </button>
            </div>
            <HardwareMonitorCard className="w-full" pollIntervalMs={2000} />
            {hardwareProfile && (
              <div className="bg-[var(--surface-2)] rounded-xl p-4 space-y-2 text-[11px]">
                <div className="font-semibold text-[var(--text)] mb-2">Hardware Profile</div>
                {[
                  ['CPU', `${hardwareProfile.cpuName} (${hardwareProfile.cpuCores} cores)`],
                  ['RAM', `${hardwareProfile.ramTotalGb} GB total / ${hardwareProfile.ramFreeGb} GB free`],
                  ['GPU', hardwareProfile.gpuName || 'Not detected'],
                  ['VRAM', hardwareProfile.vramTotalGb > 0 ? `${hardwareProfile.vramTotalGb} GB total / ${hardwareProfile.vramFreeGb} GB free` : 'N/A'],
                  ['CUDA', hardwareProfile.cudaVersion || 'Not available'],
                  ['OS', hardwareProfile.osName],
                ].map(([label, val]) => (
                  <div key={label} className="flex items-start gap-2">
                    <span className="text-[var(--muted)] w-12 flex-shrink-0">{label}</span>
                    <span className="text-[var(--text)] font-mono">{val}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Inference Engine ── */}
        {activeTab === 'inference' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Inference Engine Controls</h3>

            {/* GPU Layers */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">GPU Layers (num_gpu)</label>
              <p className="text-[11px] text-[var(--muted)]">-1 = all layers on GPU. Set to 0 for CPU-only inference.</p>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={-1} max={80} value={numGpu}
                  onChange={e => { const v = Number(e.target.value); setNumGpu(v); save('hw_num_gpu', v); }}
                  className="flex-1 h-1.5 accent-[var(--accent)]"
                />
                <span className="font-mono text-[12px] w-12 text-right text-[var(--text)]">
                  {numGpu === -1 ? 'Auto' : numGpu}
                </span>
              </div>
            </div>

            {/* Flash Attention */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-[var(--text)]">Flash Attention</div>
                <div className="text-[11px] text-[var(--muted)]">Reduces KV cache VRAM by ~30%. Recommended.</div>
              </div>
              <ToggleSwitch checked={flashAttn} onChange={v => { setFlashAttn(v); save('hw_flash_attn', v); }} />
            </div>

            {/* Mmap */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-[var(--text)]">Memory-mapped weights (mmap)</div>
                <div className="text-[11px] text-[var(--muted)]">Faster initial load, OS handles paging.</div>
              </div>
              <ToggleSwitch checked={mmap} onChange={v => { setMmap(v); save('hw_mmap', v); }} />
            </div>

            {/* NUMA */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-[var(--text)]">NUMA Awareness</div>
                <div className="text-[11px] text-[var(--muted)]">For multi-socket CPUs. Usually leave off.</div>
              </div>
              <ToggleSwitch checked={numa} onChange={v => { setNuma(v); save('hw_numa', v); }} />
            </div>

            {/* Rope Scaling */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">RoPE Scaling</label>
              <p className="text-[11px] text-[var(--muted)]">Extends context window cheaply. "Dynamic" is safest.</p>
              <select
                value={ropeScaling}
                onChange={e => { setRopeScaling(e.target.value); save('hw_rope_scaling', e.target.value); }}
                className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2 text-[12px] text-[var(--text)]"
              >
                <option value="none">None (default)</option>
                <option value="linear">Linear</option>
                <option value="dynamic">Dynamic (recommended for long context)</option>
                <option value="yarn">YaRN</option>
              </select>
            </div>

            {/* Batch Size */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Batch Size</label>
              <p className="text-[11px] text-[var(--muted)]">Lower = less VRAM per step. Higher = faster throughput.</p>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={1} max={512} step={1} value={batchSize}
                  onChange={e => { const v = Number(e.target.value); setBatchSize(v); save('hw_batch_size', v); }}
                  className="flex-1 h-1.5 accent-[var(--accent)]"
                />
                <span className="font-mono text-[12px] w-12 text-right text-[var(--text)]">{batchSize}</span>
              </div>
            </div>

            {/* CPU Threads */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">CPU Threads (num_thread)</label>
              <p className="text-[11px] text-[var(--muted)]">
                -1 = auto (Ollama picks optimal). Set for CPU-only or layer-offload mode.
                Max: {hardwareProfile?.cpuThreads ?? 32}
              </p>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={-1} max={hardwareProfile?.cpuThreads ?? 32} step={1} value={numThreads}
                  onChange={e => { const v = Number(e.target.value); setNumThreads(v); save('hw_num_threads', v); }}
                  className="flex-1 h-1.5 accent-[var(--accent)]"
                />
                <span className="font-mono text-[12px] w-12 text-right text-[var(--text)]">
                  {numThreads === -1 ? 'Auto' : numThreads}
                </span>
              </div>
            </div>

            {/* Cloud Fallback */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Cloud Fallback</label>
              <p className="text-[11px] text-[var(--muted)]">What to do when model is too large for local hardware.</p>
              <div className="flex gap-2">
                {(['auto', 'ask', 'never'] as const).map(opt => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => { setCloudFallback(opt); save('hw_cloud_fallback', opt); }}
                    className={`flex-1 py-2 px-3 rounded-lg text-[11px] font-medium border transition-colors
                      ${cloudFallback === opt
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                  >
                    {opt === 'auto' ? '🤖 Auto' : opt === 'ask' ? '❓ Ask Me' : '🚫 Never'}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-[var(--muted)] mt-1">
                {cloudFallback === 'auto' && 'Automatic cloud routing is not implemented yet. TagAI will stop with a memory warning and will not silently send data to a remote provider.'}
                {cloudFallback === 'ask' && 'If local memory is insufficient, TagAI will stop and ask you to choose a remote model explicitly. No provider is switched automatically.'}
                {cloudFallback === 'never' && 'TagAI will never use a remote provider. If memory is insufficient, choose a smaller local model or reduce context.'}
              </p>
            </div>

            {/* Auto-Route & Model Fallback Setting */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[var(--text)]">Auto-Route & Model Fallback</div>
                  <div className="text-[11px] text-[var(--muted)]">
                    When disabled (recommended), TagAI stays strictly on your selected model and will never auto-route to another AI model.
                  </div>
                </div>
                <ToggleSwitch
                  checked={autoRoute}
                  onChange={(val) => {
                    setAutoRoute(val);
                    save('tagai_auto_route', val);
                  }}
                />
              </div>
              <p className="text-[10px] text-[var(--muted)]">
                {autoRoute
                  ? '⚠️ Auto-routing enabled: If your chosen model fails or times out, TagAI will fall back to other installed models.'
                  : '🔒 Locked: Auto-route disabled. TagAI strictly queries only your selected model and preserves this setting across sessions.'}
              </p>
            </div>

            {/* Avoid Locking Memory Setting */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[var(--text)]">Avoid Locking Memory</div>
                  <div className="text-[11px] text-[var(--muted)]">
                    Automatically unload conflicting models before running new prompts to prevent memory deadlocks.
                  </div>
                </div>
                <ToggleSwitch
                  checked={avoidMemoryLock}
                  onChange={(val) => {
                    setAvoidMemoryLock(val);
                    save('tagai_avoid_memory_lock', val);
                  }}
                />
              </div>
            </div>

            {/* VRAM Keep-Alive & Cleaner */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[var(--text)]">VRAM Keep-Alive Duration</div>
                  <div className="text-[11px] text-[var(--muted)]">How long the model stays loaded in VRAM for fast subsequent prompt replies.</div>
                </div>
                <select
                  value={keepAlive}
                  onChange={(e) => {
                    setKeepAlive(e.target.value);
                    save('tagai_ollama_keep_alive', e.target.value);
                  }}
                  className="bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-2 py-1 text-[11px] text-[var(--text)]"
                >
                  <option value="0">0 (Immediate unload)</option>
                  <option value="2m">2 minutes</option>
                  <option value="5m">5 minutes (Recommended)</option>
                  <option value="15m">15 minutes</option>
                  <option value="60m">60 minutes</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCleanMemory}
                  disabled={cleaningMemory}
                  className="px-3 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-3)] border border-[var(--border)] text-[11px] font-medium text-[var(--text)] flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cleaningMemory ? 'animate-spin' : ''}`} />
                  {cleaningMemory ? 'Freeing VRAM & RAM…' : 'Free AI Memory & VRAM Now'}
                </button>
                {cleanStatus && (
                  <span className="text-[11px] text-[var(--success)] flex items-center gap-1">
                    <Check className="w-3 h-3" /> {cleanStatus}
                  </span>
                )}
              </div>
            </div>

            {savedKey && <div className="text-[11px] text-[var(--success)] flex items-center gap-1"><Check className="w-3 h-3" /> Saved</div>}
          </div>
        )}

        {/* ── Offload ── */}
        {activeTab === 'offload' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Memory & Layer Offload Planner</h3>
            <p className="text-[11px] text-[var(--muted)]">
              Control how many transformer layers run on the GPU vs CPU RAM. GPU layers are fast; CPU layers are slow but allow huge models to load.
            </p>
            {hardwareProfile ? (
              <LayerMapSlider
                totalLayers={48}
                gpuLayers={gpuLayerOverride === -1 ? 48 : gpuLayerOverride}
                onGpuLayersChange={v => { setGpuLayerOverride(v); save('hw_gpu_layer_override', v); }}
                paramSize="14B"
                quant="Q4_K_M"
                hardwareProfile={hardwareProfile}
              />
            ) : (
              <div className="text-[11px] text-[var(--muted)] flex items-center gap-2">
                <RefreshCw className="w-3 h-3 animate-spin" /> Loading hardware profile…
              </div>
            )}
            <div className="bg-[var(--surface-2)] rounded-lg p-3 text-[11px] text-[var(--muted)] space-y-1">
              <div className="flex items-start gap-2">
                <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-[var(--accent)]" />
                <span>The layer map above uses example values (14B Q4_K_M). The actual layer count and VRAM usage will reflect the selected model when you run it via Ollama.</span>
              </div>
            </div>
          </div>
        )}

        {/* ── Context ── */}
        {activeTab === 'context' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Context Window & Chunking</h3>

            {/* Max Context */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Max Context Tokens</label>
              <p className="text-[11px] text-[var(--muted)]">Larger context uses more VRAM. Use chunking for huge contexts on small GPUs.</p>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={512} max={131072} step={512} value={numCtx}
                  onChange={e => { const v = Number(e.target.value); setNumCtx(v); save('hw_num_ctx', v); }}
                  className="flex-1 h-1.5 accent-[var(--accent)]"
                />
                <span className="font-mono text-[12px] w-16 text-right text-[var(--text)]">
                  {numCtx >= 1024 ? `${(numCtx / 1024).toFixed(0)}k` : numCtx}
                </span>
              </div>
            </div>

            {/* Chunking */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-[var(--text)]">Sliding Window Chunking</div>
                <div className="text-[11px] text-[var(--muted)]">Splits long prompts into overlapping chunks. Saves VRAM.</div>
              </div>
              <ToggleSwitch checked={chunkingEnabled} onChange={v => { setChunkingEnabled(v); save('hw_chunking', v); }} />
            </div>

            {chunkingEnabled && (
              <>
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[var(--text)]">Chunk Size (tokens)</label>
                  <div className="flex items-center gap-3">
                    <input type="range" min={512} max={8192} step={128} value={chunkSize}
                      onChange={e => { const v = Number(e.target.value); setChunkSize(v); save('hw_chunk_size', v); }}
                      className="flex-1 h-1.5 accent-[var(--accent)]"
                    />
                    <span className="font-mono text-[12px] w-12 text-right text-[var(--text)]">{chunkSize}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[var(--text)]">Chunk Overlap (tokens)</label>
                  <div className="flex items-center gap-3">
                    <input type="range" min={0} max={512} step={16} value={chunkOverlap}
                      onChange={e => { const v = Number(e.target.value); setChunkOverlap(v); save('hw_chunk_overlap', v); }}
                      className="flex-1 h-1.5 accent-[var(--accent)]"
                    />
                    <span className="font-mono text-[12px] w-10 text-right text-[var(--text)]">{chunkOverlap}</span>
                  </div>
                </div>
              </>
            )}

            {/* KV Cache Precision */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">KV Cache Precision</label>
              <p className="text-[11px] text-[var(--muted)]">Q8/Q4 saves VRAM at a small quality cost.</p>
              <select
                value={kvCachePrec}
                onChange={e => { setKvCachePrec(e.target.value); save('hw_kv_cache_prec', e.target.value); }}
                className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2 text-[12px] text-[var(--text)]"
              >
                <option value="F16">F16 (default, full quality)</option>
                <option value="Q8">Q8 (saves ~30% KV VRAM)</option>
                <option value="Q4">Q4 (saves ~50% KV VRAM, some quality loss)</option>
              </select>
            </div>

            {/* Seed */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Seed</label>
              <p className="text-[11px] text-[var(--muted)]">
                -1 = random each time. Set a fixed value for reproducible outputs.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number" min={-1} max={2147483647} value={seed}
                  onChange={e => { const v = Number(e.target.value); setSeed(v); save('hw_seed', v); }}
                  className="w-36 bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-[12px] text-[var(--text)] font-mono"
                />
                <button
                  type="button"
                  onClick={() => { setSeed(-1); save('hw_seed', -1); }}
                  className="px-3 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[11px] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                >
                  Reset to random
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Thermal ── */}
        {activeTab === 'thermal' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Thermal Management</h3>

            {/* Target */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Thermal Target</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'performance', label: '🏎 Performance', desc: 'Max speed, may run hot' },
                  { id: 'balanced', label: '⚖️ Balanced', desc: 'Good speed, moderate temp' },
                  { id: 'quiet', label: '🤫 Quiet', desc: 'Slower but cooler, less fan' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => { setThermalTarget(opt.id); save('hw_thermal_target', opt.id); }}
                    className={`p-3 rounded-xl border text-left transition-colors
                      ${thermalTarget === opt.id
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                        : 'border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--accent)]/40'
                      }`}
                  >
                    <div className="text-[12px] font-semibold text-[var(--text)]">{opt.label}</div>
                    <div className="text-[10px] text-[var(--muted)] mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Warning Threshold */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">Warning Temperature</label>
              <div className="flex items-center gap-3">
                <input
                  type="range" min={70} max={95} value={tempThreshold}
                  onChange={e => { const v = Number(e.target.value); setTempThreshold(v); save('hw_temp_threshold', v); }}
                  className="flex-1 h-1.5 accent-[var(--accent)]"
                />
                <span className="font-mono text-[12px] w-12 text-right text-[var(--text)]">{tempThreshold}°C</span>
              </div>
            </div>

            {/* Auto-throttle */}
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-[var(--text)]">Auto-Throttle on Overtemp</div>
                <div className="text-[11px] text-[var(--muted)]">Automatically reduce load when temperature exceeds threshold.</div>
              </div>
              <ToggleSwitch checked={autoThrottle} onChange={v => { setAutoThrottle(v); save('hw_auto_throttle', v); }} />
            </div>

            {autoThrottle && (
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[var(--text)]">Throttle Action</label>
                <select
                  value={throttleAction}
                  onChange={e => { setThrottleAction(e.target.value); save('hw_throttle_action', e.target.value); }}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2 text-[12px] text-[var(--text)]"
                >
                  <option value="reduce-layers">Reduce GPU layers (move to CPU)</option>
                  <option value="reduce-batch">Reduce batch size</option>
                  <option value="pause">Pause inference</option>
                </select>
              </div>
            )}
          </div>
        )}

        {/* ── Profiles ── */}
        {activeTab === 'profiles' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Memory Profiles</h3>
            <p className="text-[11px] text-[var(--muted)]">Pre-configured hardware profiles. Click to apply all settings at once.</p>
            <div className="space-y-2">
              {memoryProfiles.map(profile => (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => applyProfile(profile)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors
                    ${activeProfileId === profile.id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                      : 'border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--accent)]/40'
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text)]">{profile.label}</span>
                    {activeProfileId === profile.id && (
                      <Check className="w-4 h-4 text-[var(--accent)]" />
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {[
                      profile.quantLevel,
                      profile.gpuLayersOverride === -1 ? 'Auto GPU layers' : profile.gpuLayersOverride === 0 ? 'CPU only' : `${profile.gpuLayersOverride} GPU layers`,
                      `${profile.contextTokens >= 1024 ? (profile.contextTokens / 1024).toFixed(0) + 'k' : profile.contextTokens} ctx`,
                      profile.chunking ? 'Chunking ON' : null,
                      profile.flashAttention ? 'Flash Attn' : null,
                      `Cloud: ${profile.cloudFallback}`,
                    ].filter(Boolean).map(tag => (
                      <span key={tag} className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)]">
                        {tag}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── Advanced ── */}
        {activeTab === 'advanced' && (
          <div className="space-y-4">
            <h3 className="text-[13px] font-semibold text-[var(--text)]">Advanced &amp; Debug</h3>

            {/* Raw Modelfile Params Editor */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5">
                <Box className="w-3.5 h-3.5 text-[var(--accent)]" />
                Raw Modelfile Parameters
              </label>
              <p className="text-[11px] text-[var(--muted)]">Extra flags injected when configuring a model (one per line).</p>
              <textarea
                value={rawModelfileParams}
                onChange={e => { setRawModelfileParams(e.target.value); save('hw_raw_modelfile_params', e.target.value); }}
                rows={4}
                placeholder={'PARAMETER stop "<|im_end|>"\nPARAMETER repeat_penalty 1.1\nPARAMETER top_k 40'}
                className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2 text-[11px] font-mono text-[var(--text)] resize-none focus:outline-none focus:border-[var(--accent)]/50"
              />
            </div>

            {/* VRAM Allocation Breakdown */}
            {hardwareProfile && (
              <div className="space-y-1.5">
                <div className="text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
                  VRAM Allocation Breakdown
                </div>
                <div className="bg-[var(--surface-2)] rounded-lg p-3 text-[10px] font-mono space-y-1.5 border border-[var(--border)]">
                  {([
                    ['GPU', hardwareProfile.gpuName || 'Not detected'],
                    ['VRAM Total', `${hardwareProfile.vramTotalGb} GB`],
                    ['VRAM Free', `${hardwareProfile.vramFreeGb} GB`],
                    ['VRAM Used', `${(hardwareProfile.vramTotalGb - hardwareProfile.vramFreeGb).toFixed(2)} GB`],
                    ['Flash Attn', flashAttn ? 'ON (~30% KV savings)' : 'Off'],
                    ['KV Precision', kvCachePrec],
                    ['GPU layers', numGpu === -1 ? 'Auto' : numGpu === 0 ? 'CPU only' : `${numGpu} layers`],
                    ['CPU threads', numThreads === -1 ? 'Auto' : `${numThreads}`],
                    ['Context', numCtx >= 1024 ? `${(numCtx / 1024).toFixed(0)}k tokens` : `${numCtx} tokens`],
                    ['Seed', seed === -1 ? 'Random' : String(seed)],
                    ['CUDA', hardwareProfile.cudaVersion || 'N/A'],
                  ] as [string, string][]).map(([label, val]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <span className="text-[var(--muted)]">{label}</span>
                      <span className="text-[var(--text)] text-right">{val}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  setUnloadMsg('Unloading all models...');
                  try {
                    const r = await fetch('/api/hw/ollama/session');
                    const d = r.ok ? await r.json() : null;
                    const models: Array<{ name: string }> = d?.loadedModels || [];
                    for (const m of models) {
                      await fetch('/api/hw/ollama/unload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.name }) });
                    }
                    setUnloadMsg(models.length > 0 ? `Unloaded ${models.length} model(s) from VRAM` : 'VRAM already clear');
                  } catch { setUnloadMsg('Failed to unload'); }
                }}
                className="py-2 px-3 rounded-lg bg-orange-500/10 border border-orange-500/30 text-[11px] text-orange-400 hover:bg-orange-500/20 transition-colors flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3 h-3" />
                Force GC VRAM
              </button>
              <button
                type="button"
                onClick={async () => {
                  setUnloadMsg('Restarting engine...');
                  try {
                    const r = await fetch('/api/hw/ollama/session');
                    const d = r.ok ? await r.json() : null;
                    const models: Array<{ name: string }> = d?.loadedModels || [];
                    for (const m of models) {
                      await fetch('/api/hw/ollama/unload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.name }) });
                    }
                    await new Promise(resolve => setTimeout(resolve, 1200));
                    await probeHardware();
                    setUnloadMsg('Engine restarted — VRAM cleared and hardware re-probed');
                  } catch { setUnloadMsg('Restart failed'); }
                }}
                className="py-2 px-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:border-[var(--accent)]/30 transition-colors flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3 h-3" />
                Restart Engine
              </button>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                onClick={fetchOllamaSession}
                disabled={loadingSession}
                className="w-full py-2.5 px-4 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] hover:bg-[var(--border)] transition-colors text-left flex items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  <Box className="w-4 h-4 text-[var(--accent)]" />
                  <span>Inspect Ollama Active &amp; Installed Models</span>
                </span>
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSession ? 'animate-spin' : ''}`} />
              </button>

              {unloadMsg && (
                <div className="text-[11px] p-2 rounded-lg bg-[var(--accent)]/10 text-[var(--accent)] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  <span>{unloadMsg}</span>
                </div>
              )}

              {ollamaSessionData && (
                <div className="bg-[var(--surface-2)] rounded-xl p-4 space-y-3 border border-[var(--border)] animate-in fade-in">
                  {/* Loaded Models */}
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      <span>Active in VRAM / Memory</span>
                    </div>
                    {ollamaSessionData.loadedModels.length === 0 ? (
                      <p className="text-[11px] text-[var(--muted)] bg-[var(--surface)] p-2.5 rounded-lg border border-[var(--border)]">
                        No model is currently cached in VRAM. (Ollama dynamically loads models on your first request and frees memory after idle timeout).
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {ollamaSessionData.loadedModels.map((m) => (
                          <div key={m.name} className="flex items-center justify-between p-2 rounded-lg bg-[var(--surface)] text-[11px]">
                            <span className="font-mono font-medium text-[var(--text)]">{m.name}</span>
                            <div className="flex items-center gap-2">
                              {m.size_vram && (
                                <span className="font-mono text-[var(--accent)]">
                                  {(m.size_vram / 1e9).toFixed(1)} GB VRAM
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleUnloadModel(m.name)}
                                className="px-2 py-0.5 rounded bg-[var(--danger)]/15 text-[var(--danger)] hover:bg-[var(--danger)]/25 transition-colors flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Unload</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Installed Models */}
                  <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                    <div className="text-[12px] font-semibold text-[var(--text)] flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>Installed on Disk ({ollamaSessionData.installedModels.length} models)</span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto">
                      {ollamaSessionData.installedModels.map((m) => (
                        <div key={m.name} className="p-2 rounded-lg bg-[var(--surface)] text-[11px] space-y-0.5 border border-[var(--border)]/50">
                          <div className="font-mono font-semibold text-[var(--text)] truncate">{m.name}</div>
                          <div className="text-[10px] text-[var(--muted)] flex items-center gap-1.5">
                            {m.parameterSize && <span>{m.parameterSize}</span>}
                            {m.quantization && <span>&bull; {m.quantization}</span>}
                            {m.sizeGb && <span>&bull; {m.sizeGb} GB</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={probeHardware}
                className="w-full py-2.5 px-4 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] hover:bg-[var(--border)] transition-colors text-left flex items-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
                Re-probe hardware (nvidia-smi)
              </button>
              {hardwareProfile && (
                <div className="bg-[var(--surface-2)] rounded-lg p-3 font-mono text-[10px] text-[var(--muted)] whitespace-pre-wrap max-h-48 overflow-y-auto">
                  {JSON.stringify(hardwareProfile, null, 2)}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};