import React, { useRef, useEffect } from 'react';
import {
  Cloud,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  HardDrive,
  FolderSync,
  PanelRight,
} from 'lucide-react';
import { useSync } from '../../context/SyncContext';
import { useApp } from '../../context/AppContext';

interface SyncChipPopoverProps {
  onClose: () => void;
}

export const SyncChipPopover: React.FC<SyncChipPopoverProps> = ({ onClose }) => {
  const {
    syncConfig,
    syncStatus,
    transfers,
    setAccountEmail,
    setProvider,
  } = useSync();
  const { setPage, setRightPanelTab, setRightPanelOpen, isMobile, setMobileRightDrawerOpen } = useApp();
  const popoverRef = useRef<HTMLDivElement>(null);

  const [isEditingAccount, setIsEditingAccount] = React.useState(false);
  const [emailInput, setEmailInput] = React.useState(syncConfig.accountEmail || '');

  const handleSaveAccount = () => {
    if (emailInput.trim()) {
      setAccountEmail(emailInput.trim());
      setIsEditingAccount(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [onClose]);

  const providerNames: Record<string, string> = {
    'google-drive': 'Google Drive',
    'onedrive': 'Microsoft OneDrive',
    'tagai-cloud': 'TagAI Encrypted Cloud',
  };

  const issues = transfers.filter((t) => t.status === 'conflict' || t.status === 'failed');
  const openSyncPanel = () => {
    setRightPanelTab('sync');
    if (isMobile) {
      setMobileRightDrawerOpen(true);
    } else {
      setRightPanelOpen(true);
    }
    onClose();
  };

  return (
    <div
      ref={popoverRef}
      className="absolute top-12 right-0 w-[360px] bg-[var(--surface)] border border-[var(--border)] rounded-[12px] shadow-2xl z-50 p-4 space-y-3.5 animate-in fade-in zoom-in-95 duration-100"
    >
      {/* Header */}
      <div className="flex items-start justify-between border-b border-[var(--border)] pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[8px] bg-[var(--surface-2)] flex items-center justify-center text-[var(--accent)] border border-[var(--border)] flex-shrink-0">
            <Cloud className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h4 className="text-[13px] font-semibold text-[var(--text)]">
                {providerNames[syncConfig.provider]}
              </h4>
              <button
                type="button"
                onClick={() => setIsEditingAccount((p) => !p)}
                className="text-[10px] text-[var(--accent)] hover:underline cursor-pointer"
              >
                {isEditingAccount ? 'Cancel' : 'Preference'}
              </button>
            </div>
            <p className="text-[11px] text-[var(--muted)] truncate max-w-[170px]" title={syncConfig.accountEmail ? `${syncConfig.accountEmail} · not authenticated` : 'No account connected'}>
              {syncConfig.accountEmail ? `${syncConfig.accountEmail} · not authenticated` : 'No account connected'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--surface-2)] flex-shrink-0">
          {syncStatus === 'syncing' ? (
            <>
              <RefreshCw className="w-3 h-3 text-[var(--accent)] animate-spin" />
              <span className="text-[var(--accent)]">Syncing...</span>
            </>
          ) : syncStatus === 'synced' ? (
            <>
              <CheckCircle2 className="w-3 h-3 text-[var(--success)]" />
              <span className="text-[var(--success)]">Synced</span>
            </>
          ) : (
            <>
              <AlertCircle className="w-3 h-3 text-[var(--muted)]" />
              <span className="text-[var(--muted)]">Offline</span>
            </>
          )}
        </div>
      </div>

      {/* Inline Account Changer Form */}
      {isEditingAccount && (
        <div className="p-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--accent)] space-y-2.5 animate-in fade-in">
          <div className="text-[11px] font-semibold text-[var(--text)]">
            Set Preferred Provider (No Sign-in)
          </div>

          <div className="flex gap-1 text-[10px]">
            {(['google-drive', 'onedrive', 'tagai-cloud'] as const).map((prov) => (
              <button
                key={prov}
                type="button"
                onClick={() => setProvider(prov)}
                className={`px-2 py-1 rounded-[4px] cursor-pointer ${
                  syncConfig.provider === prov
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-bold'
                    : 'bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                {prov === 'google-drive' ? 'Google Drive' : prov === 'onedrive' ? 'OneDrive' : 'TagAI Cloud'}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="Optional account label (not connected)"
              className="w-full h-8 px-2.5 rounded-[6px] bg-[var(--bg)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <p className="text-[10px] text-[var(--muted)]">This is a display preference only. No provider authentication or cloud connection occurs.</p>
          </div>

          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={handleSaveAccount}
              className="px-3 py-1.5 rounded-[6px] bg-[var(--accent)] text-[var(--accent-contrast)] text-[11px] font-medium cursor-pointer"
            >
              Save Preference
            </button>
            <button
              type="button"
              onClick={() => setIsEditingAccount(false)}
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--border)] text-[var(--muted)] text-[11px] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Stats & Progress */}
      <div className="space-y-1.5 text-[12px]">
        <div className="flex justify-between text-[var(--muted)] text-[11px]">
          <span>Remote Storage Quota</span>
          <span className="font-mono text-[var(--text)]">Unavailable — no provider connected</span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-[var(--surface-2)] overflow-hidden">
          <div className="h-full bg-[var(--muted)] opacity-30" style={{ width: '0%' }} />
        </div>
        <div className="flex justify-between text-[11px] text-[var(--muted)] pt-0.5">
          <span>Last sync:</span>
          <span className="text-[var(--text)]">{syncConfig.lastSyncedAt}</span>
        </div>
      </div>

      {/* Attention / Issues banner if conflicts or errors exist */}
      {issues.length > 0 && (
        <div className="p-2.5 rounded-[8px] bg-[var(--danger)]/10 border border-[var(--danger)]/30 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between text-[var(--danger)] font-medium">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {issues.length} {issues.length === 1 ? 'item requires attention' : 'items require attention'}
            </span>
          </div>
          {issues.slice(0, 2).map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-2 text-[10px]">
              <span className="truncate text-[var(--text)]">{item.name}</span>
<span className="text-[10px] text-[var(--muted)]">Remote action unavailable</span>
            </div>
          ))}
        </div>
      )}

      {/* Synced files summary */}
      <div className="p-2.5 rounded-[8px] bg-[var(--surface-2)] space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text)]">
          <span className="flex items-center gap-1.5">
            <FolderSync className="w-3.5 h-3.5 text-[var(--accent)]" />
            Local Transfer Inventory
          </span>
          <span className="font-mono text-[10px] text-[var(--muted)]">
            {transfers.length} items
          </span>
        </div>
        <p className="text-[11px] text-[var(--muted)] leading-relaxed">
          This is a local-only inventory. No chat logs or project files have been uploaded. Disk checkpoints use local SHA-256 integrity checks.
        </p>
      </div>

      {/* Buttons */}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          disabled
          title="No remote provider adapter is connected in this build."
          className="flex-1 h-8 rounded-[8px] bg-[var(--surface-2)] text-[var(--muted)] border border-[var(--border)] font-medium text-[12px] flex items-center justify-center gap-1.5 cursor-not-allowed opacity-60"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Sync unavailable</span>
        </button>

        <button
          type="button"
          onClick={openSyncPanel}
          className="h-8 px-2.5 rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--text)] flex items-center gap-1 cursor-pointer"
          title="Open Files & Sync in Right Panel"
        >
          <PanelRight className="w-3.5 h-3.5 text-[var(--muted)]" />
          <span>Panel</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setPage('settings');
            onClose();
          }}
          className="h-8 px-2.5 rounded-[8px] border border-[var(--border)] hover:bg-[var(--surface-2)] text-[12px] text-[var(--text)] flex items-center gap-1 cursor-pointer"
          title="Open Storage & Sync Settings"
        >
          <HardDrive className="w-3.5 h-3.5 text-[var(--muted)]" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );
};
