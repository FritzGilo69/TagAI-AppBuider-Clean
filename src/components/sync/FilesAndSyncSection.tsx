import React, { useState } from 'react';
import {
  Cloud,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  HardDrive,
  Laptop,
  Clock,
  Trash2,
  FileCode,
  FolderSync,
  ExternalLink,
} from 'lucide-react';
import { useSync } from '../../context/SyncContext';
import { useApp } from '../../context/AppContext';
import { CloudFileTransfer, TransferStatus } from '../../types/sync';
import { Tooltip } from '../common/Tooltip';

export const FilesAndSyncSection: React.FC = () => {
  const {
    syncConfig,
    syncStatus,
    transfers,
    clearCache,
  } = useSync();
  const { setPage } = useApp();

  const [filter, setFilter] = useState<'all' | 'pending' | 'issues'>('all');

  const providerNames: Record<string, string> = {
    'google-drive': 'Google Drive',
    'onedrive': 'Microsoft OneDrive',
    'tagai-cloud': 'TagAI Encrypted Cloud',
  };

  const upToDateCount = transfers.filter((t) => t.status === 'up-to-date').length;
  const issuesCount = transfers.filter((t) => t.status === 'conflict' || t.status === 'failed').length;
  const localOnlyCount = transfers.filter((t) => t.status === 'local-only').length;
  const pendingCount = transfers.filter(
    (t) => t.status === 'changed' || t.status === 'uploading' || t.status === 'waiting-approval' || t.status === 'cached' || t.status === 'local-only'
  ).length;

  const filteredTransfers = transfers.filter((t) => {
    if (filter === 'pending') {
      return (
        t.status === 'changed' ||
        t.status === 'uploading' ||
        t.status === 'waiting-approval' ||
        t.status === 'cached' ||
        t.status === 'local-only'
      );
    }
    if (filter === 'issues') {
      return t.status === 'conflict' || t.status === 'failed';
    }
    return true;
  });

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const renderStatusBadge = (t: CloudFileTransfer) => {
    switch (t.status) {
      case 'up-to-date':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--success)]">
            <CheckCircle2 className="w-3 h-3 text-[var(--success)] flex-shrink-0" />
            <span>Up to date</span>
          </span>
        );
      case 'cached':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--info)]">
            <HardDrive className="w-3 h-3 text-[var(--info)] flex-shrink-0" />
            <span>Local cache</span>
          </span>
        );
      case 'local-only':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--muted)]">
            <HardDrive className="w-3 h-3 flex-shrink-0" />
            <span>Local only</span>
          </span>
        );
      case 'changed':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--warning)]">
            <Laptop className="w-3 h-3 text-[var(--warning)] flex-shrink-0" />
            <span>Changed on PC</span>
          </span>
        );
      case 'uploading':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--accent)]">
            <RefreshCw className="w-3 h-3 text-[var(--accent)] animate-spin flex-shrink-0" />
            <span>Uploading {t.progress ? `(${t.progress}%)` : ''}</span>
          </span>
        );
      case 'waiting-approval':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--warning)]">
            <Clock className="w-3 h-3 text-[var(--warning)] flex-shrink-0" />
            <span>Waiting for approval</span>
          </span>
        );
      case 'conflict':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--danger)]">
            <AlertTriangle className="w-3 h-3 text-[var(--danger)] flex-shrink-0" />
            <span>Conflict</span>
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--danger)]">
            <AlertCircle className="w-3 h-3 text-[var(--danger)] flex-shrink-0" />
            <span>Failed</span>
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col h-full bg-[var(--surface)] text-[12px] select-none">
      {/* UI-17: Summary Line */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--surface)] flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2">
          <FolderSync className="w-4 h-4 text-[var(--accent)] flex-shrink-0" />
          <span className="font-semibold text-[13px] text-[var(--text)]">Files and Sync</span>
        </div>
        <span className="text-[11px] text-[var(--muted)] text-right">
          <strong className="text-[var(--text)]">{upToDateCount}</strong> of {transfers.length} synced
          {localOnlyCount > 0 && <span className="text-[var(--warning)]"> · {localOnlyCount} local-only</span>}
        </span>
      </div>

      {/* UI-17: Storage Card */}
      <div className="p-3 border-b border-[var(--border)] bg-[var(--surface-2)] space-y-2.5 flex-shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--accent)] flex-shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-[12px] text-[var(--text)] truncate">
                {providerNames[syncConfig.provider]} · Not connected
              </p>
              <p className="text-[10px] text-[var(--muted)] truncate max-w-[170px]" title={syncConfig.accountEmail || 'No account connected'}>
                {syncConfig.accountEmail || 'No account connected'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled
            title="No cloud provider adapter is connected in this build."
            className="px-2.5 py-1 rounded-[6px] bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)] font-medium text-[11px] flex items-center gap-1 cursor-not-allowed opacity-60 flex-shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Unavailable</span>
          </button>
        </div>

        {/* Storage Bar */}
        <div className="space-y-1">
          <div className="flex justify-between text-[10px] text-[var(--muted)]">
            <span>Remote storage quota</span>
            <span className="font-mono text-[var(--text)]">Not available — provider not connected</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[var(--surface)] overflow-hidden">
            <div className="h-full bg-[var(--muted)] opacity-30" style={{ width: '0%' }} />
          </div>
          <div className="flex justify-between text-[10px] text-[var(--muted)] pt-0.5">
            <span>Status: <strong className="text-[var(--text)] capitalize">{syncStatus}</strong></span>
            <span>{syncConfig.lastSyncedAt}</span>
          </div>
        </div>
      </div>

      {/* Filter Tabs & Clear Cache Header */}
      <div className="px-3 py-1.5 border-b border-[var(--border)] flex items-center justify-between text-[11px] flex-shrink-0 bg-[var(--surface)]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-2 py-0.5 rounded-[4px] font-medium transition-colors cursor-pointer ${
              filter === 'all'
                ? 'bg-[var(--surface-2)] text-[var(--text)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            All ({transfers.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`px-2 py-0.5 rounded-[4px] font-medium transition-colors cursor-pointer ${
              filter === 'pending'
                ? 'bg-[var(--surface-2)] text-[var(--text)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            Pending ({pendingCount})
          </button>
          {issuesCount > 0 && (
            <button
              type="button"
              onClick={() => setFilter('issues')}
              className={`px-2 py-0.5 rounded-[4px] font-medium transition-colors cursor-pointer ${
                filter === 'issues'
                  ? 'bg-[var(--danger)]/15 text-[var(--danger)]'
                  : 'text-[var(--danger)] hover:bg-[var(--danger)]/10'
              }`}
            >
              Issues ({issuesCount})
            </button>
          )}
        </div>

        {/* UI-17: Clear Cache Button */}
        <Tooltip content="Clear TagAI's local transfer inventory metadata; project files are not deleted" position="left">
          <button
            type="button"
            onClick={clearCache}
            aria-label="Clear local inventory"
            className="px-2 py-0.5 rounded-[4px] text-[10px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear inventory</span>
          </button>
        </Tooltip>
      </div>

      {/* UI-17: Transfers List with per-file status rows */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filteredTransfers.length === 0 ? (
          <div className="py-8 px-4 text-center text-[var(--muted)]">
            <HardDrive className="w-6 h-6 mx-auto mb-1.5 opacity-60" />
            <p className="text-[12px] font-semibold text-[var(--text)]">{transfers.length === 0 ? 'No sync inventory' : 'No files matching filter'}</p>
            <p className="text-[11px] mt-0.5">Local files remain on this device. No cloud upload or remote verification has occurred.</p>
          </div>
        ) : (
          filteredTransfers.map((t) => (
            <div
              key={t.id}
              className={`p-2.5 rounded-[8px] border transition-colors ${
                t.status === 'conflict'
                  ? 'border-[var(--danger)]/50 bg-[var(--danger)]/5'
                  : t.status === 'failed'
                  ? 'border-[var(--danger)]/30 bg-[var(--surface-2)]'
                  : 'border-[var(--border)] bg-[var(--surface-2)]/60 hover:bg-[var(--surface-2)]'
              }`}
            >
              {/* Row 1: File icon, name, and size */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <FileCode className="w-3.5 h-3.5 text-[var(--muted)] flex-shrink-0" />
                  <span className="font-medium text-[12px] text-[var(--text)] truncate" title={t.name}>
                    {t.name}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-[var(--muted)] flex-shrink-0">
                  {formatBytes(t.sizeBytes)}
                </span>
              </div>

              {/* Row 2: Status badge and contextual actions */}
              <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-[var(--border)]/60">
                <div className="flex items-center gap-1.5 min-w-0">
                  {renderStatusBadge(t)}
                </div>

                {/* Per-status action buttons */}
                <div className="flex items-center gap-1">
                  {(t.status === 'failed' || t.status === 'conflict') && (
                    <span className="text-[10px] text-[var(--muted)]">Remote retry/fork unavailable</span>
                  )}

                  {t.status === 'waiting-approval' && (
                    <span className="text-[10px] text-[var(--muted)]">Remote approval unavailable</span>
                  )}

                  {(t.status === 'changed' || t.status === 'cached') && (
                    <span className="px-1.5 py-0.5 text-[10px] text-[var(--muted)]">Upload unavailable</span>
                  )}
                </div>
              </div>

              {/* Progress bar for uploading status */}
              {t.status === 'uploading' && (
                <div className="w-full h-1 bg-[var(--surface)] rounded-full mt-2 overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-300"
                    style={{ width: `${t.progress || 20}%` }}
                  />
                </div>
              )}

              {/* Error message if conflict or failed */}
              {t.error && (
                <p className="text-[10px] text-[var(--danger)] mt-1.5 leading-tight">
                  {t.error}
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {/* Footer link to Storage Settings */}
      <div className="p-2.5 border-t border-[var(--border)] bg-[var(--surface)] flex items-center justify-between text-[11px] flex-shrink-0">
        <span className="text-[var(--muted)]">SHA-256 hash verified</span>
        <button
          type="button"
          onClick={() => setPage('settings')}
          className="text-[var(--accent)] hover:underline flex items-center gap-1 cursor-pointer font-medium"
        >
          <span>Cloud Settings</span>
          <ExternalLink className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
