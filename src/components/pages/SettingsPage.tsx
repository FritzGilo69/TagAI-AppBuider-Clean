import React, { useState, useEffect } from 'react';
import {
  Palette,
  Sliders,
  Shield,
  FileCode,
  HardDrive,
  Info,
  Check,
  Layout,
  MessageCircle,
  FolderGit2,
  Terminal,
  Cpu,
  Zap,
  Server,
  Lock,
  RefreshCw,
  Keyboard,
  Globe,
  SlidersHorizontal,
  ChevronRight,
  Sparkles,
  Plus,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ThemeId } from '../../types';
import { HardwareSection } from './settings/HardwareSection';
import { StorageSyncSection } from './settings/StorageSyncSection';
import { DomainNetworkSection } from './settings/DomainNetworkSection';
import { QuantizePage } from './QuantizePage';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { ProjectLanguagePicker } from '../common/ProjectLanguagePicker';

function readSetting<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export const SettingsPage: React.FC = () => {
  const {
    theme,
    setTheme,
    activeWorkspace,
    setActiveWorkspace,
    quickActionSettings,
    updateQuickActionSettings,
    preferredProjectLanguage,
    setPreferredProjectLanguage,
  } = useApp();
  const [activeSection, setActiveSection] = useState<
    'appearance' | 'quick-actions' | 'workspaces' | 'models' | 'network' | 'hardware' | 'quantize' | 'apply' | 'storage' | 'shortcuts'
  >(() => readSetting('tagai_settings_section', 'appearance'));

  // Saved notification state
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Appearance & UI Settings
  const [uiDensity, setUiDensity] = useState<'comfortable' | 'compact'>(() => readSetting('tagai_ui_density', 'comfortable'));
  const [codeWrapDefault, setCodeWrapDefault] = useState(() => readSetting('tagai_code_wrap_default', false));
  const [showTokensPerSec, setShowTokensPerSec] = useState(() => readSetting('tagai_show_tokens_per_sec', true));

  // Model & Inference Settings
  const [freeModelsOnly, setFreeModelsOnly] = useState(() => readSetting('tagai_free_models_only', true));
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(() => readSetting('tagai_auto_route_enabled', true));
  const [ollamaEndpoint, setOllamaEndpoint] = useState(() => readSetting('tagai_ollama_endpoint', 'http://127.0.0.1:11434'));
  const [ollamaStatus, setOllamaStatus] = useState<'connected' | 'checking' | 'idle' | 'offline'>('idle');

  // Direct Local AI Models Connectivity (Bypass Ollama Daemon Check)
  const [directLocalEnabled, setDirectLocalEnabled] = useState(() => readSetting('tagai_direct_local_enabled', false));
  const [directLocalEndpoint, setDirectLocalEndpoint] = useState(() => readSetting('tagai_direct_local_endpoint', 'http://127.0.0.1:11434'));
  const [directLocalProtocol, setDirectLocalProtocol] = useState<'auto' | 'ollama' | 'openai'>(() => readSetting('tagai_direct_local_protocol', 'auto'));
  const [directLocalModel, setDirectLocalModel] = useState(() => readSetting('tagai_direct_local_model', ''));
  const [directLocalStatus, setDirectLocalStatus] = useState<'idle' | 'checking' | 'connected' | 'offline'>('idle');
  const [directLocalMessage, setDirectLocalMessage] = useState<string>('');
  const [directDiscoveredModels, setDirectDiscoveredModels] = useState<string[]>([]);

  const [ollamaCloudKeys, setOllamaCloudKeys] = useState<Array<{
    id: string;
    name: string;
    maskedKey: string;
    createdAt: string;
    lastStatus: 'valid' | 'invalid' | 'unknown' | null;
    lastCheckedAt: string | null;
    active: boolean;
  }>>([]);
  const [ollamaCloudActiveId, setOllamaCloudActiveId] = useState<string | null>(null);
  const [ollamaCloudNewName, setOllamaCloudNewName] = useState('');
  const [ollamaCloudNewKey, setOllamaCloudNewKey] = useState('');
  const [ollamaCloudBusy, setOllamaCloudBusy] = useState(false);
  const [ollamaCloudStatus, setOllamaCloudStatus] = useState<'idle' | 'checking' | 'connected' | 'error'>('idle');
  const [ollamaCloudMessage, setOllamaCloudMessage] = useState('');

  const activeOllamaCloudKey = ollamaCloudKeys.find((entry) => entry.id === ollamaCloudActiveId) || null;
  const [maxContextTokens, setMaxContextTokens] = useState(() => readSetting('tagai_max_context_tokens', '8192'));
  const [requestTimeoutSeconds, setRequestTimeoutSeconds] = useState(() => readSetting('tagai_request_timeout_seconds', '180'));

  // Apply to Files Settings
  const [askBeforeApply, setAskBeforeApply] = useState(() => readSetting('tagai_ask_before_apply', true));
  const [autoCreateBakFiles, setAutoCreateBakFiles] = useState(() => readSetting('tagai_auto_create_bak', true));
  const [autoFormatCode, setAutoFormatCode] = useState(() => readSetting('tagai_auto_format_code', true));

  // Project Settings
  const [defaultProjectFolder, setDefaultProjectFolder] = useState(() => readSetting('tagai_default_project_folder', 'C:\\Projects'));

  useEffect(() => {
    try {
      localStorage.setItem('tagai_settings_section', JSON.stringify(activeSection));
      localStorage.setItem('tagai_ui_density', JSON.stringify(uiDensity));
      localStorage.setItem('tagai_code_wrap_default', JSON.stringify(codeWrapDefault));
      localStorage.setItem('tagai_show_tokens_per_sec', JSON.stringify(showTokensPerSec));
      localStorage.setItem('tagai_free_models_only', JSON.stringify(freeModelsOnly));
      localStorage.setItem('tagai_auto_route_enabled', JSON.stringify(autoRouteEnabled));
      localStorage.setItem('tagai_ollama_endpoint', JSON.stringify(ollamaEndpoint));
      localStorage.setItem('tagai_direct_local_enabled', JSON.stringify(directLocalEnabled));
      localStorage.setItem('tagai_direct_local_endpoint', JSON.stringify(directLocalEndpoint));
      localStorage.setItem('tagai_direct_local_protocol', JSON.stringify(directLocalProtocol));
      localStorage.setItem('tagai_direct_local_model', JSON.stringify(directLocalModel));
      localStorage.setItem('tagai_max_context_tokens', JSON.stringify(maxContextTokens));
      localStorage.setItem('tagai_request_timeout_seconds', JSON.stringify(requestTimeoutSeconds));
      localStorage.setItem('tagai_ask_before_apply', JSON.stringify(askBeforeApply));
      localStorage.setItem('tagai_auto_create_bak', JSON.stringify(autoCreateBakFiles));
      localStorage.setItem('tagai_auto_format_code', JSON.stringify(autoFormatCode));
      localStorage.setItem('tagai_default_project_folder', JSON.stringify(defaultProjectFolder));
      // Sync context tokens with hardware settings
      localStorage.setItem('hw_num_ctx', JSON.stringify(Number(maxContextTokens)));

      // Sync settings to server endpoint as well
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tagai_direct_local_enabled: directLocalEnabled,
          tagai_direct_local_endpoint: directLocalEndpoint,
          tagai_direct_local_protocol: directLocalProtocol,
          tagai_direct_local_model: directLocalModel,
          tagai_ollama_endpoint: ollamaEndpoint,
        }),
      }).catch(() => {});
    } catch { /* ignore */ }
  }, [
    activeSection, uiDensity, codeWrapDefault, showTokensPerSec, freeModelsOnly,
    autoRouteEnabled, ollamaEndpoint, directLocalEnabled, directLocalEndpoint, directLocalProtocol,
    directLocalModel, maxContextTokens, requestTimeoutSeconds, askBeforeApply,
    autoCreateBakFiles, autoFormatCode, defaultProjectFolder,
  ]);

  const showSaved = (name: string) => {
    setSavedNotice(name);
    setTimeout(() => setSavedNotice(null), 1800);
  };

  const testOllamaConnection = async () => {
    setOllamaStatus('checking');
    try {
      const endpoint = encodeURIComponent(ollamaEndpoint.trim());
      const response = await fetch(`/api/ollama/status?endpoint=${endpoint}`);
      const data = await response.json();
      const connected = data?.connected === true;
      setOllamaStatus(connected ? 'connected' : 'offline');
      showSaved(connected ? 'Ollama Endpoint Verified' : 'Ollama Is Not Reachable');
    } catch {
      setOllamaStatus('offline');
      showSaved('Ollama Is Not Reachable');
    }
  };

  useEffect(() => {
    let mounted = true;
    const checkOllama = async () => {
      try {
        const endpoint = encodeURIComponent(ollamaEndpoint.trim());
        const response = await fetch(`/api/ollama/status?endpoint=${endpoint}`);
        const data = await response.json();
        if (mounted) setOllamaStatus(data?.connected === true ? 'connected' : 'offline');
      } catch {
        if (mounted) setOllamaStatus('offline');
      }
    };
    checkOllama();
    return () => { mounted = false; };
  }, [ollamaEndpoint]);

  const testDirectLocalConnection = async () => {
    setDirectLocalStatus('checking');
    setDirectLocalMessage('');
    try {
      const endpoint = encodeURIComponent(directLocalEndpoint.trim());
      const response = await fetch(`/api/ollama/status?direct=1&endpoint=${endpoint}&protocol=${encodeURIComponent(directLocalProtocol)}`);
      const data = await response.json();
      if (data?.connected === true) {
        setDirectLocalStatus('connected');
        const count = Array.isArray(data.models) ? data.models.length : 0;
        const protoText = data.protocol === 'openai' ? 'OpenAI compatible' : 'Ollama Direct API';
        setDirectDiscoveredModels(Array.isArray(data.models) ? data.models.map((m: any) => m.name || m.id) : []);
        setDirectLocalMessage(`Connected directly (${protoText}). Found ${count} model${count === 1 ? '' : 's'}. Ollama daemon check bypassed.`);
        showSaved('Direct Local Connection Verified');
      } else {
        setDirectLocalStatus('offline');
        setDirectLocalMessage(data?.error || 'Direct local server is not responding at this address.');
        showSaved('Direct Local Server Not Reachable');
      }
    } catch (err: any) {
      setDirectLocalStatus('offline');
      setDirectLocalMessage('Network error: ' + (err?.message || 'Connection failed'));
      showSaved('Direct Local Connection Failed');
    }
  };

  useEffect(() => {
    let mounted = true;
    if (!directLocalEnabled) {
      setDirectLocalStatus('idle');
      return;
    }
    const checkDirect = async () => {
      try {
        const endpoint = encodeURIComponent(directLocalEndpoint.trim());
        const response = await fetch(`/api/ollama/status?direct=1&endpoint=${endpoint}&protocol=${encodeURIComponent(directLocalProtocol)}`);
        const data = await response.json();
        if (mounted) {
          if (data?.connected === true) {
            setDirectLocalStatus('connected');
            setDirectDiscoveredModels(Array.isArray(data.models) ? data.models.map((m: any) => m.name || m.id) : []);
            setDirectLocalMessage(`Direct local server online (${data.protocol === 'openai' ? 'OpenAI format' : 'Ollama Direct'}). Daemon bypassed.`);
          } else {
            setDirectLocalStatus('offline');
            setDirectLocalMessage(data?.error || 'Direct local endpoint offline.');
          }
        }
      } catch {
        if (mounted) {
          setDirectLocalStatus('offline');
          setDirectLocalMessage('Direct local server not reachable.');
        }
      }
    };
    checkDirect();
    return () => { mounted = false; };
  }, [directLocalEnabled, directLocalEndpoint, directLocalProtocol]);

  useEffect(() => {
    let mounted = true;
    const loadOllamaCloudKeys = async () => {
      try {
        const response = await fetch('/api/ollama/cloud/keys');
        const data = await response.json();
        if (!mounted) return;
        setOllamaCloudKeys(Array.isArray(data?.keys) ? data.keys : []);
        setOllamaCloudActiveId(data?.activeId || null);
      } catch { /* ignore */ }
    };
    loadOllamaCloudKeys();
    return () => { mounted = false; };
  }, []);

  const applyOllamaCloudPayload = (data: any) => {
    setOllamaCloudKeys(Array.isArray(data?.keys) ? data.keys : []);
    setOllamaCloudActiveId(data?.activeId || null);
  };

  const addOllamaCloudKey = async () => {
    const value = ollamaCloudNewKey.trim();
    if (!value || value.length < 8) {
      showSaved('Enter a valid Ollama Cloud API key');
      return;
    }
    setOllamaCloudBusy(true);
    try {
      const response = await fetch('/api/ollama/cloud/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: ollamaCloudNewName.trim(), key: value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'save failed');
      applyOllamaCloudPayload(data);
      setOllamaCloudNewKey('');
      setOllamaCloudNewName('');
      setOllamaCloudStatus(data?.key?.lastStatus === 'valid' ? 'connected' : 'error');
      setOllamaCloudMessage(
        data?.key?.lastStatus === 'valid'
          ? `${data?.key?.name} added and validated.`
          : 'Key saved, but Ollama did not accept it yet. Check the status in the list.',
      );
      showSaved('Ollama Cloud Key Added');
    } catch (error: any) {
      showSaved(error?.message || 'Could Not Save Ollama Cloud Key');
    } finally {
      setOllamaCloudBusy(false);
    }
  };

  const activateOllamaCloudKey = async (id: string) => {
    setOllamaCloudBusy(true);
    try {
      const response = await fetch(`/api/ollama/cloud/keys/${encodeURIComponent(id)}/activate`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'activation failed');
      applyOllamaCloudPayload(data);
      setOllamaCloudStatus('idle');
      setOllamaCloudMessage('');
      showSaved('Ollama Cloud Key Activated');
    } catch (error: any) {
      showSaved(error?.message || 'Could Not Activate Key');
    } finally {
      setOllamaCloudBusy(false);
    }
  };

  const deleteOllamaCloudKey = async (id: string) => {
    try {
      const response = await fetch(`/api/ollama/cloud/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'delete failed');
      applyOllamaCloudPayload(data);
      showSaved('Ollama Cloud Key Deleted');
    } catch (error: any) {
      showSaved(error?.message || 'Could Not Delete Key');
    }
  };

  const testOllamaCloudKey = async (id: string) => {
    try {
      const response = await fetch(`/api/ollama/cloud/keys/${encodeURIComponent(id)}/test`, { method: 'POST' });
      const data = await response.json();
      setOllamaCloudKeys((previous) => previous.map((entry) => (
        entry.id === id
          ? { ...entry, lastStatus: data?.status ?? null, lastCheckedAt: data?.checkedAt ?? null }
          : entry
      )));
    } catch { /* ignore */ }
  };

  const testOllamaCloud = async () => {
    setOllamaCloudStatus('checking');
    setOllamaCloudMessage('');
    try {
      const response = await fetch('/api/ollama/cloud/status');
      const data = await response.json();
      if (data?.connected === true) {
        setOllamaCloudStatus('connected');
        setOllamaCloudMessage(`${data?.count ?? data?.models?.length ?? 0} cloud models available`);
      } else {
        setOllamaCloudStatus('error');
        setOllamaCloudMessage(String(data?.error || 'Ollama Cloud is not reachable.'));
      }
    } catch {
      setOllamaCloudStatus('error');
      setOllamaCloudMessage('Ollama Cloud is not reachable.');
    }
  };

  const themes: {
    id: ThemeId;
    name: string;
    desc: string;
    previewBg: string;
    previewSurface: string;
    previewAccent: string;
    textColor: string;
  }[] = [
    {
      id: 'dark',
      name: 'Dark Slate',
      desc: 'Default dark mode with high contrast and indigo accents',
      previewBg: '#0f1115',
      previewSurface: '#171b26',
      previewAccent: '#6c7cff',
      textColor: '#e6e8ee',
    },
    {
      id: 'light',
      name: 'Light Canvas',
      desc: 'Clean, bright workspace optimized for daylight readability',
      previewBg: '#ffffff',
      previewSurface: '#f1f2f5',
      previewAccent: '#4f46e5',
      textColor: '#14161c',
    },
    {
      id: 'high-contrast',
      name: 'High Contrast',
      desc: 'Pure monochrome black with neon yellow accents for accessibility',
      previewBg: '#000000',
      previewSurface: '#151515',
      previewAccent: '#ffea00',
      textColor: '#ffffff',
    },
    {
      id: 'orbit',
      name: 'Orbit Twilight',
      desc: 'Deep purple cosmic night theme with violet highlights',
      previewBg: '#0b0d19',
      previewSurface: '#14182e',
      previewAccent: '#8b5cf6',
      textColor: '#e2e8f0',
    },
    {
      id: 'terminal',
      name: 'Terminal Matrix',
      desc: 'Phosphor green CRT matrix with monospaced amber highlights',
      previewBg: '#0c0e0c',
      previewSurface: '#161c16',
      previewAccent: '#ffb000',
      textColor: '#33ff66',
    },
    {
      id: 'spec',
      name: 'Spec Parchment',
      desc: 'Warm paper editorial aesthetic with deep navy accents',
      previewBg: '#faf7f2',
      previewSurface: '#ede5d8',
      previewAccent: '#1e3a8a',
      textColor: '#1f2421',
    },
  ];

  return (
    <div className="flex-1 flex flex-col md:flex-row h-full bg-[var(--bg)] overflow-hidden">
      {/* Settings Navigation Sidebar */}
      <nav className="w-full md:w-[240px] border-b md:border-b-0 md:border-r border-[var(--border)] bg-[var(--sidebar)] p-2 sm:p-3 flex-shrink-0 select-none overflow-x-auto md:overflow-x-visible flex md:flex-col gap-1 md:space-y-1">
        <div className="hidden md:block px-3 py-2 text-[11px] font-bold text-[var(--muted)] uppercase tracking-wider">
          Workspace Settings
        </div>

        {[
          { id: 'appearance' as const, label: 'Appearance', icon: Palette, badge: null },
          { id: 'quick-actions' as const, label: 'Quick Actions', icon: Zap, badge: 'AI' },
          { id: 'workspaces' as const, label: 'Workspaces', icon: Layout, badge: 'Roles' },
          { id: 'models' as const, label: 'Models & Ollama', icon: Cpu, badge: 'Local' },
          { id: 'network' as const, label: 'Domain & Network', icon: Globe, badge: 'Port 80' },
          { id: 'hardware' as const, label: 'Hardware & Perf', icon: Zap, badge: 'Colibri+' },
          { id: 'quantize' as const, label: 'Quantize', icon: Zap, badge: 'New' },
          { id: 'apply' as const, label: 'Apply to Files', icon: FileCode, badge: null },
          { id: 'storage' as const, label: 'Storage & Sync', icon: HardDrive, badge: 'Default' },
          { id: 'shortcuts' as const, label: 'Shortcuts & About', icon: Keyboard, badge: null },
        ].map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`flex items-center justify-between px-3 py-2 rounded-[8px] text-[13px] font-medium transition-colors text-left cursor-pointer whitespace-nowrap md:whitespace-normal ${
                isActive
                  ? 'bg-[var(--surface-2)] text-[var(--text)] font-semibold shadow-2xs'
                  : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]/50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Icon className={`w-4 h-4 ${isActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`} />
                <span>{item.label}</span>
              </div>
              {item.badge && (
                <span className="hidden md:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Main Settings Panel */}
      <main className="flex-1 overflow-y-auto p-3 sm:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] flex justify-center">
        <div className="w-full max-w-[760px] space-y-6">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
            <div>
              <h2 className="text-[20px] font-semibold text-[var(--text)] capitalize tracking-tight flex items-center gap-2">
                {activeSection === 'appearance' && 'Appearance & Themes'}
                {activeSection === 'quick-actions' && 'Quick Actions'}
                {activeSection === 'workspaces' && 'Workspace Isolation & Roles'}
                {activeSection === 'models' && 'Models & Ollama Configuration'}
                {activeSection === 'network' && 'Domain & Network Setup'}
                {activeSection === 'hardware' && 'Hardware Optimizer & Performance'}
                {activeSection === 'quantize' && 'Quantization Manager'}
                {activeSection === 'apply' && 'Apply to Files & Safety'}
                {activeSection === 'storage' && 'Storage & Cloud Sync'}
                {activeSection === 'shortcuts' && 'Keyboard Shortcuts & About'}
              </h2>
              <p className="text-[13px] text-[var(--muted)] mt-0.5">
                {activeSection === 'appearance' && 'Customize theme palettes, UI density, and text rendering.'}
                {activeSection === 'quick-actions' && 'Choose how suggested actions are selected across every workspace.'}
                {activeSection === 'workspaces' && 'Configure workspace isolation, general knowledge mode, and app scaffolding.'}
                {activeSection === 'models' && 'Manage local Ollama endpoints, auto-route intelligence, and token budgets.'}
                {activeSection === 'network' && 'Configure custom domain alias (tagaitay), standard HTTP port 80, and zero-cache builds.'}
                {activeSection === 'hardware' && 'Colibri-grade memory optimizer, layer offloading, thermal protection, and live gauges.'}
                {activeSection === 'quantize' && 'Re-quantize locally installed Ollama models to smaller formats that fit in your RTX 5070 VRAM.'}
                {activeSection === 'apply' && 'Configure atomic file modifications, backups, and diff confirmations.'}
                {activeSection === 'storage' && 'Local storage and disk-backed checkpoints are active; remote cloud sync is not connected in this build.'}
                {activeSection === 'shortcuts' && 'Quick reference for hotkeys and platform architecture details.'}
              </p>
            </div>

            {savedNotice && (
              <span className="px-2.5 py-1 rounded-[6px] bg-emerald-500/10 border border-emerald-500/30 text-[12px] text-[var(--success)] font-medium flex items-center gap-1.5 animate-in fade-in">
                <Check className="w-3.5 h-3.5" />
                <span>Saved</span>
              </span>
            )}
          </div>

          {/* 1. APPEARANCE */}
          {activeSection === 'appearance' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text)] mb-3">Color Themes</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {themes.map((t) => {
                    const isSelected = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setTheme(t.id);
                          showSaved(`Theme: ${t.name}`);
                        }}
                        className={`p-3.5 rounded-[12px] border text-left transition-all cursor-pointer flex items-start gap-3 relative ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-xs ring-1 ring-[var(--accent)]'
                            : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]'
                        }`}
                      >
                        {/* Theme preview swatch box */}
                        <div
                          className="w-10 h-10 rounded-[8px] border border-[var(--border)] flex-shrink-0 p-1 flex flex-col justify-between shadow-xs"
                          style={{ backgroundColor: t.previewBg }}
                        >
                          <div
                            className="w-full h-3 rounded-[3px]"
                            style={{ backgroundColor: t.previewSurface }}
                          />
                          <div
                            className="w-4 h-2 rounded-[2px]"
                            style={{ backgroundColor: t.previewAccent }}
                          />
                        </div>

                        <div className="flex-1 min-w-0 pr-4">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[13px] text-[var(--text)]">{t.name}</span>
                          </div>
                          <p className="text-[11px] text-[var(--muted)] mt-0.5 leading-snug">{t.desc}</p>
                        </div>

                        {isSelected && (
                          <div className="w-5 h-5 rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] flex items-center justify-center flex-shrink-0 absolute top-3.5 right-3.5 shadow-xs">
                            <Check className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Layout & Typography Options */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <h4 className="text-[13px] font-semibold text-[var(--text)]">Display Preferences</h4>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text)]">Interface Density</div>
                      <div className="text-[12px] text-[var(--muted)]">Adjust padding and item heights across panels.</div>
                    </div>
                    <div className="flex items-center p-0.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)]">
                      <button
                        type="button"
                        onClick={() => {
                          setUiDensity('comfortable');
                          showSaved('Density: Comfortable');
                        }}
                        className={`px-3 py-1 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                          uiDensity === 'comfortable'
                            ? 'bg-[var(--surface)] text-[var(--text)] font-semibold shadow-xs'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        Comfortable
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUiDensity('compact');
                          showSaved('Density: Compact');
                        }}
                        className={`px-3 py-1 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                          uiDensity === 'compact'
                            ? 'bg-[var(--surface)] text-[var(--text)] font-semibold shadow-xs'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        Compact
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Soft Code Wrap by Default"
                      description="Wrap long code lines without requiring horizontal scrolling."
                      checked={codeWrapDefault}
                      onChange={(checked) => {
                        setCodeWrapDefault(checked);
                        showSaved('Code wrap preference updated');
                      }}
                    />
                  </div>

                  <div className="pt-2 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Display Inference Speed"
                      description="Show live tokens/sec and execution latency metadata on responses."
                      checked={showTokensPerSec}
                      onChange={(checked) => {
                        setShowTokensPerSec(checked);
                        showSaved('Token speed display updated');
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. QUICK ACTIONS */}
          {activeSection === 'quick-actions' && (
            <div className="space-y-6">
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[14px] text-[var(--text)]">Contextual Quick Actions</h4>
                    <p className="text-[12px] text-[var(--muted)]">
                      Suggestions are chosen from the closest topic instead of being copied into the prompt or preview.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-[var(--border)]">
                  <ToggleSwitch
                    label="Show quick actions"
                    description="Display compact follow-up actions in Chat, Project, Image, and Video workspaces."
                    checked={quickActionSettings.enabled}
                    onChange={(checked) => {
                      updateQuickActionSettings({ enabled: checked });
                      showSaved('Quick actions updated');
                    }}
                  />

                  <div className="pt-3 border-t border-[var(--border)] grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1.5">
                      <span className="text-[12px] font-semibold text-[var(--text)]">Selection behavior</span>
                      <select
                        value={quickActionSettings.mode}
                        onChange={(event) => {
                          updateQuickActionSettings({ mode: event.target.value as typeof quickActionSettings.mode });
                          showSaved('Quick action behavior updated');
                        }}
                        className="w-full h-9 px-2.5 rounded-[7px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-hidden cursor-pointer"
                      >
                        <option value="related">Closest topic first</option>
                        <option value="random-related">Rotate related actions</option>
                        <option value="custom">Stable predefined order</option>
                      </select>
                    </label>

                    <label className="space-y-1.5">
                      <span className="text-[12px] font-semibold text-[var(--text)]">Actions to show</span>
                      <select
                        value={quickActionSettings.count}
                        onChange={(event) => {
                          updateQuickActionSettings({ count: Number(event.target.value) });
                          showSaved('Quick action count updated');
                        }}
                        className="w-full h-9 px-2.5 rounded-[7px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-hidden cursor-pointer"
                      >
                        {[3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} actions</option>)}
                      </select>
                    </label>
                  </div>

                  <div className="pt-3 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Show on empty workspaces"
                      description="Keep topic starters visible before the first message is sent."
                      checked={quickActionSettings.showOnEmptyWorkspace}
                      onChange={(checked) => {
                        updateQuickActionSettings({ showOnEmptyWorkspace: checked });
                        showSaved('Empty workspace suggestions updated');
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. WORKSPACES & ISOLATION */}
          {activeSection === 'workspaces' && (
            <div className="space-y-6">
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                    <Shield className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[14px] text-[var(--text)]">Workspace Role Isolation</h4>
                    <p className="text-[12px] text-[var(--muted)]">
                      Strict functional boundaries prevent workspaces from interfering with each other.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div className="p-3.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] space-y-1.5">
                    <div className="flex items-center gap-2">
                      <MessageCircle className="w-4 h-4 text-[var(--accent)]" />
                      <span className="font-semibold text-[13px] text-[var(--text)]">Chat Workspace</span>
                      <span className="px-1.5 py-0.2 rounded-[4px] bg-[var(--surface)] text-[var(--accent)] text-[10px] font-medium">
                        General Knowledge
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                      Dedicated purely to general knowledge, algorithms, reasoning, math, science, and Q&amp;A. Never prompts for Windows paths or launches mobile simulators.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] space-y-1.5">
                    <div className="flex items-center gap-2">
                      <FolderGit2 className="w-4 h-4 text-emerald-500" />
                      <span className="font-semibold text-[13px] text-[var(--text)]">Project Workspace</span>
                      <span className="px-1.5 py-0.2 rounded-[4px] bg-[var(--surface)] text-emerald-500 text-[10px] font-medium">
                        App Builder
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                      Dedicated to building mobile &amp; web apps, locking local Windows directory paths, managing project file trees, and live mobile simulator previews.
                    </p>
                  </div>
                </div>
              </div>

              {/* Startup Workspace Selection */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <h4 className="text-[13px] font-semibold text-[var(--text)]">Default Startup Workspace</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { id: 'chat' as const, label: 'Chat (General Knowledge)', desc: 'Instant Q&A without scaffolding files' },
                    { id: 'project' as const, label: 'Project (App Builder)', desc: 'Opens target Windows path and project files' },
                  ].map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => {
                        setActiveWorkspace(ws.id);
                        showSaved(`Startup workspace: ${ws.label}`);
                      }}
                      className={`p-3 rounded-[10px] border text-left cursor-pointer transition-all ${
                        activeWorkspace === ws.id
                          ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-2xs'
                          : 'border-[var(--border)] hover:bg-[var(--surface-2)]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold text-[12px] text-[var(--text)]">
                        <span>{ws.label}</span>
                        {activeWorkspace === ws.id && (
                          <Check className="w-4 h-4 text-[var(--accent)]" />
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--muted)] mt-1">{ws.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-[13px] font-semibold text-[var(--text)]">Primary Project Language</h4>
                    <p className="text-[11px] text-[var(--muted)] mt-1 leading-relaxed">
                      Sets the default language shown during project creation and beside the project name. It guides AI output but never blocks mixed-language projects.
                    </p>
                  </div>
                  <ProjectLanguagePicker
                    value={preferredProjectLanguage}
                    onChange={(language) => {
                      setPreferredProjectLanguage(language);
                      showSaved('Project language saved');
                    }}
                    className="w-[170px] flex-shrink-0"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 3. MODELS & OLLAMA */}
          {activeSection === 'models' && (
            <div className="space-y-6">
              {/* Ollama Local Server Configuration */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                      <Server className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-semibold text-[14px] text-[var(--text)]">Local Ollama Runtime</h4>
                      <p className="text-[12px] text-[var(--muted)]">
                        Connects to your local Ollama daemon for offline GPU inference.
                      </p>
                    </div>
                  </div>

                  <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    ollamaStatus === 'connected'
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                      : ollamaStatus === 'checking'
                      ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                      : 'bg-red-500/10 text-red-500 border-red-500/20'
                  }`}>
                    <span className={`w-2 h-2 rounded-full ${
                      ollamaStatus === 'connected'
                        ? 'bg-emerald-500 animate-pulse'
                        : ollamaStatus === 'checking'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-red-500'
                    }`} />
                    <span>
                      {ollamaStatus === 'connected'
                        ? 'Running'
                        : ollamaStatus === 'checking'
                        ? 'Checking...'
                        : 'Not reachable'}
                    </span>
                  </span>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                  <label className="text-[12px] font-semibold text-[var(--text)] block">
                    Ollama Base URL
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={ollamaEndpoint}
                      onChange={(e) => setOllamaEndpoint(e.target.value)}
                      className="flex-1 h-9 px-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] font-mono text-[var(--text)] outline-hidden focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={testOllamaConnection}
                      disabled={ollamaStatus === 'checking'}
                      className="px-3.5 h-9 rounded-[8px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${ollamaStatus === 'checking' ? 'animate-spin text-[var(--accent)]' : ''}`} />
                      <span>{ollamaStatus === 'checking' ? 'Testing...' : 'Test Connection'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setOllamaStatus('checking');
                        showSaved('Attempting Ollama recovery...');
                        
                        try {
                          // First attempt: restart
                          const response = await fetch('/api/ollama/restart', {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json',
                              'X-Session-Token': sessionStorage.getItem('tagai_session_token') || ''
                            }
                          });
                          
                          const data = await response.json();
                          
                          if (data.success) {
                            // Wait 2 seconds and verify connection
                            await new Promise(resolve => setTimeout(resolve, 2000));
                            
                            const verifyResponse = await fetch(`/api/ollama/status?endpoint=${encodeURIComponent(ollamaEndpoint)}`);
                            const verifyData = await verifyResponse.json();
                            
                            if (verifyData?.connected === true) {
                              setOllamaStatus('connected');
                              showSaved('Ollama recovered and connected');
                            } else {
                              setOllamaStatus('offline');
                              showSaved('Ollama restarted but still not responding. Check if Ollama is installed.');
                            }
                          } else {
                            setOllamaStatus('offline');
                            showSaved(data.message || 'Recovery failed. Ollama may not be installed or needs manual restart.');
                          }
                        } catch (error: any) {
                          setOllamaStatus('offline');
                          showSaved('Recovery failed: ' + (error?.message || 'Network error'));
                        }
                      }}
                      disabled={ollamaStatus === 'checking'}
                      className="px-3.5 h-9 rounded-[8px] bg-orange-600 hover:bg-orange-700 text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                      title="Restart Ollama daemon if it's not responding"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Recovery</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--muted)]">
                    Default port for Ollama on Windows/Linux is 11434. Cross-Origin requests are handled natively.
                  </p>
                  <div className={`mt-2 p-2 rounded-[8px] border ${
                    directLocalEnabled
                      ? 'bg-emerald-500/10 border-emerald-500/20'
                      : 'bg-amber-500/10 border-amber-500/20'
                  }`}>
                    <p className={`text-[11px] ${
                      directLocalEnabled
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}>
                      {directLocalEnabled ? (
                        <>
                          <strong>Direct Connectivity Active:</strong> Ollama daemon pre-flight checks are bypassed. Local requests are routed directly to <span className="font-mono">{directLocalEndpoint}</span> without requiring the background daemon service.
                        </>
                      ) : (
                        <>
                          <strong>Note:</strong> By default, TagAI checks the local Ollama daemon service. To connect directly to local models without checking the daemon service first, enable <strong>Direct Local AI Model Connectivity</strong> below.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {/* Direct Local AI Model Connectivity (Bypass Daemon) */}
              <div className={`p-4 rounded-[12px] border transition-all space-y-4 ${
                directLocalEnabled
                  ? 'bg-[var(--surface)] border-[var(--accent)]/50 shadow-sm ring-1 ring-[var(--accent)]/20'
                  : 'bg-[var(--surface)] border-[var(--border)]'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-8 h-8 rounded-[8px] flex items-center justify-center flex-shrink-0 transition-colors ${
                      directLocalEnabled
                        ? 'bg-[var(--accent)] text-white shadow-xs'
                        : 'bg-[var(--surface-2)] text-[var(--muted)]'
                    }`}>
                      <Zap className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-[14px] text-[var(--text)]">Direct Local AI Model Connectivity</h4>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-[4px] font-mono font-medium ${
                          directLocalEnabled
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-[var(--surface-2)] text-[var(--muted)]'
                        }`}>
                          {directLocalEnabled ? 'Bypass Daemon: Active' : 'Optional'}
                        </span>
                      </div>
                      <p className="text-[12px] text-[var(--muted)]">
                        Direct connection to local AI models. Will not check or require Ollama daemon service and works even when not connected to Ollama daemon.
                      </p>
                    </div>
                  </div>

                  <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    !directLocalEnabled
                      ? 'bg-[var(--surface-2)] text-[var(--muted)] border-[var(--border)]'
                      : directLocalStatus === 'connected'
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                      : directLocalStatus === 'checking'
                      ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                      : 'bg-red-500/10 text-red-500 border-red-500/20'
                  }`}>
                    <span className={`w-2 h-2 rounded-full ${
                      !directLocalEnabled
                        ? 'bg-[var(--muted)]'
                        : directLocalStatus === 'connected'
                        ? 'bg-emerald-500 animate-pulse'
                        : directLocalStatus === 'checking'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-red-500'
                    }`} />
                    <span>
                      {!directLocalEnabled
                        ? 'Standard Mode (Daemon Checked)'
                        : directLocalStatus === 'connected'
                        ? 'Direct Connected (Daemon Bypassed)'
                        : directLocalStatus === 'checking'
                        ? 'Testing Direct Connection...'
                        : 'Direct Server Offline'}
                    </span>
                  </span>
                </div>

                <div className="pt-2 border-t border-[var(--border)] space-y-3">
                  <ToggleSwitch
                    label="Direct Connection to Local AI Models (Bypass Daemon Check)"
                    description="When enabled, TagAI will not check or attempt to start the Ollama background daemon. All local inference and model requests are sent directly to the configured endpoint below."
                    checked={directLocalEnabled}
                    onChange={(checked) => {
                      setDirectLocalEnabled(checked);
                      showSaved(checked ? 'Direct Local Connectivity Enabled (Ollama daemon check bypassed)' : 'Direct Connectivity Disabled (Daemon check restored)');
                      if (checked) {
                        setTimeout(() => testDirectLocalConnection(), 50);
                      }
                    }}
                  />

                  {directLocalEnabled && (
                    <div className="space-y-4 pt-3 border-t border-[var(--border)]/70">
                      {/* Endpoint URL Input */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-semibold text-[var(--text)]">
                            Direct Local Server Endpoint
                          </label>
                          <span className="text-[11px] text-[var(--muted)]">
                            Ollama HTTP, LM Studio, llama.cpp, LocalAI, or vLLM
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={directLocalEndpoint}
                            onChange={(e) => setDirectLocalEndpoint(e.target.value)}
                            placeholder="http://127.0.0.1:11434"
                            className="flex-1 h-9 px-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] font-mono text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                          <button
                            type="button"
                            onClick={testDirectLocalConnection}
                            disabled={directLocalStatus === 'checking'}
                            className="px-3.5 h-9 rounded-[8px] bg-[var(--accent)] hover:opacity-90 text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-opacity disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${directLocalStatus === 'checking' ? 'animate-spin' : ''}`} />
                            <span>{directLocalStatus === 'checking' ? 'Testing...' : 'Test Direct'}</span>
                          </button>
                        </div>

                        {/* Quick Presets */}
                        <div className="flex items-center gap-1.5 flex-wrap pt-1">
                          <span className="text-[11px] text-[var(--muted)] mr-1">Presets:</span>
                          {[
                            { label: 'Ollama Direct (:11434)', url: 'http://127.0.0.1:11434', protocol: 'ollama' as const },
                            { label: 'LM Studio (:1234)', url: 'http://127.0.0.1:1234/v1', protocol: 'openai' as const },
                            { label: 'llama.cpp Server (:8080)', url: 'http://127.0.0.1:8080/v1', protocol: 'openai' as const },
                            { label: 'LocalAI (:5000)', url: 'http://127.0.0.1:5000/v1', protocol: 'openai' as const },
                            { label: 'vLLM (:8000)', url: 'http://127.0.0.1:8000/v1', protocol: 'openai' as const },
                          ].map((preset) => (
                            <button
                              key={preset.url}
                              type="button"
                              onClick={() => {
                                setDirectLocalEndpoint(preset.url);
                                setDirectLocalProtocol(preset.protocol);
                                showSaved(`Set direct endpoint to ${preset.label}`);
                              }}
                              className={`px-2 py-0.5 rounded-[5px] text-[10px] font-mono border transition-colors cursor-pointer ${
                                directLocalEndpoint === preset.url
                                  ? 'bg-[var(--accent)]/15 border-[var(--accent)] text-[var(--accent)] font-semibold'
                                  : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Protocol Selection */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1.5">
                          <label className="text-[12px] font-semibold text-[var(--text)] block">
                            Direct Protocol / Compatibility
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                            {[
                              { id: 'auto' as const, label: 'Auto-Detect', desc: 'Auto fallback' },
                              { id: 'ollama' as const, label: 'Ollama API', desc: '/api/chat' },
                              { id: 'openai' as const, label: 'OpenAI API', desc: '/v1/chat' },
                            ].map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setDirectLocalProtocol(p.id);
                                  showSaved(`Protocol set to ${p.label}`);
                                }}
                                className={`p-2 rounded-[8px] border text-left transition-colors cursor-pointer ${
                                  directLocalProtocol === p.id
                                    ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]'
                                    : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]'
                                }`}
                              >
                                <div className="text-[11px] font-medium leading-tight">{p.label}</div>
                                <div className="text-[9px] text-[var(--muted)] font-mono mt-0.5">{p.desc}</div>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[12px] font-semibold text-[var(--text)] block">
                            Direct Fallback Model Name <span className="text-[var(--muted)] font-normal">(optional)</span>
                          </label>
                          <input
                            type="text"
                            value={directLocalModel}
                            onChange={(e) => setDirectLocalModel(e.target.value)}
                            placeholder="e.g. qwen2.5-coder, llama3, or default"
                            className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] font-mono text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                          <p className="text-[10px] text-[var(--muted)]">
                            Used when your local server requires an explicit model name not present in TagAI's catalog.
                          </p>
                        </div>
                      </div>

                      {/* Status Message and Discovered Models */}
                      {directLocalMessage && (
                        <div className={`p-2.5 rounded-[8px] text-[11px] flex items-start gap-2 border ${
                          directLocalStatus === 'connected'
                            ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                            : 'bg-red-500/10 border-red-500/20 text-red-600 dark:text-red-400'
                        }`}>
                          {directLocalStatus === 'connected' ? (
                            <Check className="w-4 h-4 flex-shrink-0 mt-0.5" />
                          ) : (
                            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div>{directLocalMessage}</div>
                            {directDiscoveredModels.length > 0 && (
                              <div className="mt-1.5 pt-1.5 border-t border-emerald-500/20 flex items-center gap-1 flex-wrap">
                                <span className="text-[10px] font-semibold">Discovered:</span>
                                {directDiscoveredModels.slice(0, 8).map((m) => (
                                  <span key={m} className="px-1.5 py-0.2 rounded-[4px] bg-emerald-500/20 text-[10px] font-mono">
                                    {m}
                                  </span>
                                ))}
                                {directDiscoveredModels.length > 8 && (
                                  <span className="text-[10px] text-[var(--muted)]">+{directDiscoveredModels.length - 8} more</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Direct Connectivity Explainer */}
                      <div className="p-2.5 rounded-[8px] bg-[var(--accent)]/5 border border-[var(--accent)]/20 text-[11px] text-[var(--muted)] leading-relaxed space-y-1">
                        <div className="font-semibold text-[var(--text)] flex items-center gap-1">
                          <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>How Direct Local AI Connectivity works:</span>
                        </div>
                        <p>
                          1. <strong>No Daemon Check:</strong> TagAI will never attempt to spawn, verify, or restart the background Ollama daemon process.
                        </p>
                        <p>
                          2. <strong>Works without Ollama daemon:</strong> Connects straight to any running HTTP server on the given address (Ollama server, LM Studio local server, llama.cpp / llama-server, LocalAI, vLLM).
                        </p>
                        <p>
                          3. <strong>Immediate Inference:</strong> Chat queries and project code generation bypass pre-flight daemon availability gates and talk directly to your model server.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Ollama Cloud */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                      <Globe className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-semibold text-[14px] text-[var(--text)]">Ollama Cloud</h4>
                      <p className="text-[12px] text-[var(--muted)]">
                        Runs large models (gpt-oss:120b, kimi-k3, deepseek-v4.1-flash) on ollama.com. Requires an API key; cloud usage follows your Ollama plan.
                      </p>
                    </div>
                  </div>

                  <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    ollamaCloudStatus === 'connected'
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                      : ollamaCloudStatus === 'checking'
                        ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                        : ollamaCloudStatus === 'error'
                          ? 'bg-red-500/10 text-red-500 border-red-500/20'
                          : activeOllamaCloudKey?.lastStatus === 'valid'
                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                            : activeOllamaCloudKey
                              ? 'bg-[var(--surface-2)] text-[var(--muted)] border-[var(--border)]'
                              : 'bg-red-500/10 text-red-500 border-red-500/20'
                  }`}>
                    <span className={`w-2 h-2 rounded-full ${
                      ollamaCloudStatus === 'connected'
                        ? 'bg-emerald-500 animate-pulse'
                        : ollamaCloudStatus === 'checking'
                          ? 'bg-amber-500 animate-pulse'
                          : activeOllamaCloudKey?.lastStatus === 'valid'
                            ? 'bg-emerald-500'
                            : activeOllamaCloudKey
                              ? 'bg-[var(--muted)]'
                              : 'bg-red-500'
                    }`} />
                    <span>
                      {ollamaCloudStatus === 'checking'
                        ? 'Checking...'
                        : ollamaCloudStatus === 'connected'
                          ? 'Connected'
                          : ollamaCloudStatus === 'error'
                            ? 'Not reachable'
                            : activeOllamaCloudKey?.lastStatus === 'valid'
                              ? `${activeOllamaCloudKey.name} · Valid`
                              : activeOllamaCloudKey
                                ? 'Key saved'
                                : 'No keys added'}
                    </span>
                  </span>
                </div>

                <div className="space-y-3 pt-2 border-t border-[var(--border)]">
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <label className="text-[12px] font-semibold text-[var(--text)] block">
                        New Ollama Cloud Key Name <span className="text-[var(--muted)] font-normal">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={ollamaCloudNewName}
                        onChange={(e) => setOllamaCloudNewName(e.target.value)}
                        placeholder={ollamaCloudKeys.length > 0 ? 'e.g. Work laptop' : 'e.g. Default'}
                        className="mt-1 w-full h-8 px-2.5 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="text-[12px] font-semibold text-[var(--text)] block">
                        Ollama Cloud API Key
                      </label>
                      <input
                        type="password"
                        value={ollamaCloudNewKey}
                        onChange={(e) => setOllamaCloudNewKey(e.target.value)}
                        placeholder="Paste your OLLAMA_API_KEY"
                        disabled={ollamaCloudBusy}
                        className="mt-1 w-full h-9 px-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] font-mono text-[var(--text)] outline-none focus:border-[var(--accent)] disabled:opacity-60"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addOllamaCloudKey}
                      disabled={ollamaCloudBusy || !ollamaCloudNewKey.trim()}
                      className="px-3.5 h-9 rounded-[8px] bg-[var(--accent)] hover:opacity-90 text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer transition-opacity disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Key
                    </button>
                  </div>

                  {ollamaCloudKeys.length > 0 && (
                    <div className="space-y-2">
                      {ollamaCloudKeys.map((entry) => {
                        const entryStatusColor = entry.lastStatus === 'valid'
                          ? 'bg-emerald-500'
                          : entry.lastStatus === 'invalid'
                            ? 'bg-red-500'
                            : 'bg-[var(--muted)]';
                        const entryStatusText = entry.lastStatus === 'valid'
                          ? 'Valid'
                          : entry.lastStatus === 'invalid'
                            ? 'Rejected'
                            : 'Unverified';
                        return (
                          <div
                            key={entry.id}
                            className={`p-2.5 rounded-[8px] border flex items-center justify-between gap-2 ${
                              entry.active
                                ? 'border-[var(--accent)] bg-[var(--accent)]/5'
                                : 'border-[var(--border)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-[12px] font-semibold text-[var(--text)] truncate">{entry.name}</span>
                                {entry.active && <span className="text-[9px] px-1.5 py-0.2 rounded-[4px] bg-[var(--accent)] text-white font-bold tracking-tight">ACTIVE</span>}
                              </div>
                              <div className="text-[11px] text-[var(--muted)] font-mono truncate">{entry.maskedKey}</div>
                              <div className="text-[10px] text-[var(--muted)] mt-0.5">
                                {entry.lastStatus ? `${entryStatusText} · ${entry.lastCheckedAt ? new Date(entry.lastCheckedAt).toLocaleString() : ''}` : 'Not tested yet'}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button
                                type="button"
                                onClick={() => activateOllamaCloudKey(entry.id)}
                                disabled={entry.active || ollamaCloudBusy}
                                className="px-2 py-1 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--border)] text-[10px] font-medium text-[var(--text)] disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <Check className="w-3 h-3" />
                                Use
                              </button>
                              <button
                                type="button"
                                onClick={() => testOllamaCloudKey(entry.id)}
                                disabled={ollamaCloudBusy}
                                className="px-2 py-1 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--border)] text-[10px] font-medium text-[var(--text)] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteOllamaCloudKey(entry.id)}
                                disabled={ollamaCloudBusy}
                                className="px-2 py-1 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] hover:bg-red-500/10 hover:text-red-500 text-[10px] font-medium text-[var(--text)] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1"
                                title="Delete key"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={testOllamaCloud}
                      disabled={ollamaCloudStatus === 'checking' || !activeOllamaCloudKey}
                      className="px-3.5 h-9 rounded-[8px] bg-[var(--surface-2)] hover:bg-[var(--border)] border border-[var(--border)] text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${ollamaCloudStatus === 'checking' ? 'animate-spin text-[var(--accent)]' : ''}`} />
                      <span>{ollamaCloudStatus === 'checking' ? 'Testing...' : 'Test Cloud'}</span>
                    </button>
                    <p className="text-[11px] text-[var(--muted)]">
                      Create a key at <span className="font-mono text-[var(--accent)]">ollama.com/settings/keys</span>. Cloud usage follows your Ollama plan limits; local models keep working without a key.
                    </p>
                  </div>
                  {ollamaCloudMessage && (
                    <p className={`text-[11px] ${ollamaCloudStatus === 'error' ? 'text-red-500' : 'text-[var(--success)]'}`}>
                      {ollamaCloudMessage}
                    </p>
                  )}
                </div>
              </div>

              {/* Models Quotas & Auto-Route */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <h4 className="text-[13px] font-semibold text-[var(--text)]">Inference &amp; Auto-Routing</h4>

                <div className="space-y-4">
                  <ToggleSwitch
                    label="Free Models Only Lock"
                    description="Hide any cloud API that requires paid billing tokens. Guarantees 100% cost-free operation."
                    checked={freeModelsOnly}
                    onChange={(checked) => {
                      setFreeModelsOnly(checked);
                      showSaved('Free Models filter updated');
                    }}
                  />

                  <div className="pt-2 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Auto-Route Tasks to Best Model"
                      description="Automatically routes code generation to Qwen 2.5 Coder and general reasoning to Llama 3.2 based on prompt context."
                      checked={autoRouteEnabled}
                      onChange={(checked) => {
                        setAutoRouteEnabled(checked);
                        showSaved('Auto-Route preference updated');
                      }}
                    />
                  </div>

                  <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text)]">Context Window Budget</div>
                      <div className="text-[12px] text-[var(--muted)]">Maximum context length reserved in GPU VRAM.</div>
                    </div>
                    <select
                      value={maxContextTokens}
                      onChange={(e) => {
                        setMaxContextTokens(e.target.value);
                        showSaved(`Context window: ${e.target.value} tokens`);
                      }}
                      className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] font-mono outline-hidden cursor-pointer"
                    >
                      <option value="4096">4,096 tokens (0.45 GB VRAM)</option>
                      <option value="8192">8,192 tokens (0.85 GB VRAM)</option>
                      <option value="16384">16,384 tokens (1.65 GB VRAM)</option>
                      <option value="32768">32,768 tokens (3.20 GB VRAM)</option>
                    </select>
                  </div>

                  <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text)]">Model Request Timeout</div>
                      <div className="text-[12px] text-[var(--muted)]">Maximum seconds allowed for generation and automatic repair before TagAI tries another installed model.</div>
                    </div>
                    <select
                      value={requestTimeoutSeconds}
                      onChange={(e) => {
                        setRequestTimeoutSeconds(e.target.value);
                        showSaved(`Model timeout: ${e.target.value} seconds`);
                      }}
                      className="h-8 px-2.5 rounded-[6px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] font-mono outline-hidden cursor-pointer"
                    >
                      <option value="30">30 seconds</option>
                      <option value="60">60 seconds</option>
                      <option value="90">90 seconds</option>
                      <option value="120">120 seconds</option>
                      <option value="180">180 seconds</option>
                      <option value="300">300 seconds</option>
                      <option value="600">600 seconds</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. APPLY TO FILES */}
          {activeSection === 'apply' && (
            <div className="space-y-6">
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                    <FileCode className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[14px] text-[var(--text)]">Atomic File Safety</h4>
                    <p className="text-[12px] text-[var(--muted)]">
                      Control how code modifications from assistant messages apply to local project files.
                    </p>
                  </div>
                </div>

                <div className="space-y-4 pt-2 border-t border-[var(--border)]">
                  <ToggleSwitch
                    label="Confirmation Before Modifying Files"
                    description="Always show interactive diff preview before writing generated code changes to disk."
                    checked={askBeforeApply}
                    onChange={(checked) => {
                      setAskBeforeApply(checked);
                      showSaved('Confirmation policy updated');
                    }}
                  />

                  <div className="pt-2 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Create Automatic .bak Backup Files"
                      description="Create a timestamped .bak file before overwriting any source file on disk."
                      checked={autoCreateBakFiles}
                      onChange={(checked) => {
                        setAutoCreateBakFiles(checked);
                        showSaved('Backup policy updated');
                      }}
                    />
                  </div>

                  <div className="pt-2 border-t border-[var(--border)]">
                    <ToggleSwitch
                      label="Auto-Format on Apply"
                      description="Run Prettier and ESLint formatting automatically on updated files."
                      checked={autoFormatCode}
                      onChange={(checked) => {
                        setAutoFormatCode(checked);
                        showSaved('Auto-format updated');
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Protected Paths */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <h4 className="text-[13px] font-semibold text-[var(--text)]">Protected File Paths</h4>
                <p className="text-[12px] text-[var(--muted)]">
                  TagAI will never overwrite files matching these patterns under any circumstance.
                </p>
                <div className="p-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] font-mono text-[12px] text-[var(--text)] space-y-1">
                  <div>.env</div>
                  <div>.env.local</div>
                  <div>.git/**/*</div>
                  <div>node_modules/**/*</div>
                  <div>*.pem, *.key</div>
                </div>
              </div>
            </div>
          )}

          {/* 5. STORAGE & CLOUD SYNC */}
          {activeSection === 'storage' && (
            <>
              {/* Default Project Folder Setting */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
                    <FolderGit2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[14px] text-[var(--text)]">Default Project Folder</h4>
                    <p className="text-[12px] text-[var(--muted)]">
                      Set the default location where new projects will be created.
                    </p>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                  <label className="text-[12px] font-semibold text-[var(--text)] block">
                    Project Folder Path
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={defaultProjectFolder}
                      onChange={(e) => {
                        setDefaultProjectFolder(e.target.value);
                        showSaved('Default project folder updated');
                      }}
                      placeholder="C:\Projects"
                      className="flex-1 h-9 px-3 rounded-[8px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] font-mono text-[var(--text)] outline-hidden focus:border-[var(--accent)]"
                    />
                  </div>
                  <p className="text-[11px] text-[var(--muted)]">
                    This folder will be used as the default starting location when creating new projects.
                  </p>
                </div>
              </div>
              
              <StorageSyncSection />
            </>
          )}

          {/* DOMAIN & NETWORK SETUP */}
          {activeSection === 'network' && <DomainNetworkSection showSaved={showSaved} />}

          {/* 5.1 HARDWARE OPTIMIZER */}
          {activeSection === 'hardware' && <HardwareSection />}

          {/* 5.2 QUANTIZE MANAGER */}
          {activeSection === 'quantize' && <QuantizePage />}

          {/* 6. SHORTCUTS & ABOUT */}
          {activeSection === 'shortcuts' && (
            <div className="space-y-6">
              {/* Keyboard Shortcuts Cheatsheet */}
              <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <h4 className="text-[13px] font-semibold text-[var(--text)] flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-[var(--accent)]" />
                  <span>Global Keyboard Shortcuts</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px] pt-1">
                  {[
                    { key: 'Ctrl + K / Cmd + K', label: 'Command Palette' },
                    { key: 'Ctrl + B / Cmd + B', label: 'Toggle Sidebar' },
                    { key: 'Ctrl + / / Cmd + /', label: 'Model Picker Popover' },
                    { key: 'Ctrl + + / Ctrl + -', label: 'Zoom In / Out' },
                    { key: 'Ctrl + 0', label: 'Reset Zoom (100%)' },
                    { key: 'Ctrl + Shift + S', label: 'Sync Workspace' },
                  ].map((s) => (
                    <div
                      key={s.key}
                      className="flex items-center justify-between p-2 rounded-[6px] bg-[var(--surface-2)]"
                    >
                      <span className="text-[var(--text)] font-medium">{s.label}</span>
                      <kbd className="px-2 py-0.5 rounded-[4px] bg-[var(--bg)] border border-[var(--border)] font-mono text-[11px] text-[var(--muted)]">
                        {s.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              {/* About TagAI & Privacy Pledge */}
              <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] flex items-center justify-center font-bold text-[14px]">
                    T
                  </div>
                  <div>
                    <h4 className="font-semibold text-[15px] text-[var(--text)]">TagAI Architecture</h4>
                    <p className="text-[12px] text-[var(--muted)]">Version 2.4.0 &bull; Local-First Architecture</p>
                  </div>
                </div>

                <div className="text-[13px] text-[var(--muted)] space-y-2 leading-relaxed pt-2 border-t border-[var(--border)]">
                  <p>
                    <strong className="text-[var(--text)]">Local-First Storage:</strong> All chat sessions, code projects, settings, and memory calculations are stored directly on your computer.
                  </p>
                  <p>
                    <strong className="text-[var(--text)]">Zero Telemetry:</strong> TagAI contains no background analytics, trackers, or usage reporting. Everything remains completely private.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
