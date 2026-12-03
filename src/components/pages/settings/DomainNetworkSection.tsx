import React, { useState, useEffect, useCallback } from 'react';
import {
  Globe,
  Check,
  Copy,
  ExternalLink,
  Shield,
  ShieldCheck,
  AlertTriangle,
  Terminal,
  RefreshCw,
  Wifi,
  Smartphone,
  Laptop,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { ToggleSwitch } from '../../common/ToggleSwitch';
import { Tooltip } from '../../common/Tooltip';

interface DomainStatus {
  ok: boolean;
  hostname: string;
  enablePort80: boolean;
  port80Active: boolean;
  port80Error: string | null;
  primaryPort: number;
  hostsConfigured: boolean;
  hostsPath: string;
  lanIps: Array<{ name: string; address: string; isWifiOrEthernet?: boolean }>;
  primaryLanIp: string;
  powershellCommand: string;
  directUrls: string[];
}

export const DomainNetworkSection: React.FC<{ showSaved: (msg: string) => void }> = ({ showSaved }) => {
  const [domainData, setDomainData] = useState<DomainStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [hostnameInput, setHostnameInput] = useState('');
  const [isEditingHostname, setIsEditingHostname] = useState(false);
  const [savingHostname, setSavingHostname] = useState(false);
  const [togglingPort80, setTogglingPort80] = useState(false);
  const [applyingHosts, setApplyingHosts] = useState(false);
  const [hostsMessage, setHostsMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fetchDomainStatus = useCallback(async () => {
    try {
      const token = (window as any).__TAGAI_TOKEN__ || '';
      const res = await fetch('/api/settings/domain', {
        headers: { 'x-tagai-token': token },
      });
      if (res.ok) {
        const data = await res.json();
        setDomainData(data);
        if (!isEditingHostname) {
          setHostnameInput(data.hostname || 'tagaitay');
        }
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [isEditingHostname]);

  useEffect(() => {
    void fetchDomainStatus();
    const interval = setInterval(fetchDomainStatus, 8000);
    return () => clearInterval(interval);
  }, [fetchDomainStatus]);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      showSaved('Copied to clipboard');
      setTimeout(() => setCopiedKey(null), 2500);
    }).catch(() => { /* ignore */ });
  };

  const handleSaveHostname = async () => {
    const clean = hostnameInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!clean) {
      showSaved('Please enter a valid hostname alias');
      return;
    }
    setSavingHostname(true);
    try {
      const token = (window as any).__TAGAI_TOKEN__ || '';
      const res = await fetch('/api/settings/domain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tagai-token': token,
        },
        body: JSON.stringify({ hostname: clean }),
      });
      if (res.ok) {
        const data = await res.json();
        setDomainData(data);
        setHostnameInput(data.hostname);
        setIsEditingHostname(false);
        showSaved(`Domain alias updated to "${data.hostname}"`);
      }
    } catch (e: any) {
      showSaved(`Failed: ${e.message}`);
    } finally {
      setSavingHostname(false);
    }
  };

  const handleTogglePort80 = async (enabled: boolean) => {
    setTogglingPort80(true);
    try {
      const token = (window as any).__TAGAI_TOKEN__ || '';
      const res = await fetch('/api/settings/domain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tagai-token': token,
        },
        body: JSON.stringify({ enablePort80: enabled }),
      });
      if (res.ok) {
        const data = await res.json();
        setDomainData(data);
        if (data.port80Active) {
          showSaved('Port 80 active — URLs can now be opened without port!');
        } else if (enabled) {
          showSaved(data.port80Error || 'Port 80 in use, running on primary port');
        } else {
          showSaved('Port 80 disabled');
        }
      }
    } catch (e: any) {
      showSaved(`Failed: ${e.message}`);
    } finally {
      setTogglingPort80(false);
    }
  };

  const handleApplyHosts = async () => {
    setApplyingHosts(true);
    setHostsMessage(null);
    try {
      const token = (window as any).__TAGAI_TOKEN__ || '';
      const res = await fetch('/api/settings/domain/apply-hosts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tagai-token': token,
        },
        body: JSON.stringify({ hostname: domainData?.hostname || hostnameInput }),
      });
      const data = await res.json();
      setHostsMessage(data.message);
      showSaved(data.message);
      setTimeout(fetchDomainStatus, 3000);
    } catch (e: any) {
      setHostsMessage(`Failed: ${e.message}`);
      showSaved(`Failed: ${e.message}`);
    } finally {
      setApplyingHosts(false);
    }
  };

  const hostname = domainData?.hostname || hostnameInput || 'tagaitay';
  const isPort80 = domainData?.port80Active ?? false;
  const primaryPort = domainData?.primaryPort || 3000;
  const primaryLanIp = domainData?.primaryLanIp || '127.0.0.1';

  const localUrl = isPort80 ? `http://${hostname}/` : `http://${hostname}:${primaryPort}/`;
  const mDnsUrl = isPort80 ? `http://${hostname}.local/` : `http://${hostname}.local}:${primaryPort}/`;
  const ipUrl = isPort80 ? `http://${primaryLanIp}/` : `http://${primaryLanIp}:${primaryPort}/`;

  return (
    <div className="space-y-6">
      {/* Overview Card */}
      <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[var(--accent)]/10 text-[var(--accent)] flex items-center justify-center">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-[var(--text)]">Custom Domain & Port Setup</h3>
              <p className="text-[12px] text-[var(--muted)]">
                Access TagAI by typing <span className="font-mono text-[var(--accent)] font-medium">{hostname}</span> directly in your browser without typing any port numbers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchDomainStatus}
            disabled={loading}
            className="p-1.5 rounded-[6px] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
            title="Refresh Network Status"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Live URL Pill Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
          {/* Tagaitay URL */}
          <div className="p-3 rounded-[8px] bg-[var(--surface-2)]/60 border border-[var(--border)]/70 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1.5 font-medium text-[var(--text)]">
                <Laptop className="w-3.5 h-3.5 text-[var(--accent)]" /> Local PC URL
              </span>
              <span className={`text-[10px] font-mono px-1 rounded ${isPort80 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-400'}`}>
                {isPort80 ? 'No Port' : `:${primaryPort}`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <a
                href={localUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[12px] font-semibold text-[var(--accent)] hover:underline truncate"
              >
                {localUrl}
              </a>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(localUrl, 'localUrl')}
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Copy URL"
                >
                  {copiedKey === 'localUrl' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <a
                  href={localUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Open in new tab"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>

          {/* Tagaitay.local URL */}
          <div className="p-3 rounded-[8px] bg-[var(--surface-2)]/60 border border-[var(--border)]/70 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1.5 font-medium text-[var(--text)]">
                <Wifi className="w-3.5 h-3.5 text-blue-400" /> mDNS Network Alias
              </span>
              <span className="text-[10px] font-mono px-1 rounded bg-blue-500/10 text-blue-400">
                LAN Bonjour
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <a
                href={mDnsUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[12px] font-semibold text-[var(--accent)] hover:underline truncate"
              >
                {mDnsUrl}
              </a>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(mDnsUrl, 'mDnsUrl')}
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Copy URL"
                >
                  {copiedKey === 'mDnsUrl' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <a
                  href={mDnsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Open in new tab"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>

          {/* Direct IP URL */}
          <div className="p-3 rounded-[8px] bg-[var(--surface-2)]/60 border border-[var(--border)]/70 flex flex-col justify-between space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1.5 font-medium text-[var(--text)]">
                <Smartphone className="w-3.5 h-3.5 text-violet-400" /> Mobile / Wi-Fi IP
              </span>
              <span className={`text-[10px] font-mono px-1 rounded ${isPort80 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-400'}`}>
                {isPort80 ? 'No Port' : `:${primaryPort}`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <a
                href={ipUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[12px] font-semibold text-[var(--accent)] hover:underline truncate"
              >
                {ipUrl}
              </a>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(ipUrl, 'ipUrl')}
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Copy URL"
                >
                  {copiedKey === 'ipUrl' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <a
                  href={ipUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1 rounded hover:bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)] transition-colors"
                  title="Open in new tab"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Hostname Alias Settings Card */}
      <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-xs space-y-4">
        <div>
          <h4 className="text-[14px] font-semibold text-[var(--text)]">Custom Domain Alias</h4>
          <p className="text-[12px] text-[var(--muted)]">
            Change the default domain name (<span className="font-mono text-[var(--text)]">tagaitay</span>) to any custom name you prefer.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-mono text-[var(--muted)] select-none">
              http://
            </span>
            <input
              type="text"
              value={hostnameInput}
              onChange={(e) => {
                setHostnameInput(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
                setIsEditingHostname(true);
              }}
              placeholder="tagaitay"
              className="w-full pl-[56px] pr-16 py-2 rounded-[7px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] font-mono text-[var(--text)] focus:border-[var(--accent)] outline-none"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-mono text-[var(--muted)] select-none">
              /
            </span>
          </div>

          <button
            type="button"
            onClick={handleSaveHostname}
            disabled={savingHostname || (!isEditingHostname && hostnameInput === domainData?.hostname)}
            className="px-4 py-2 rounded-[7px] bg-[var(--accent)] text-white text-[13px] font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-2"
          >
            {savingHostname && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            Save Alias
          </button>
        </div>

        {/* Windows Hosts Status & Setup Helper */}
        <div className="p-3.5 rounded-[8px] bg-[var(--surface-2)]/50 border border-[var(--border)] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {domainData?.hostsConfigured ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
              )}
              <span className="text-[12px] font-medium text-[var(--text)]">
                {domainData?.hostsConfigured
                  ? `"${hostname}" is configured in Windows hosts file`
                  : `"${hostname}" is not yet in Windows hosts file`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleApplyHosts}
                disabled={applyingHosts}
                className="px-2.5 py-1 rounded-[5px] bg-[var(--accent)] text-white text-[11px] font-medium hover:bg-[var(--accent-hover)] transition-colors cursor-pointer flex items-center gap-1.5"
                title="Automatically adds mapping to Windows hosts via Windows UAC prompt"
              >
                {applyingHosts ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Terminal className="w-3 h-3" />}
                Auto-Configure Hosts
              </button>
              <button
                type="button"
                onClick={() => handleCopy(domainData?.powershellCommand || `Add-Content -Path "$env:SystemRoot\\System32\\drivers\\etc\\hosts" -Value "\`n127.0.0.1 ${hostname}\`n127.0.0.1 ${hostname}.local"`, 'hostsCmd')}
                className="px-2.5 py-1 rounded-[5px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] text-[11px] font-medium hover:bg-[var(--surface-2)] transition-colors cursor-pointer flex items-center gap-1.5"
                title="Copy PowerShell command to run manually in Administrator terminal"
              >
                {copiedKey === 'hostsCmd' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                Copy PowerShell Command
              </button>
            </div>
          </div>

          <div className="text-[11px] text-[var(--muted)] space-y-1">
            <p>
              To navigate to <code className="text-[var(--accent)] font-mono">http://{hostname}/</code> in any browser, Windows maps it to loopback (<code className="font-mono">127.0.0.1</code>) via <span className="font-mono text-[var(--text)]">{domainData?.hostsPath || 'C:\\Windows\\System32\\drivers\\etc\\hosts'}</span>.
            </p>
            {hostsMessage && (
              <p className="text-emerald-400 font-mono text-[11px] bg-emerald-500/10 p-1.5 rounded mt-1">
                {hostsMessage}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Port 80 Configuration Card */}
      <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-[14px] font-semibold text-[var(--text)] flex items-center gap-2">
              Standard HTTP Port 80 (No Port in URL)
              {isPort80 ? (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Active (No Port Required)
                </span>
              ) : (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  Fallback to Port {primaryPort}
                </span>
              )}
            </h4>
            <p className="text-[12px] text-[var(--muted)]">
              Enables standard web port 80 so browsers load TagAI cleanly at <span className="font-mono text-[var(--text)]">http://{hostname}/</span> or <span className="font-mono text-[var(--text)]">http://{primaryLanIp}/</span> without entering <code className="font-mono">:{primaryPort}</code>.
            </p>
          </div>
          <ToggleSwitch
            checked={domainData?.enablePort80 ?? true}
            onChange={handleTogglePort80}
            disabled={togglingPort80}
          />
        </div>

        {domainData?.port80Error && (
          <div className="p-3 rounded-[8px] bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[12px] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Port 80 Notice: {domainData.port80Error}</p>
              <p className="text-[11px] text-amber-200/80 mt-0.5">
                Another service (such as IIS, Skype, or World Wide Web Publishing Service) may be using port 80. TagAI remains completely accessible on port {primaryPort}.
              </p>
            </div>
          </div>
        )}

        <div className="text-[12px] text-[var(--muted)] space-y-1">
          <p>
            <strong className="text-[var(--text)]">Dual Listening:</strong> TagAI listens on both Port 80 (for port-free browser navigation) and Port {primaryPort} (for existing tools and integrations).
          </p>
        </div>
      </div>

      {/* Fresh Build on Refresh Guarantee Card */}
      <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] shadow-xs space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-[6px] bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-[14px] font-semibold text-[var(--text)]">Latest Build on Refresh Guarantee</h4>
            <p className="text-[12px] text-[var(--muted)]">
              Whenever the AI generates updated files or you rebuild your project, browser refresh instantly serves the latest output.
            </p>
          </div>
        </div>

        <div className="p-3 rounded-[8px] bg-[var(--surface-2)]/50 border border-[var(--border)] text-[12px] text-[var(--muted)] space-y-1.5">
          <div className="flex items-center gap-2 text-emerald-400 font-medium">
            <Check className="w-3.5 h-3.5" />
            <span>Strict Cache Invalidation Active</span>
          </div>
          <p className="text-[11px]">
            The server sends <code className="font-mono text-[var(--accent)]">Cache-Control: no-cache, no-store, must-revalidate, max-age=0</code> on all HTML and preview bundles. Mobile Safari, Android Chrome, and desktop browsers will never serve a stale cached version upon refresh.
          </p>
          <div className="pt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                showSaved('Reloading with fresh cache...');
                setTimeout(() => window.location.reload(), 300);
              }}
              className="px-2.5 py-1 rounded-[5px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] text-[11px] font-medium hover:bg-[var(--surface-2)] transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className="w-3 h-3" />
              Hard Reload Current Page
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
