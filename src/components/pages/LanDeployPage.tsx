import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Wifi,
  WifiOff,
  Play,
  Square,
  RefreshCw,
  Copy,
  Check,
  Shield,
  ShieldOff,
  Monitor,
  Smartphone,
  Network,
  Info,
  AlertTriangle,
  ChevronDown,
  KeyRound,
  Globe,
  Lock,
  Terminal,
} from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────────
interface LanInterface {
  name: string;
  address: string;
  family: string;
  isWifiOrEthernet?: boolean;
}

interface LanStatus {
  active: boolean;
  address: string;
  port: number;
  startedAt: string;
  accessCode: string;
  accessCodeEnabled: boolean;
  availableInterfaces: LanInterface[];
  lanUrl: string | null;
  settings: {
    preferredIp: string;
    preferredPort: number;
    accessCodeEnabled: boolean;
    autoStart?: boolean;
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback((text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    }).catch(() => { /* ignore */ });
  }, []);
  return { copied, copy };
}

/** Minimal inline QR placeholder with direct URL representation. */
const QRDisplay: React.FC<{ url: string; size?: number }> = ({ url, size = 160 }) => {
  return (
    <div className="flex flex-col items-center gap-2" style={{ width: size, margin: '0 auto' }}>
      <div
        className="rounded-[12px] border-2 border-[var(--border)] bg-white flex items-center justify-center shadow-xs overflow-hidden"
        style={{ width: size, height: size }}
      >
        <div className="flex flex-col items-center gap-1.5 p-3 text-center">
          <div className="w-10 h-10 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center">
            <Globe className="w-5 h-5 text-indigo-600" />
          </div>
          <span className="text-[10px] font-mono font-bold text-slate-800 break-all leading-tight">
            {url.replace(/^http:\/\//, '')}
          </span>
          <span className="text-[9px] text-slate-500 font-medium">Local Wi-Fi Address</span>
        </div>
      </div>
      <p className="text-[10px] text-[var(--muted)] text-center leading-tight">
        Open on mobile or laptop in browser
      </p>
    </div>
  );
};

// ── Main Page ──────────────────────────────────────────────────────────────────
export const LanDeployPage: React.FC = () => {
  const [status, setStatus] = useState<LanStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [unblockingFirewall, setUnblockingFirewall] = useState(false);
  const [firewallMessage, setFirewallMessage] = useState<string | null>(null);

  // Settings
  const [selectedIp, setSelectedIp] = useState('');
  const [selectedPort, setSelectedPort] = useState(3080);
  const [accessCodeEnabled, setAccessCodeEnabled] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  const { copied, copy } = useCopy();
  const pollRef = useRef<number | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/lan/status');
      if (!res.ok) return;
      const data: LanStatus = await res.json();
      setStatus(data);
      if (!selectedIp && data.availableInterfaces.length > 0) {
        // Pick the top recommended interface (Wi-Fi or Ethernet)
        setSelectedIp(data.settings.preferredIp || data.availableInterfaces[0].address);
      }
      setSelectedPort(data.settings.preferredPort || 3080);
      setAccessCodeEnabled(data.settings.accessCodeEnabled ?? true);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, [selectedIp]);

  useEffect(() => {
    void fetchStatus();
    pollRef.current = window.setInterval(fetchStatus, 4000);
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, [fetchStatus]);

  const handleStart = async () => {
    setStarting(true);
    try {
      const res = await fetch('/api/lan/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: selectedIp, port: selectedPort, accessCodeEnabled }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.message || 'Failed to start LAN access.');
      } else {
        await fetchStatus();
      }
    } catch (e: any) {
      alert(e?.message || 'Network error starting LAN access.');
    } finally {
      setStarting(false);
    }
  };

  const handleStop = async () => {
    setStopping(true);
    try {
      await fetch('/api/lan/stop', { method: 'POST' });
      await fetchStatus();
    } catch { /* ignore */ } finally {
      setStopping(false);
    }
  };

  const handleRegenerateCode = async () => {
    setRegenerating(true);
    try {
      const res = await fetch('/api/lan/regenerate-code', { method: 'POST' });
      const data = await res.json();
      if (data.ok) setStatus((prev) => prev ? { ...prev, accessCode: data.accessCode } : prev);
    } catch { /* ignore */ } finally {
      setRegenerating(false);
    }
  };

  const handleUnblockFirewall = async () => {
    setUnblockingFirewall(true);
    setFirewallMessage(null);
    try {
      const res = await fetch('/api/lan/firewall-unblock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: selectedPort }),
      });
      const data = await res.json();
      setFirewallMessage(data.message || 'Firewall command executed.');
      setTimeout(() => setFirewallMessage(null), 10000);
    } catch (e: any) {
      setFirewallMessage(e?.message || 'Could not trigger firewall helper.');
    } finally {
      setUnblockingFirewall(false);
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tagai_lan_preferred_ip: selectedIp,
          tagai_lan_port: selectedPort,
          tagai_lan_access_code_enabled: accessCodeEnabled,
        }),
      });
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2500);
    } catch { /* ignore */ } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center h-full">
        <RefreshCw className="w-6 h-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  const isActive = status?.active ?? false;
  const lanUrl = status?.lanUrl ?? null;
  const interfaces = status?.availableInterfaces ?? [];
  const hasInterfaces = interfaces.length > 0;

  const powershellFirewallCmd = `New-NetFirewallRule -DisplayName "TagAI LAN Access (${selectedPort})" -Direction Inbound -LocalPort ${selectedPort},3000 -Protocol TCP -Action Allow`;

  return (
    <div className="flex-1 overflow-y-auto h-full bg-[var(--bg)]">
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">

        {/* ── Page Header ── */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-[var(--accent)]/15 border border-[var(--accent)]/30 flex items-center justify-center flex-shrink-0">
            <Network className="w-5 h-5 text-[var(--accent)]" />
          </div>
          <div>
            <h1 className="text-[18px] font-semibold text-[var(--text)]">LAN Deploy &amp; Local Network Access</h1>
            <p className="text-[12px] text-[var(--muted)]">Access TagAI workspace from any phone, tablet, or laptop on the same Wi-Fi</p>
          </div>
        </div>

        {/* ── Live Status Card ── */}
        <div className={`rounded-[14px] border p-5 transition-colors ${
          isActive
            ? 'border-emerald-500/40 bg-emerald-500/8'
            : 'border-[var(--border)] bg-[var(--surface)]'
        }`}>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              {isActive
                ? <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center"><Wifi className="w-5 h-5 text-emerald-400" /></div>
                : <div className="w-10 h-10 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center"><WifiOff className="w-5 h-5 text-[var(--muted)]" /></div>
              }
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-[14px] font-semibold text-[var(--text)]">
                    {isActive ? 'LAN Access Active' : 'LAN Access Off'}
                  </p>
                  {isActive && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 animate-pulse">
                      BROADCASTING
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--muted)] mt-0.5">
                  {isActive
                    ? `Listening on all interfaces (port ${status?.port}) · Preferred URL: ${lanUrl}`
                    : 'Only accessible from this PC (127.0.0.1)'
                  }
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              {isActive ? (
                <button
                  type="button"
                  onClick={handleStop}
                  disabled={stopping}
                  className="px-3.5 py-1.5 rounded-[8px] bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  {stopping ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                  Stop LAN Access
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStart}
                  disabled={starting || !hasInterfaces}
                  className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors hover:opacity-90 shadow-xs"
                >
                  {starting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  {starting ? 'Starting…' : 'Start LAN Access'}
                </button>
              )}
            </div>
          </div>

          {/* Active Details Panel */}
          {isActive && lanUrl && (
            <div className="mt-5 space-y-4 pt-4 border-t border-emerald-500/20">
              {/* URL Banner */}
              <div className="flex items-center gap-2 p-3 rounded-[10px] bg-[var(--bg)] border border-emerald-500/30">
                <Globe className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                <span className="text-[13px] font-mono font-bold text-emerald-300 flex-1 min-w-0 truncate">
                  {lanUrl}
                </span>
                <button
                  type="button"
                  onClick={() => copy(lanUrl, 'url')}
                  className="px-2.5 py-1 rounded-[6px] bg-[var(--surface-2)] hover:bg-[var(--border)] text-[var(--text)] text-[11px] font-medium cursor-pointer flex items-center gap-1 flex-shrink-0 transition-colors"
                >
                  {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied === 'url' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                {/* QR Display */}
                <div className="flex justify-center p-3 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
                  <QRDisplay url={lanUrl} size={150} />
                </div>

                {/* Access Code & Device hints */}
                <div className="space-y-3">
                  {status?.accessCodeEnabled && status?.accessCode && (
                    <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                        <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                        <span className="font-semibold text-[var(--text)]">6-Digit Access Code</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[24px] font-mono font-bold text-[var(--text)] tracking-[0.25em]">
                          {status.accessCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => copy(status.accessCode, 'code')}
                          className="p-1.5 rounded-[6px] hover:bg-[var(--surface-2)] text-[var(--muted)] cursor-pointer"
                          title="Copy code"
                        >
                          {copied === 'code' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={handleRegenerateCode}
                          disabled={regenerating}
                          className="p-1.5 rounded-[6px] hover:bg-[var(--surface-2)] text-[var(--muted)] cursor-pointer disabled:opacity-50"
                          title="Generate new code"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                      <p className="text-[10px] text-[var(--muted)]">Remote devices type this code once to unlock TagAI.</p>
                    </div>
                  )}

                  <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-[var(--text)]">Quick Connection Steps:</p>
                    <div className="space-y-1.5 text-[11px] text-[var(--muted)] leading-relaxed">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
                        <span>Open <span className="font-mono text-[var(--text)] font-semibold">{lanUrl}</span> in Safari or Chrome</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Monitor className="w-3.5 h-3.5 text-[var(--accent)] flex-shrink-0" />
                        <span>Ensure your device is connected to the same Wi-Fi</span>
                      </div>
                      {status?.accessCodeEnabled && (
                        <div className="flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                          <span>Enter the 6-digit access code when prompted</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Windows Firewall Helper (Crucial for remote access) ── */}
        <div className="rounded-[14px] border border-amber-500/35 bg-amber-500/8 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-amber-300">
            <Shield className="w-5 h-5 flex-shrink-0 text-amber-400" />
            <h3 className="text-[14px] font-semibold text-[var(--text)]">Windows Firewall Configuration</h3>
          </div>
          <p className="text-[12px] text-[var(--muted)] leading-relaxed">
            By default, Windows Defender Firewall blocks incoming connections from other devices on your Wi-Fi network. If other devices cannot reach the URL, permit port <strong>{selectedPort}</strong> through the firewall.
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleUnblockFirewall}
              disabled={unblockingFirewall}
              className="px-3.5 py-1.5 rounded-[8px] bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors shadow-xs"
            >
              <Shield className="w-3.5 h-3.5" />
              {unblockingFirewall ? 'Opening Administrator Prompt…' : 'One-Click Allow in Windows Firewall'}
            </button>
            <button
              type="button"
              onClick={() => copy(powershellFirewallCmd, 'fw_cmd')}
              className="px-3 py-1.5 rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--text)] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Terminal className="w-3.5 h-3.5 text-[var(--muted)]" />
              {copied === 'fw_cmd' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy PowerShell Command</span>
            </button>
          </div>

          {firewallMessage && (
            <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)] border border-amber-500/30 text-[11px] text-amber-200 animate-in fade-in">
              {firewallMessage}
            </div>
          )}
        </div>

        {/* ── Network Interface Configuration ── */}
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <div className="p-4 border-b border-[var(--border)]">
            <h2 className="text-[14px] font-semibold text-[var(--text)]">Network Configuration</h2>
            <p className="text-[11px] text-[var(--muted)] mt-0.5">Select which network interface other devices will use to connect.</p>
          </div>

          <div className="p-4 space-y-5">
            {/* Network Interface Picker */}
            <div className="space-y-2">
              <label className="text-[12px] font-medium text-[var(--text)] flex items-center gap-1.5">
                <Network className="w-3.5 h-3.5 text-[var(--accent)]" />
                Select Network Interface (Wi-Fi recommended):
              </label>

              {interfaces.length === 0 ? (
                <p className="text-[11px] text-[var(--muted)] italic">No network interfaces detected</p>
              ) : (
                <div className="space-y-2">
                  {interfaces.map((iface) => {
                    const isSelected = selectedIp === iface.address;
                    const isTailscale = iface.name.toLowerCase().includes('tailscale');
                    const isWifi = iface.name.toLowerCase().includes('wi-fi') || iface.name.toLowerCase().includes('wifi');

                    return (
                      <label
                        key={iface.address}
                        className={`flex items-center gap-3 p-3 rounded-[10px] border cursor-pointer transition-all ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--accent)]/10 shadow-xs'
                            : 'border-[var(--border)] hover:bg-[var(--surface-2)]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="lan_ip"
                          value={iface.address}
                          checked={isSelected}
                          onChange={() => setSelectedIp(iface.address)}
                          className="accent-[var(--accent)]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-mono font-bold text-[var(--text)]">{iface.address}</span>
                            {iface.isWifiOrEthernet && (
                              <span className="px-1.5 py-0.5 rounded-[4px] text-[9px] font-bold bg-emerald-500/20 text-emerald-300">
                                {isWifi ? 'Wi-Fi (RECOMMENDED)' : 'ETHERNET'}
                              </span>
                            )}
                            {isTailscale && (
                              <span className="px-1.5 py-0.5 rounded-[4px] text-[9px] font-semibold bg-indigo-500/20 text-indigo-300">
                                VPN / Tailscale
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--muted)] mt-0.5">
                            Adapter: {iface.name} ({iface.family})
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Port Setting */}
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text)]">LAN Listener Port</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={selectedPort}
                  onChange={(e) => setSelectedPort(Number(e.target.value))}
                  className="w-32 px-3 py-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] text-[13px] font-mono focus:outline-none focus:border-[var(--accent)]"
                />
                <span className="text-[11px] text-[var(--muted)]">Default: 3080. (Accessible at http://[IP]:{selectedPort})</span>
              </div>
            </div>

            {/* Access Code Toggle */}
            <div className="flex items-center justify-between gap-4 p-3 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
              <div className="flex items-center gap-2.5">
                {accessCodeEnabled
                  ? <Shield className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  : <ShieldOff className="w-4 h-4 text-amber-400 flex-shrink-0" />
                }
                <div>
                  <p className="text-[12px] font-semibold text-[var(--text)]">Require 6-Digit Access Code</p>
                  <p className="text-[11px] text-[var(--muted)]">
                    {accessCodeEnabled
                      ? 'Remote devices must type the 6-digit PIN before accessing your projects.'
                      : 'Anyone on your Wi-Fi can open TagAI immediately without entering a PIN.'
                    }
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={accessCodeEnabled}
                onClick={() => setAccessCodeEnabled((v) => !v)}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 cursor-pointer ${
                  accessCodeEnabled ? 'bg-emerald-500' : 'bg-[var(--border)]'
                }`}
              >
                <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${accessCodeEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </button>
            </div>

            {/* Advanced Info Toggle */}
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer transition-colors"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvanced ? '' : '-rotate-90'}`} />
              <span>Network architecture and troubleshooting details</span>
            </button>

            {showAdvanced && (
              <div className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-4 space-y-2 text-[11px] text-[var(--muted)] leading-relaxed">
                <p><strong className="text-[var(--text)]">Binding Mode:</strong> TagAI listens on <code className="font-mono text-[var(--text)]">0.0.0.0:{selectedPort}</code>, accepting connections arriving via Wi-Fi, Ethernet, and local VPN simultaneously.</p>
                <p><strong className="text-[var(--text)]">Wi-Fi Isolation / AP Isolation:</strong> Some guest Wi-Fi networks block devices from communicating with each other. If devices cannot ping your PC, make sure you are on the primary home/office Wi-Fi (not a Guest network).</p>
                <p><strong className="text-[var(--text)]">Shared Host Workspace:</strong> Connected devices use the same TagAI instance and host workspace while the LAN session is active. This is not cloud storage, background device synchronization, or an offline sync service.</p>
              </div>
            )}

            {/* Save Settings */}
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[12px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60 hover:opacity-90 transition-opacity"
              >
                {savingSettings
                  ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  : settingsSaved
                    ? <Check className="w-3.5 h-3.5" />
                    : null
                }
                {settingsSaved ? 'Saved Preferences' : savingSettings ? 'Saving…' : 'Save Default Preferences'}
              </button>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
