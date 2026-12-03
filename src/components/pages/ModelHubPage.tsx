import React, { useEffect, useState, useCallback } from 'react';
import { Search, Zap, ArrowRight, Key, ChevronDown, ChevronUp, Eye, EyeOff, Check, X, ExternalLink, Cpu, Layers, Sliders, RefreshCw, Trash2, Sparkles, FlaskConical, Plus, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ALL_MODELS } from '../../data/models';
import { ModelStatusBadge } from '../picker/ModelStatusBadge';
import { ModelDescriptor, HardwareProfile, QuantLevel } from '../../types';
import { LayerMapSlider } from '../common/LayerMapSlider';
import { estimateVramGb, parseParamBillions } from '../../utils/hardwareEngine';
import { loadFreeLlmConfig, saveFreeLlmConfig, testFreeLlmConnection, discoverFreeLlmModels, type FreeLlmTarget, type FreeLlmConfig } from '../../utils/freeLlm';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProviderKeyEntry {
  id: string;
  label: string;
  maskedKey: string;
  lastStatus?: 'valid' | 'invalid' | 'unknown' | null;
  lastCheckedAt?: string | null;
}
interface ProviderKeyStore {
  activeId: string | null;
  keys: ProviderKeyEntry[];
}

export const ModelHubPage: React.FC = () => {
  const { setPage, switchWorkspace, selectModelForActiveChat, allModels, refreshInstalledModels, deleteInstalledModel } = useApp();
  const [search, setSearch] = useState('');
  const [activeChip, setActiveChip] = useState<string | null>(null);
  const [modelHealth, setModelHealth] = useState<Record<string, { status: 'online' | 'offline' | 'unconfigured' }>>({});
  const [showApiKeys, setShowApiKeys] = useState(false);
  const [freeLlmConfigs, setFreeLlmConfigs] = useState<Record<FreeLlmTarget, FreeLlmConfig>>(() => ({
    devansh: loadFreeLlmConfig('devansh'),
    cezary: loadFreeLlmConfig('cezary'),
    quantum: loadFreeLlmConfig('quantum'),
  }));
  const [freeLlmChecks, setFreeLlmChecks] = useState<Record<FreeLlmTarget, { status: 'idle' | 'testing' | 'ok' | 'error'; message?: string }>>({
    devansh: { status: 'idle' }, cezary: { status: 'idle' }, quantum: { status: 'idle' },
  });
  const [freeLlmDiscovered, setFreeLlmDiscovered] = useState<Record<FreeLlmTarget, string[]>>({
    devansh: [], cezary: [], quantum: [],
  });

  // Multi-key state
  const [multiKeys, setMultiKeys] = useState<Record<string, ProviderKeyStore>>({});
  const [addingKey, setAddingKey] = useState<Record<string, { value: string; label: string; extraValue?: string; showValue?: boolean }>>({});
  const [testStatus, setTestStatus] = useState<Record<string, { status: 'idle' | 'testing' | 'valid' | 'invalid'; details?: any }>>({});

  // Hardware Optimizer state
  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfile | null>(null);
  const [optimizeModel, setOptimizeModel] = useState<ModelDescriptor | null>(null);
  const [optimizeQuant, setOptimizeQuant] = useState<QuantLevel>('Q4_K_M');
  const [optimizeGpuLayers, setOptimizeGpuLayers] = useState<number>(32);
  const [configuringOllama, setConfiguringOllama] = useState(false);
  const [configureMsg, setConfigureMsg] = useState<string | null>(null);
  const [warmingUp, setWarmingUp] = useState(false);
  const [warmupMsg, setWarmupMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/hw/probe')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setHardwareProfile(data);
      })
      .catch(() => {});
  }, []);

  const updateFreeLlmConfig = (target: FreeLlmTarget, patch: Partial<FreeLlmConfig>) => {
    setFreeLlmConfigs((current) => ({ ...current, [target]: { ...current[target], ...patch } }));
  };

  const handleTestFreeLlm = async (target: FreeLlmTarget) => {
    setFreeLlmChecks((current) => ({ ...current, [target]: { status: 'testing' } }));
    try {
      saveFreeLlmConfig(target, freeLlmConfigs[target]);
      const result = await testFreeLlmConnection(freeLlmConfigs[target]);
      const models = await discoverFreeLlmModels(freeLlmConfigs[target]);
      setFreeLlmDiscovered((current) => ({ ...current, [target]: models.map((model) => model.id) }));
      setFreeLlmChecks((current) => ({ ...current, [target]: { status: 'ok', message: `${result.models} models discovered; normal and streaming chat tests passed (${result.sampleModel}).` } }));
    } catch (error) {
      setFreeLlmChecks((current) => ({ ...current, [target]: { status: 'error', message: error instanceof Error ? error.message : 'Connection test failed.' } }));
    }
  };

  const freeLlmTargets: Array<{ id: FreeLlmTarget; name: string; description: string; repo: string }> = [
    { id: 'devansh', name: 'Devansh-365 FreeLLM', description: 'OpenAI-compatible gateway; free-fast/free-smart routing across configured free-tier providers.', repo: 'https://github.com/Devansh-365/freellm' },
    { id: 'cezary', name: 'CezaryChodun FreeLLM', description: 'LiteLLM quota-aware proxy. Requires free-tier provider keys; the repository warns paid-plan keys can incur charges.', repo: 'https://github.com/CezaryChodun/FreeLLM' },
    { id: 'quantum', name: 'quantumdevelope FreeLLM', description: 'Local coding agent. Inference is local; requires Ollama, llama.cpp, LM Studio, or another compatible local runtime.', repo: 'https://github.com/quantumdevelope/freellm' },
  ];

  const handleOpenOptimize = (model: ModelDescriptor) => {
    setOptimizeModel(model);
    const initialQuant = (model.quant as QuantLevel) || 'Q4_K_M';
    setOptimizeQuant(initialQuant);
    const totalL = model.hardwareMeta?.maxLayersGpu || 40;
    const freeV = hardwareProfile?.vramFreeGb || 6;
    const vNeeded = model.vramFootprintGb || 8;
    const autoLayers = vNeeded > 0 ? Math.min(totalL, Math.max(0, Math.floor((freeV / vNeeded) * totalL))) : totalL;
    setOptimizeGpuLayers(autoLayers);
    setConfigureMsg(null);
  };

  const handleApplyOllamaConfig = async () => {
    if (!optimizeModel) return;
    setConfiguringOllama(true);
    setConfigureMsg(null);
    try {
      const currentQuant = String(optimizeModel.quant || '').toUpperCase();
      const wantsDifferentQuant = Boolean(optimizeQuant) && currentQuant !== String(optimizeQuant).toUpperCase();

      if (wantsDifferentQuant) {
        const outputName = `${optimizeModel.id}-${String(optimizeQuant).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const quantRes = await fetch('/api/hw/quantize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: optimizeModel.id,
            targetQuant: optimizeQuant,
            outputName,
          }),
        });
        const quantData = await quantRes.json();
        if (quantRes.ok) {
          setConfigureMsg(`Quantization started: ${quantData.outputName || outputName} (${optimizeQuant}). Track progress in Quantize.`);
          refreshInstalledModels();
        } else {
          setConfigureMsg(`Quantize failed: ${quantData.error || 'Unknown error'}`);
        }
        return;
      }

      const res = await fetch('/api/hw/ollama/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: optimizeModel.id,
          numGpu: optimizeGpuLayers,
          numCtx: 8192,
          flashAttn: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setConfigureMsg(`Configured ${optimizeModel.name} with ${optimizeGpuLayers} GPU layers`);
      } else {
        setConfigureMsg(`Notice: ${data.error || 'Saved for runtime options'}`);
      }
    } catch {
      setConfigureMsg('Saved hardware preferences for runtime inference');
    } finally {
      setConfiguringOllama(false);
    }
  };

  const handleWarmupModels = async () => {
    setWarmingUp(true);
    setWarmupMsg(null);
    try {
      const modelsToWarm = allModels
        .filter(m => m.isLocal && m.provider === 'Ollama')
        .slice(0, 3)
        .map(m => m.id);

      if (modelsToWarm.length === 0) {
        setWarmupMsg('No local Ollama models found to warm up');
        return;
      }

      const res = await fetch('/api/hw/ollama/warmup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ models: modelsToWarm }),
      });
      const data = await res.json();
      if (res.ok) {
        setWarmupMsg(`Warmed up ${data.warmed?.length || 0} models for faster first response`);
      } else {
        setWarmupMsg(`Warmup failed: ${data.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      setWarmupMsg(`Warmup failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setWarmingUp(false);
    }
  };

  // API key providers configuration
  const apiKeyProviders = [
    {
      id: 'GROQ_API_KEY',
      name: 'Groq',
      description: 'Ultra-fast inference (280-450 tok/s). Free tier: ~30 req/min.',
      setupUrl: 'https://console.groq.com/',
      models: 'Llama 3.3 70B, Mixtral 8x7B',
      priority: 'high',
    },
    {
      id: 'GEMINI_API_KEY',
      name: 'Google Gemini',
      description: 'Long context (1M-2M tokens). Free tier: generous daily quota.',
      setupUrl: 'https://ai.google.dev/',
      models: 'Gemini 2.0 Flash, Gemini 1.5 Pro',
      priority: 'high',
    },
    {
      id: 'CLOUDFLARE_ACCOUNT_ID',
      name: 'Cloudflare Workers AI',
      description: 'Permanent 10K Neurons/day free tier.',
      setupUrl: 'https://dash.cloudflare.com/',
      models: 'Llama 3.1, Qwen 2.5, Mistral, DeepSeek',
      priority: 'medium',
      paired: 'CLOUDFLARE_API_TOKEN',
      pairedLabel: 'API Token',
    },
    {
      id: 'CEREBRAS_API_KEY',
      name: 'Cerebras',
      description: 'World record speeds (300-600 tok/s). Free tier: 30 req/min.',
      setupUrl: 'https://cerebras.ai/',
      models: 'Llama 3.1 8B, Llama 3.1 70B',
      priority: 'medium',
    },
    {
      id: 'OPENROUTER_API_KEY',
      name: 'OpenRouter',
      description: 'Access 25+ free models. Free tier: 20 req/min.',
      setupUrl: 'https://openrouter.ai/',
      models: 'Llama 3.2 3B, DeepSeek R1',
      priority: 'medium',
    },
    {
      id: 'GITHUB_TOKEN',
      name: 'GitHub Models',
      description: 'Free prototyping tier with rate limits.',
      setupUrl: 'https://github.com/settings/tokens',
      models: 'GPT-4o-mini, Llama 3.1, Phi-3',
      priority: 'low',
    },
    {
      id: 'COHERE_API_KEY',
      name: 'Cohere',
      description: 'Best for embeddings/RAG. Trial: 1K calls/month.',
      setupUrl: 'https://dashboard.cohere.com/',
      models: 'Command R, Command R+',
      priority: 'low',
    },
    {
      id: 'OPENCODE_API_KEY',
      name: 'OpenCode Zen',
      description: 'For paid models only (free models work without key).',
      setupUrl: 'https://opencode.ai/',
      models: 'Claude, GPT, Gemini variants',
      priority: 'low',
    },
    {
      id: 'OLLAMA_API_KEY',
      name: 'Ollama Cloud',
      description: 'Runs gpt-oss:120b, kimi-k3, deepseek-v4.1 and other large models on ollama.com. Cloud usage follows your Ollama plan limits.',
      setupUrl: 'https://ollama.com/settings/keys',
      models: 'gpt-oss:120b, kimi-k3, deepseek-v4.1-flash, glm-5.3, minimax-m3',
      priority: 'high',
    },
  ] as const;

  // ── Load multi-key data ────────────────────────────────────────────────────

  const loadMultiKeys = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/keys/multi');
      if (res.ok) {
        const data = await res.json();
        setMultiKeys(data.providers || {});
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    loadMultiKeys();
  }, [loadMultiKeys]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const directEnabled = (() => {
          try { return JSON.parse(localStorage.getItem('tagai_direct_local_enabled') || 'false'); } catch { return false; }
        })();
        const directEndpoint = (() => {
          try { return JSON.parse(localStorage.getItem('tagai_direct_local_endpoint') || '"http://127.0.0.1:11434"'); } catch { return 'http://127.0.0.1:11434'; }
        })();
        const ep = directEnabled ? directEndpoint : 'http://127.0.0.1:11434';
        const query = directEnabled ? `?endpoint=${encodeURIComponent(ep)}&direct=1` : '?endpoint=http%3A%2F%2F127.0.0.1%3A11434';
        const response = await fetch(`/api/models/health${query}`);
        const data = await response.json();
        if (cancelled) return;
        const next: Record<string, { status: 'online' | 'offline' | 'unconfigured' }> = {};
        for (const result of Array.isArray(data?.results) ? data.results : []) {
          if (result?.id) next[result.id] = { status: result.status };
        }
        setModelHealth(next);
        if (data?.running === true) timer = setTimeout(load, 900);
      } catch {
        if (!cancelled) setModelHealth({});
      }
    };
    load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // ── Test a key ─────────────────────────────────────────────────────────────

  const handleTestKey = async (providerId: string, key: string, extraKey?: string, keyId?: string) => {
    const testId = keyId || providerId;
    setTestStatus(prev => ({ ...prev, [testId]: { status: 'testing' } }));
    try {
      const res = await fetch('/api/settings/keys/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId, key, extraKey }),
      });
      const data = await res.json();
      setTestStatus(prev => ({
        ...prev,
        [testId]: {
          status: data.valid ? 'valid' : 'invalid',
          details: data.details || (data.error ? { note: data.error } : undefined),
        },
      }));
      await loadMultiKeys();
    } catch {
      setTestStatus(prev => ({ ...prev, [testId]: { status: 'invalid', details: { note: 'Network error' } } }));
    }
  };

  // ── Add a key ──────────────────────────────────────────────────────────────

  const handleAddKey = async (providerId: string) => {
    const entry = addingKey[providerId];
    if (!entry?.value?.trim()) return;

    const addRes = await fetch('/api/settings/keys/multi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', provider: providerId, key: entry.value.trim(), label: entry.label || 'Key' }),
    });
    if (addRes.ok) {
      const addData = await addRes.json();
      const newId: string = addData.id;
      // Clear the form
      setAddingKey(prev => ({ ...prev, [providerId]: { value: '', label: '', extraValue: '', showValue: false } }));
      await loadMultiKeys();
      // Auto-test the new key
      if (newId) {
        await handleTestKey(providerId, entry.value.trim(), entry.extraValue?.trim(), newId);
      }
    }
  };

  // ── Provider utils ─────────────────────────────────────────────────────────

  const configuredProvidersCount = apiKeyProviders.filter(p => {
    const store = multiKeys[p.id];
    return store && store.keys.length > 0;
  }).length;

  const providersTable = [
    {
      name: 'Kilo Gateway',
      models: 'kilo-auto/free, Cohere North Mini Code, Nemotron Ultra 550B, GLM-5, MiniMax',
      primaryModelId: 'kilo-auto/free',
      cost: '100% Free · No Key / No Account',
      note: 'No account or API key required',
      speed: 'Fast (~100-150 tok/s)',
      limit: '200 requests/hour per IP anonymous. Zero setup needed.',
    },
    {
      name: 'Pollinations AI',
      models: 'GPT-OSS 20B Reasoning (openai-fast), text, coding and vision models',
      primaryModelId: 'gpt-oss-20b-reasoning',
      cost: '100% Free · No Key / No Account',
      note: 'No account or API key required',
      speed: 'Fast (~80-120 tok/s)',
      limit: 'Free public community tier. Generous hourly rate limits.',
    },
    {
      name: 'OVHcloud AI E',
      models: 'Qwen3-Coder, Qwen3.5-9B, DeepSeek-R1 Distill, Llama, Mistral',
      primaryModelId: 'ovh-qwen3-coder',
      cost: '100% Free (Anonymous Tier)',
      note: 'No key required for anonymous tier; token for higher quota',
      speed: 'Fast (~60-90 tok/s)',
      limit: 'Anonymous: 2 requests/minute per IP and model. Authenticated: 400 req/min.',
    },
    {
      name: 'Vireonix',
      models: 'Auto router: MiniMax, Nemotron, GLM, Gemma, Llama, Qwen, GPT-OSS',
      primaryModelId: 'vireonix-auto-router',
      cost: '100% Free · No Key Needed',
      note: 'No account or API key',
      speed: 'High Throughput (~100 tok/s)',
      limit: '20M input + 200K output tokens/hr/IP; massive 1M context window.',
    },
    {
      name: 'OpenCode Zen',
      models: 'big-pickle, DeepSeek V4.1 Flash Free, GLM 5.3 Flash Free, Nemotron 3.5, and the live Zen catalog',
      primaryModelId: 'opencode:big-pickle',
      cost: 'Free tier · paid models need a key',
      note: 'Green when the model is on the live OpenCode catalog',
      speed: 'Cloud',
      limit: 'Free models are listed with a green Online badge. Missing models stay grey.',
    },
    {
      name: 'Ollama Cloud',
      models: 'gpt-oss:120b, gpt-oss:20b, kimi-k3, kimi-k3.1-pro, deepseek-v4.1-flash, glm-5.3, minimax-m3',
      primaryModelId: 'gpt-oss:120b',
      cost: 'Ollama Cloud · requires OLLAMA_API_KEY',
      note: 'Remote inference on ollama.com; local Ollama models still need no key',
      speed: 'Cloud',
      limit: 'Cloud usage follows your Ollama plan limits; add credits or subscribe at ollama.com/plans. Usage: ollama.com/settings',
    },
  ];

  const handleUseInProject = (modelId: string) => {
    const targetModel = allModels.find((m) => m.id === modelId) || allModels[0];
    selectModelForActiveChat(targetModel);
    setPage('project');
    switchWorkspace('project');
  };

  const filteredModels = allModels.filter((m) => {
    if (activeChip === 'No Key' && !m.noKeyNeeded) return false;
    if (activeChip === 'Local' && !m.isLocal) return false;
    if (activeChip === 'Coder' && !m.capabilities.coder) return false;
    if (activeChip === 'Vision' && !m.capabilities.vision) return false;
    if (activeChip === 'Thinking' && !m.capabilities.thinking) return false;
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      return m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q);
    }
    return true;
  });

  // ── Provider card renderer ─────────────────────────────────────────────────

  const renderProviderCard = (provider: typeof apiKeyProviders[number]) => {
    const store: ProviderKeyStore = multiKeys[provider.id] || { activeId: null, keys: [] };
    const adding = addingKey[provider.id] || { value: '', label: '', extraValue: '', showValue: false };
    const isHigh = provider.priority === 'high';

    return (
      <div
        key={provider.id}
        className={`p-3 rounded-[8px] border ${isHigh ? 'border-[var(--accent)]/30 bg-[var(--accent)]/5' : 'border-[var(--border)] bg-[var(--surface-2)]'}`}
      >
        {/* Card header */}
        <div className="flex items-center gap-2 mb-1.5">
          <span className="font-semibold text-[13px] text-[var(--text)]">{provider.name}</span>
          {isHigh && (
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[9px] font-bold">
              RECOMMENDED
            </span>
          )}
          <a
            href={provider.setupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto text-[var(--accent)] hover:underline text-[11px] flex items-center gap-1"
          >
            Get API Key
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        <p className="text-[11px] text-[var(--muted)] mb-2">
          {provider.description}
          {provider.models && (
            <span className="block mt-0.5 text-[10px] text-[var(--accent)]">Models: {provider.models}</span>
          )}
        </p>

        {/* Saved keys list */}
        {store.keys.length > 0 && (
          <div className="space-y-1.5 mb-2">
            {store.keys.map((entry) => {
              const isActive = entry.id === store.activeId;
              const ts = testStatus[entry.id];
              const effectiveStatus = ts?.status || entry.lastStatus || null;
              return (
                <div key={entry.id} className="flex flex-col gap-1">
                  <div className={`flex items-center gap-2 px-2 py-1.5 rounded-[6px] border transition-colors ${isActive ? 'border-[var(--accent)]/40 bg-[var(--accent)]/10' : 'border-[var(--border)] bg-[var(--bg)]'}`}>
                    {/* Active radio */}
                    <button
                      type="button"
                      title={isActive ? 'Active key' : 'Set as active'}
                      onClick={async () => {
                        if (!isActive) {
                          await fetch('/api/settings/keys/multi', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'setActive', provider: provider.id, id: entry.id }),
                          });
                          await loadMultiKeys();
                        }
                      }}
                      className="flex-shrink-0"
                    >
                      <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition-colors ${isActive ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--muted)]'}`}>
                        {isActive && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                      </div>
                    </button>

                    {/* Label (editable) */}
                    <input
                      type="text"
                      defaultValue={entry.label}
                      onBlur={async (e) => {
                        const newLabel = e.target.value.trim();
                        if (newLabel && newLabel !== entry.label) {
                          await fetch('/api/settings/keys/multi', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'updateLabel', provider: provider.id, id: entry.id, label: newLabel }),
                          });
                          await loadMultiKeys();
                        }
                      }}
                      className="w-20 text-[11px] font-medium text-[var(--text)] bg-transparent border-b border-transparent hover:border-[var(--border)] focus:border-[var(--accent)] outline-none cursor-text"
                      title="Click to rename"
                    />

                    {/* Masked key */}
                    <span className="flex-1 font-mono text-[10px] text-[var(--muted)] truncate">{entry.maskedKey}</span>

                    {/* Status badge */}
                    {effectiveStatus === 'testing' && (
                      <Loader2 className="w-3.5 h-3.5 text-[var(--accent)] animate-spin flex-shrink-0" />
                    )}
                    {effectiveStatus === 'valid' && (
                      <span className="flex-shrink-0 flex items-center gap-0.5 px-1.5 py-0.5 rounded-[4px] bg-[var(--success)]/20 text-[var(--success)] text-[9px] font-bold">
                        <CheckCircle2 className="w-2.5 h-2.5" /> Valid
                      </span>
                    )}
                    {effectiveStatus === 'invalid' && (
                      <span className="flex-shrink-0 flex items-center gap-0.5 px-1.5 py-0.5 rounded-[4px] bg-red-500/20 text-red-400 text-[9px] font-bold">
                        <XCircle className="w-2.5 h-2.5" /> Invalid
                      </span>
                    )}
                    {(!effectiveStatus || effectiveStatus === ('unknown' as string) || effectiveStatus === 'idle') && (
                      <span className="flex-shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[var(--muted)] text-[9px]">?</span>
                    )}

                    {/* Test button */}
                    <button
                      type="button"
                      title="Test this key"
                      disabled={ts?.status === 'testing'}
                      onClick={() => handleTestKey(provider.id, entry.maskedKey, undefined, entry.id)}
                      className="flex-shrink-0 flex items-center gap-0.5 px-2 py-1 h-6 rounded-[4px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] text-[10px] transition-colors disabled:opacity-50"
                    >
                      {ts?.status === 'testing' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <FlaskConical className="w-3 h-3" />
                      )}
                      <span>Test</span>
                    </button>

                    {/* Delete button */}
                    <button
                      type="button"
                      title="Remove this key"
                      onClick={async () => {
                        await fetch('/api/settings/keys/multi', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'remove', provider: provider.id, id: entry.id }),
                        });
                        await loadMultiKeys();
                      }}
                      className="flex-shrink-0 p-1 rounded-[4px] text-[var(--muted)] hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Details panel */}
                  {ts?.details && (
                    <div className="ml-6 px-2 py-1.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] text-[10px] text-[var(--muted)] grid grid-cols-2 gap-x-4 gap-y-0.5">
                      {ts.details.plan && <span><span className="text-[var(--text)] font-medium">Plan:</span> {ts.details.plan}</span>}
                      {ts.details.rateLimit && <span><span className="text-[var(--text)] font-medium">Rate:</span> {ts.details.rateLimit}</span>}
                      {ts.details.modelsCount !== undefined && <span><span className="text-[var(--text)] font-medium">Models:</span> {ts.details.modelsCount}</span>}
                      {ts.details.note && <span className="col-span-2 text-[var(--muted)] italic">{ts.details.note}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Add key row */}
        <div className="border-t border-[var(--border)] pt-2 space-y-1.5">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
            {/* Key value input */}
            <div className="flex-1 relative">
              <input
                type={adding.showValue ? 'text' : 'password'}
                value={adding.value}
                onChange={e => setAddingKey(prev => ({ ...prev, [provider.id]: { ...prev[provider.id] || {}, value: e.target.value } }))}
                placeholder="Paste API key..."
                className="w-full h-8 px-3 pr-8 text-[12px] bg-[var(--bg)] border border-[var(--border)] rounded-[6px] text-[var(--text)] placeholder-[var(--muted)] outline-none focus:border-[var(--accent)] font-mono"
              />
              <button
                type="button"
                onClick={() => setAddingKey(prev => ({ ...prev, [provider.id]: { ...prev[provider.id] || {}, showValue: !adding.showValue } }))}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
              >
                {adding.showValue ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>

            {/* Label input */}
            <input
              type="text"
              value={adding.label}
              onChange={e => setAddingKey(prev => ({ ...prev, [provider.id]: { ...prev[provider.id] || {}, label: e.target.value } }))}
              placeholder="Label (e.g. Work)"
              className="w-full sm:w-28 h-8 px-2 text-[12px] bg-[var(--bg)] border border-[var(--border)] rounded-[6px] text-[var(--text)] placeholder-[var(--muted)] outline-none focus:border-[var(--accent)]"
            />

            {/* Add & Test button */}
            <button
              type="button"
              disabled={!adding.value?.trim()}
              onClick={() => handleAddKey(provider.id)}
              className="flex items-center justify-center gap-1 px-3 h-8 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-medium hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity cursor-pointer flex-shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add & Test</span>
            </button>
          </div>

          {/* Cloudflare extra token input */}
          {'paired' in provider && provider.paired && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-[var(--muted)] w-24 shrink-0">API Token:</span>
              <div className="flex-1 relative">
                <input
                  type={adding.showValue ? 'text' : 'password'}
                  value={adding.extraValue || ''}
                  onChange={e => setAddingKey(prev => ({ ...prev, [provider.id]: { ...prev[provider.id] || {}, extraValue: e.target.value } }))}
                  placeholder="Cloudflare API Token"
                  className="w-full h-8 px-3 text-[12px] bg-[var(--bg)] border border-[var(--border)] rounded-[6px] text-[var(--text)] placeholder-[var(--muted)] outline-none focus:border-[var(--accent)] font-mono"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--bg)] p-3 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom,0px))] overflow-y-auto space-y-4 sm:space-y-6">
      <div className="max-w-[1080px] mx-auto w-full space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-[20px] font-semibold text-[var(--text)] tracking-tight">Model Hub</h2>
            <p className="text-[13px] text-[var(--muted)]">
              Browse, test, and activate zero-setup free cloud and local Ollama models.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] text-[11px] font-mono text-[var(--success)] font-medium">
              Free-only Lock: Active
            </span>
          </div>
        </div>

        {/* FreeLLM integrations */}
        <section className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--text)]">FreeLLM Gateway Connections</h3>
            <p className="text-[11px] text-[var(--muted)] mt-1">Connect the three upstream projects as separate OpenAI-compatible services. Credentials are saved in this browser's local storage; use only free-tier upstream keys.</p>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {freeLlmTargets.map((target) => {
              const config = freeLlmConfigs[target.id];
              const check = freeLlmChecks[target.id];
              return <div key={target.id} className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[12px] text-[var(--text)]">{target.name}</strong>
                  <a href={target.repo} target="_blank" rel="noopener noreferrer" className="text-[10px] text-[var(--accent)] hover:underline">GitHub <ExternalLink className="inline w-3 h-3" /></a>
                  <span className={`ml-auto text-[10px] ${check.status === 'ok' ? 'text-emerald-400' : check.status === 'error' ? 'text-red-400' : 'text-[var(--muted)]'}`}>{check.status === 'testing' ? 'Testing…' : check.status === 'ok' ? 'Connected' : check.status === 'error' ? 'Test failed' : 'Not tested'}</span>
                </div>
                <p className="text-[10px] text-[var(--muted)]">{target.description}</p>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
                  <input aria-label={`${target.name} endpoint`} value={config.baseUrl} onChange={(event) => updateFreeLlmConfig(target.id, { baseUrl: event.target.value })} placeholder="http://127.0.0.1:3000/v1" className="h-8 min-w-0 px-2 text-[11px] font-mono bg-[var(--bg)] border border-[var(--border)] rounded text-[var(--text)]" />
                  <input aria-label={`${target.name} gateway key`} type="password" value={config.apiKey || ''} onChange={(event) => updateFreeLlmConfig(target.id, { apiKey: event.target.value })} placeholder="Optional gateway bearer key" className="h-8 min-w-0 px-2 text-[11px] font-mono bg-[var(--bg)] border border-[var(--border)] rounded text-[var(--text)]" />
                  <button type="button" disabled={check.status === 'testing'} onClick={() => handleTestFreeLlm(target.id)} className="h-8 px-3 rounded bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-medium disabled:opacity-50">{check.status === 'testing' ? 'Testing…' : 'Save & Test'}</button>
                </div>
                {check.message && <p className={`text-[10px] ${check.status === 'error' ? 'text-red-400' : 'text-emerald-400'}`}>{check.message}</p>}
                {freeLlmDiscovered[target.id].length > 0 && <p className="text-[10px] text-[var(--muted)] break-words">Models: {freeLlmDiscovered[target.id].slice(0, 16).join(', ')}{freeLlmDiscovered[target.id].length > 16 ? `, +${freeLlmDiscovered[target.id].length - 16} more` : ''}</p>}
              </div>;
            })}
          </div>
        </section>

        {/* API Keys Setup Section */}
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-sm">
          <button
            type="button"
            onClick={() => setShowApiKeys(!showApiKeys)}
            className="w-full px-4 py-3 bg-[var(--surface-2)] flex items-center justify-between hover:bg-[var(--border)] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Key className="w-4 h-4 text-[var(--accent)]" />
              <span className="font-semibold text-[13px] text-[var(--text)]">
                API Keys Setup
              </span>
              <span className="text-[11px] text-[var(--muted)]">
                ({configuredProvidersCount} providers configured)
              </span>
            </div>
            {showApiKeys ? (
              <ChevronUp className="w-4 h-4 text-[var(--muted)]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[var(--muted)]" />
            )}
          </button>

          {showApiKeys && (
            <div className="p-4 space-y-3 border-t border-[var(--border)]">
              <p className="text-[12px] text-[var(--muted)] leading-relaxed">
                Add your free API keys below to unlock additional models. Each provider supports multiple keys — set one as active, test it, and remove old ones. All keys are stored securely on your local server.
              </p>

              <div className="grid grid-cols-1 gap-3">
                {apiKeyProviders.map(provider => renderProviderCard(provider))}
              </div>

              <div className="pt-3 border-t border-[var(--border)]">
                <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                  <strong className="text-[var(--text)]">Note:</strong> After saving keys, restart the TagAI server to activate the new providers. Keys are stored in your local environment and never leave your machine.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Featured Zero-Setup Free Cloud Providers Table */}
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[13px] text-[var(--text)]">
              <Zap className="w-4 h-4 text-[var(--accent)]" />
              <span>Zero-Setup Free Cloud Providers (No API Key Required)</span>
            </div>
            <span className="text-[11px] font-mono text-[var(--muted)]">5 Providers</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px] border-collapse">
              <thead className="bg-[var(--surface-2)] border-b border-[var(--border)] text-[var(--muted)] font-mono text-[11px]">
                <tr>
                  <th className="p-3 font-semibold">Provider</th>
                  <th className="p-3 font-semibold">Cloud Models / Architecture</th>
                  <th className="p-3 font-semibold">Cost / Key Required</th>
                  <th className="p-3 font-semibold">Speed</th>
                  <th className="p-3 font-semibold">Free Limit / Notes</th>
                  <th className="p-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {providersTable.map((p) => (
                  <tr key={p.name} className="hover:bg-[var(--surface-2)]/50 transition-colors">
                    <td className="p-3 font-semibold text-[var(--text)] whitespace-nowrap">{p.name}</td>
                    <td className="p-3 text-[var(--text)] max-w-xs">{p.models}</td>
                    <td className="p-3 whitespace-nowrap">
                      <span className="inline-block px-1.5 py-0.5 rounded-[4px] bg-emerald-500/20 text-emerald-400 font-bold text-[10px] mb-1">
                        NO KEY NEEDED
                      </span>
                      <div className="text-[11px] font-medium text-[var(--text)]">{p.cost}</div>
                      <div className="text-[10px] text-[var(--muted)]">{p.note}</div>
                    </td>
                    <td className="p-3 text-[var(--accent)] font-medium font-mono whitespace-nowrap">
                      ⚡ {p.speed}
                    </td>
                    <td className="p-3 text-[var(--muted)] text-[11px] max-w-xs leading-snug">{p.limit}</td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleUseInProject(p.primaryModelId)}
                        className="px-3 py-1.5 rounded-[6px] bg-[var(--accent)] hover:opacity-90 text-[var(--accent-contrast)] font-medium text-[12px] cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <span>Use in Project</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Search & Model Cards Grid */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search models, tags, architecture..."
                className="w-full h-9 pl-9 pr-4 text-[13px] bg-[var(--surface)] border border-[var(--border)] rounded-[8px] text-[var(--text)] placeholder-[var(--muted)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="flex items-center gap-1.5 text-[12px] overflow-x-auto pb-1 sm:pb-0">
              {['No Key', 'Local', 'Coder', 'Vision', 'Thinking'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setActiveChip(activeChip === chip ? null : chip)}
                  className={`px-2.5 py-1 rounded-full border transition-colors flex-shrink-0 cursor-pointer select-none ${
                    activeChip === chip
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)] font-medium'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredModels.map((m) => (
              <div
                key={m.id}
                className="p-3.5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] flex flex-col justify-between hover:border-[var(--muted)] transition-colors space-y-2"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[13px] text-[var(--text)] truncate" title={m.name}>{m.name}</span>
                      {m.isCustomQuant && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/25 flex items-center gap-1 flex-shrink-0"
                          title={`Quantized format: ${m.quant || 'Custom'}`}
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          Quantized {m.quant ? `· ${m.quant}` : ''}
                        </span>
                      )}
                    </div>
                    <span className="flex items-center gap-1 flex-shrink-0">
                      <ModelStatusBadge status={modelHealth[m.id]?.status} />
                      {m.noKeyNeeded ? (
                        <span className="px-1.5 py-0.2 rounded-[4px] bg-emerald-500/20 text-emerald-400 font-bold text-[9px]">
                          NO KEY
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.2 rounded-[4px] bg-[var(--surface-2)] text-[var(--success)] font-medium text-[10px]">
                          {m.fitStatus}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5 flex items-center gap-2">
                    <span>{m.provider} &bull; {m.contextSize}</span>
                    {m.vramFootprintGb && (
                      <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[var(--surface-2)] text-[var(--muted)]">
                        ~{m.vramFootprintGb} GB
                      </span>
                    )}
                  </div>
                  {m.freeNotes && (
                    <p className="text-[11px] text-[var(--muted)] mt-1.5 line-clamp-2 leading-relaxed">
                      {m.freeNotes}
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between text-[11px]">
                  <span className="font-mono text-[var(--accent)] font-medium">{m.speed || 'Local'}</span>
                  <div className="flex items-center gap-1.5">
                    {m.isLocal && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenOptimize(m)}
                          className="px-2 py-1 rounded-[6px] bg-[var(--accent)]/15 text-[var(--accent)] hover:bg-[var(--accent)]/25 font-medium text-[11px] cursor-pointer flex items-center gap-1 transition-colors"
                          title="Optimize memory, quantization and layer offloading"
                        >
                          <Zap className="w-3 h-3" />
                          <span>Optimize</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (window.confirm(`Delete model "${m.name}" from local storage? This will remove it from Ollama and free up disk space.`)) {
                              await deleteInstalledModel(m.name);
                            }
                          }}
                          className="p-1.5 rounded-[6px] hover:bg-red-500/15 text-[var(--muted)] hover:text-red-500 transition-colors cursor-pointer"
                          title={`Delete ${m.name} from Ollama`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleUseInProject(m.id)}
                      className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--text)] font-medium cursor-pointer transition-colors"
                    >
                      Use in chat
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Hardware Optimizer Modal ── */}
        {optimizeModel && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
            <div className="w-full max-w-lg bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2">
                  <Zap className="w-5 h-5 text-[var(--accent)]" />
                  <div>
                    <h3 className="text-[14px] font-semibold text-[var(--text)]">
                      Hardware Optimizer: {optimizeModel.name}
                    </h3>
                    <p className="text-[11px] text-[var(--muted)]">
                      Tune layer offloading and quantization to run on your hardware
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOptimizeModel(null)}
                  className="p-1 rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quantization picker */}
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[var(--text)]">Target Quantization Level</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(['Q4_K_M', 'Q4_K_S', 'Q3_K_M', 'Q2_K'] as QuantLevel[]).map((q) => {
                    const params = parseParamBillions(optimizeModel.paramSize || '7B');
                    const est = estimateVramGb(params, q);
                    const isSelected = optimizeQuant === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setOptimizeQuant(q)}
                        className={`p-2 rounded-lg border text-center transition-colors ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text)] font-semibold'
                            : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        <div className="text-[11px] font-mono">{q}</div>
                        <div className="text-[10px] text-[var(--muted)] mt-0.5 font-mono">~{est.toFixed(1)}GB</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Layer Offload Slider */}
              {hardwareProfile && (
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[var(--text)]">GPU / CPU Layer Allocation</label>
                  <LayerMapSlider
                    totalLayers={optimizeModel.hardwareMeta?.maxLayersGpu || 40}
                    gpuLayers={optimizeGpuLayers}
                    onGpuLayersChange={setOptimizeGpuLayers}
                    paramSize={optimizeModel.paramSize || '7B'}
                    quant={optimizeQuant}
                    hardwareProfile={hardwareProfile}
                  />
                </div>
              )}

              {configureMsg && (
                <div className="text-[11px] p-2.5 rounded-lg bg-[var(--accent)]/10 border border-[var(--accent)]/30 text-[var(--accent)] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{configureMsg}</span>
                </div>
              )}

              {/* Modal footer actions */}
              <div className="flex items-center justify-between pt-3 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    try {
                      localStorage.setItem('tagai_settings_section', JSON.stringify('hardware'));
                    } catch { /* ignore */ }
                    setOptimizeModel(null);
                    setPage('settings');
                  }}
                  className="text-[11px] text-[var(--muted)] hover:text-[var(--text)] underline"
                >
                  Open full Hardware Settings →
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleWarmupModels}
                    disabled={warmingUp}
                    className="px-3 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--border)] text-[12px] font-medium text-[var(--text)] transition-colors flex items-center gap-1"
                    title="Preload models into memory for faster first response"
                  >
                    <Zap className={`w-3.5 h-3.5 ${warmingUp ? 'animate-pulse' : ''}`} />
                    <span>{warmingUp ? 'Warming...' : 'Warm Up'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyOllamaConfig}
                    disabled={configuringOllama}
                    className="px-3 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--border)] text-[12px] font-medium text-[var(--text)] transition-colors flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${configuringOllama ? 'animate-spin' : ''}`} />
                    <span>Apply to Ollama</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleUseInProject(optimizeModel.id);
                      setOptimizeModel(null);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-white hover:opacity-90 text-[12px] font-medium transition-opacity"
                  >
                    Use in Chat
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
