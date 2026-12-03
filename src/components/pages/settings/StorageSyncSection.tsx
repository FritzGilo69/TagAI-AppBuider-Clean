import React, { useState } from 'react';
import {
  Cloud,
  RefreshCw,
  CheckCircle2,
  HardDrive,
  ShieldCheck,
  FolderSync,
  Trash2,
  FileCheck,
  AlertTriangle,
  AlertCircle,
  Clock,
  Laptop,
  GitFork,
  ArrowRight,
  UserCheck,
  KeyRound,
  FileCode,
  Shield,
  Download,
  Check,
} from 'lucide-react';
import { useSync } from '../../../context/SyncContext';
import { useApp } from '../../../context/AppContext';
import { CloudSyncProvider } from '../../../types/sync';
import { Tooltip } from '../../common/Tooltip';
import { ToggleSwitch } from '../../common/ToggleSwitch';

export const StorageSyncSection: React.FC = () => {
  const {
    syncConfig,
    transfers,
    setProvider,
    updateConfig,
    clearCache,
    setAccountEmail,
  } = useSync();
  const { setRightPanelOpen, setRightPanelTab, chats, projectFiles } = useApp();

  const [editingEmail, setEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState(syncConfig.accountEmail);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const showFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 2500);
  };

  const providers: { id: CloudSyncProvider; name: string; desc: string }[] = [
    {
      id: 'google-drive',
      name: 'Google Drive',
      desc: 'Preferred provider setting only. Google Drive authentication and upload are not implemented.',
    },
    {
      id: 'onedrive',
      name: 'Microsoft OneDrive',
      desc: 'Preferred provider setting only. OneDrive authentication and upload are not implemented.',
    },
    {
      id: 'tagai-cloud',
      name: 'TagAI Encrypted Cloud',
      desc: 'Placeholder provider choice. No hosted TagAI cloud vault is connected or available.',
    },
  ];

  const handleSaveEmail = () => {
    if (emailInput.trim()) {
      setAccountEmail(emailInput.trim());
      setEditingEmail(false);
      showFeedback('Account email updated');
    }
  };

  const handleClearCache = () => {
    clearCache();
    showFeedback('Local cache cleared');
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="space-y-6">
      {/* Feedback banner */}
      {feedbackMsg && (
        <div className="p-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--accent)] text-[var(--text)] text-[12px] flex items-center justify-between animate-in fade-in">
          <span className="font-medium text-[var(--accent)]">{feedbackMsg}</span>
          <CheckCircle2 className="w-4 h-4 text-[var(--success)]" />
        </div>
      )}

      {/* PRIMARY STORAGE: LOCAL DEVICE STORAGE (DEFAULT & ACTIVE) */}
      <div className="p-5 rounded-[14px] bg-[var(--surface)] border-2 border-[var(--accent)]/40 relative overflow-hidden shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-[10px] bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center flex-shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-semibold text-[15px] text-[var(--text)]">
                  Local Device Storage
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--success)]/20 text-[var(--success)] border border-[var(--success)]/30">
                  Default &amp; Active
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--surface-2)] text-[var(--muted)]">
                  100% Offline
                </span>
              </div>
              <p className="text-[12px] text-[var(--muted)] mt-1 leading-relaxed">
                TagAI stores your chats, code workspaces, project files, and settings locally on your machine. No external cloud account or connection required.
              </p>
            </div>
          </div>
        </div>

        {/* Local Storage Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[var(--border)] text-[12px]">
          <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)]">
            <div className="text-[11px] text-[var(--muted)]">Storage Status</div>
            <div className="font-semibold text-[var(--success)] flex items-center gap-1 mt-0.5">
              <Check className="w-3.5 h-3.5" />
              <span>Active (Local)</span>
            </div>
          </div>

          <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)]">
            <div className="text-[11px] text-[var(--muted)]">Saved Sessions</div>
            <div className="font-semibold text-[var(--text)] font-mono mt-0.5">
              {chats.length} chats
            </div>
          </div>

          <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)]">
            <div className="text-[11px] text-[var(--muted)]">Project Files</div>
            <div className="font-semibold text-[var(--text)] font-mono mt-0.5">
              {projectFiles.length} files
            </div>
          </div>

          <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)]">
            <div className="text-[11px] text-[var(--muted)]">Privacy Guarantee</div>
            <div className="font-semibold text-[var(--text)] flex items-center gap-1 mt-0.5">
              <Shield className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Zero Telemetry</span>
            </div>
          </div>
        </div>
      </div>

      {/* OPTIONAL CLOUD STORAGE & REMOTE SYNC */}
      <div className="p-5 rounded-[14px] bg-[var(--surface)] border border-[var(--border)] space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[var(--surface-2)] text-[var(--muted)] flex items-center justify-center flex-shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="font-semibold text-[14px] text-[var(--text)]">
                  Cloud Backup &amp; Multi-Device Sync
                </h4>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--surface-2)] text-[var(--muted)]">
                  Optional
                </span>
              </div>
              <p className="text-[12px] text-[var(--muted)] mt-0.5 leading-relaxed">
                Remote backup is unavailable in this build. Local project saving and disk-backed checkpoints remain available on this device.
              </p>
            </div>
          </div>

          <ToggleSwitch
            checked={false}
            onChange={() => {}}
            disabled
            description="Unavailable until a real cloud provider adapter and authentication flow are implemented."
            id="cloud-sync-toggle"
          />
        </div>

        {!syncConfig.enabled ? (
          <div className="p-3.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--muted)] flex items-center gap-2.5">
            <Laptop className="w-4 h-4 text-[var(--accent)] flex-shrink-0" />
            <span>
              Cloud storage providers are not connected yet. Your project files remain local; enabling this setting does not upload or back up files.
            </span>
          </div>
        ) : (
          <div className="space-y-5 pt-3 border-t border-[var(--border)]">
            {/* Provider Selector */}
            <div>
              <h5 className="text-[13px] font-semibold text-[var(--text)] mb-2.5">
                Cloud Provider
              </h5>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {providers.map((p) => {
                  const isSelected = syncConfig.provider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setProvider(p.id);
                        showFeedback(`Switched to ${p.name}`);
                      }}
                      className={`p-3.5 rounded-[12px] border text-left transition-all cursor-pointer flex flex-col justify-between min-h-[110px] ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-xs'
                          : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-semibold text-[13px] text-[var(--text)]">{p.name}</span>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />}
                      </div>
                      <p className="text-[11px] text-[var(--muted)] leading-relaxed mt-1 flex-1">
                        {p.desc}
                      </p>
                      <span className="text-[10px] font-mono font-medium text-[var(--success)] mt-2">
                        Not connected
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Account & Sync Action */}
            <div className="p-4 rounded-[12px] bg-[var(--surface-2)] border border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[11px] text-[var(--muted)] font-medium">Cloud Account Email</div>
                {editingEmail ? (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="Optional label only"
                        className="h-8 px-2.5 text-[12px] bg-[var(--bg)] border border-[var(--accent)] rounded-[6px] text-[var(--text)] outline-hidden"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={handleSaveEmail}
                        className="h-8 px-3 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-medium cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingEmail(false)}
                        className="h-8 px-2 rounded-[6px] border border-[var(--border)] text-[var(--muted)] text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-[var(--text)]">
                      {syncConfig.accountEmail ? `${syncConfig.accountEmail} · label only` : 'No account authenticated'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailInput(syncConfig.accountEmail || '');
                        setEditingEmail(true);
                      }}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer font-medium"
                    >
                      Edit Label
                    </button>
                  </div>
                )}
                <div className="text-[11px] text-[var(--muted)]">
                  Cloud backup unavailable until a real storage provider is configured
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled
                  title="No remote storage provider adapter is connected in this build."
                  className="px-4 py-2 rounded-[8px] bg-[var(--accent)] text-[var(--accent-contrast)] hover:opacity-90 text-[12px] font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 flex-shrink-0 shadow-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Cloud sync unavailable</span>
                </button>
                <button
                  type="button"
                  disabled
                  title="OneDrive import is not connected in this build."
                  className="px-3 py-2 rounded-[8px] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface)] text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-blue-400" />
                  <span>OneDrive unavailable</span>
                </button>
                <button
                  type="button"
                  disabled
                  title="Gmail import is not a supported cloud-sync source in this build."
                  className="px-3 py-2 rounded-[8px] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface)] text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-rose-400" />
                  <span>Gmail import unavailable</span>
                </button>
              </div>
            </div>

            {/* Sync Scope */}
            <div>
              <h5 className="text-[13px] font-semibold text-[var(--text)] mb-2.5">Sync Scope</h5>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                {([
                  { key: 'syncWorkspaces' as const, label: 'Workspaces and Project Tree' },
                  { key: 'syncChats' as const, label: 'Chat Logs and Thread History' },
                  { key: 'syncFileCheckpoints' as const, label: 'File Change Checkpoints & Diffs' },
                  { key: 'syncSettings' as const, label: 'TagAI Settings and Themes' },
                  { key: 'hashVerification' as const, label: 'SHA-256 Checksum Audit Before Upload' },
                  { key: 'autoSync' as const, label: 'Auto-Sync on File Save or Reply Complete' },
                ]).map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center gap-2.5 p-2 rounded-[8px] bg-[var(--surface-2)]/50 hover:bg-[var(--surface-2)] text-[var(--text)] cursor-pointer select-none transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(syncConfig[item.key])}
                      onChange={(e) => {
                        updateConfig({ [item.key]: e.target.checked });
                        showFeedback(`Updated: ${item.label}`);
                      }}
                      className="w-4 h-4 rounded-[4px] accent-[var(--accent)] cursor-pointer"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Conflict Resolution Policy */}
            <div>
              <h5 className="text-[13px] font-semibold text-[var(--text)] mb-1">Conflict Resolution Policy</h5>
              <p className="text-[11px] text-[var(--muted)] mb-2.5">
                Behavior when a file is modified both on this computer and the remote drive.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  {
                    id: 'fork' as const,
                    title: 'Safe Fork (Recommended)',
                    desc: 'Never overwrite. Creates a timestamped conflict copy ensuring zero data loss.',
                  },
                  {
                    id: 'prompt' as const,
                    title: 'Interactive Prompt',
                    desc: 'Pauses sync on collision and requests manual diff review.',
                  },
                  {
                    id: 'manual' as const,
                    title: 'Keep Local Version',
                    desc: 'Local PC edits always take precedence over remote drive changes.',
                  },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      updateConfig({ conflictPolicy: mode.id });
                      showFeedback(`Conflict policy set to: ${mode.title}`);
                    }}
                    className={`p-3 rounded-[10px] border text-left cursor-pointer transition-all ${
                      syncConfig.conflictPolicy === mode.id
                        ? 'border-[var(--accent)] bg-[var(--surface-2)] shadow-2xs'
                        : 'border-[var(--border)] hover:bg-[var(--surface-2)]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold text-[12px] text-[var(--text)]">
                      <span>{mode.title}</span>
                      {syncConfig.conflictPolicy === mode.id && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--muted)] mt-1 leading-relaxed">
                      {mode.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Local transfer inventory */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h5 className="text-[13px] font-semibold text-[var(--text)]">
                    Local File Inventory ({transfers.length})
                  </h5>
                  <p className="text-[11px] text-[var(--muted)]">
                    Local inventory records only; no remote transfer status is available.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRightPanelTab('sync');
                    setRightPanelOpen(true);
                  }}
                  className="text-[12px] text-[var(--accent)] hover:underline flex items-center gap-1 cursor-pointer font-medium"
                >
                  <span>Open in Right Drawer</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="border border-[var(--border)] rounded-[8px] overflow-hidden divide-y divide-[var(--border)] text-[12px]">
                {transfers.slice(0, 5).map((t) => (
                  <div
                    key={t.id}
                    className="px-3 py-2 flex items-center justify-between bg-[var(--surface-2)]/30 hover:bg-[var(--surface-2)]/70 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode className="w-3.5 h-3.5 text-[var(--muted)] flex-shrink-0" />
                      <span className="font-medium text-[var(--text)] truncate max-w-[240px]">
                        {t.name}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--muted)]">
                        {formatBytes(t.sizeBytes)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full capitalize ${
                          t.status === 'up-to-date'
                            ? 'bg-[var(--success)]/10 text-[var(--success)]'
                            : t.status === 'conflict' || t.status === 'failed'
                            ? 'bg-[var(--danger)]/15 text-[var(--danger)]'
                            : t.status === 'uploading'
                            ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                            : 'bg-[var(--surface-2)] text-[var(--muted)]'
                        }`}
                      >
                        {t.status}
                      </span>

                      {(t.status === 'failed' || t.status === 'conflict') && (
                        <span className="text-[10px] text-[var(--muted)]">Remote action unavailable</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Local Sync Cache & Maintenance */}
      <div className="p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between text-[12px]">
        <div>
          <h5 className="font-semibold text-[var(--text)]">Local Integrity Cache &amp; Hashes</h5>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            Reset verified SHA-256 file hashes to force a clean local integrity scan.
          </p>
        </div>
        <button
          type="button"
          onClick={handleClearCache}
          className="px-3.5 py-1.5 rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--text)] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5 text-[var(--muted)]" />
          <span>Clear Local Inventory</span>
        </button>
      </div>
    </div>
  );
};
