import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  CloudFileTransfer,
  CloudSyncConfig,
  CloudSyncProvider,
  CloudSyncStatus,
  TransferStatus,
} from '../types/sync';
import { normalizeTransfersToLocalOnly } from '../utils/syncState.ts';

interface SyncContextType {
  syncConfig: CloudSyncConfig;
  syncStatus: CloudSyncStatus;
  transfers: CloudFileTransfer[];
  triggerSyncNow: () => void;
  toggleCloudSync: (enabled: boolean) => void;
  setProvider: (provider: CloudSyncProvider) => void;
  updateConfig: (partial: Partial<CloudSyncConfig>) => void;
  clearCache: () => void;
  retryTransfer: (id: string) => void;
  approveTransfer: (id: string) => void;
  resolveConflict: (id: string, action: 'fork' | 'keep-local' | 'keep-cloud') => void;
  syncSingleFile: (id: string) => void;
  setAccountEmail: (email: string) => void;
  pullFromCloud: (source?: 'onedrive' | 'gmail') => Promise<void>;
  registerProjectForSync: (projectName: string, projectPath: string, files?: { name: string; path: string; sizeBytes?: number }[]) => void;
}


const defaultConfig: CloudSyncConfig = {
  enabled: false,
  provider: 'google-drive',
  accountEmail: '',
  autoSync: false,
  syncWorkspaces: false,
  syncChats: false,
  syncSettings: false,
  syncFileCheckpoints: false,
  hashVerification: true,
  conflictPolicy: 'fork',
  lastSyncedAt: 'Local only — cloud sync not configured',
  storageUsedMb: 0,
  storageTotalMb: 0,
};



const SyncContext = createContext<SyncContextType | null>(null);

export const SyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [syncConfig, setSyncConfig] = useState<CloudSyncConfig>(() => {
    try {
      const saved = localStorage.getItem('tagai_sync_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Never inject a hard-coded account identity into local sync settings.
        if (typeof parsed.accountEmail !== 'string') parsed.accountEmail = '';
        // Migrate old prototype settings: a selected provider/account was never
        // authenticated and enabled did not mean that remote sync existed.
        return {
          ...defaultConfig,
          ...parsed,
          enabled: false,
          storageUsedMb: 0,
          storageTotalMb: 0,
          lastSyncedAt: 'Never synced — no provider connected',
        };
      }
      return defaultConfig;
    } catch {
      return defaultConfig;
    }
  });

  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('offline');
  const [transfers, setTransfers] = useState<CloudFileTransfer[]>(() => {
    try {
      const saved = localStorage.getItem('tagai_sync_transfers');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Old prototype states are not evidence of an actual remote transfer.
          return normalizeTransfersToLocalOnly(parsed);
        }
      }
    } catch { /* ignore */ }
    // Start with an empty local inventory; there is no remote transfer adapter.
    return [];
  });

  // No remote cloud provider is configured in this build. Transfer inventory
  // remains local-only until an authenticated provider adapter is implemented.

  useEffect(() => {
    try {
      localStorage.setItem('tagai_sync_config', JSON.stringify(syncConfig));
    } catch {
      // ignore quota
    }
  }, [syncConfig]);

  useEffect(() => {
    try {
      localStorage.setItem('tagai_sync_transfers', JSON.stringify(transfers));
    } catch {
      // ignore quota
    }
  }, [transfers]);

  // No cloud provider adapter is installed. Keep status offline and do not
  // manufacture failed/successful transfer events when a user requests sync.
  const triggerSyncNow = useCallback(() => {
    setSyncStatus('offline');
  }, []);

  const toggleCloudSync = (_enabled: boolean) => {
    setSyncConfig((prev) => ({ ...prev, enabled: false, autoSync: false }));
    setSyncStatus('offline');
  };

  const setProvider = (provider: CloudSyncProvider) => {
    // Provider selection is a preference only; no account authentication occurs.
    setSyncConfig((prev) => ({ ...prev, provider, enabled: false, storageTotalMb: 0 }));
    setSyncStatus('offline');
  };

  const updateConfig = (partial: Partial<CloudSyncConfig>) => {
    setSyncConfig((prev) => ({ ...prev, ...partial }));
  };

  const setAccountEmail = (email: string) => {
    if (!email.trim()) return;
    setSyncConfig((prev) => ({ ...prev, accountEmail: email.trim() }));
  };

  const pullFromCloud = useCallback(async (_source: 'onedrive' | 'gmail' = 'gmail') => {
    setSyncStatus('offline');
    throw new Error('Cloud import is unavailable: no remote provider adapter is connected in this build.');
  }, []);

  const clearCache = () => {
    // This clears only TagAI's local transfer inventory metadata. It does not
    // delete project files or claim to clear a remote provider cache.
    setTransfers([]);
    try { localStorage.setItem('tagai_sync_transfers', '[]'); } catch { /* ignore quota */ }
  };

  const retryTransfer = (id: string) => {
    setTransfers((prev) => prev.map((item) => item.id === id
      ? { ...item, status: 'local-only', progress: undefined, error: undefined, lastSynced: 'Never synced' }
      : item));
    setSyncStatus('offline');
  };

  const approveTransfer = (id: string) => retryTransfer(id);

  const resolveConflict = (id: string, _action: 'fork' | 'keep-local' | 'keep-cloud') => {
    setTransfers((prev) => prev.map((item) => item.id === id
      ? { ...item, status: 'local-only', error: undefined, lastSynced: 'Never synced' }
      : item));
    setSyncStatus('offline');
  };

  const registerProjectForSync = useCallback(
    (
      projectName: string,
      _projectPath: string,
      files?: { name: string; path: string; sizeBytes?: number }[]
    ) => {
      const cleanSlug = projectName.toLowerCase().replace(/[^a-z0-9]/g, '-');
      const newItems: CloudFileTransfer[] = [];

      if (files && files.length > 0) {
        files.forEach((f, idx) => {
          newItems.push({
            id: `t-file-${Date.now()}-${idx}`,
            name: `${projectName} - ${f.name}`,
            path: `${cleanSlug}/${f.name}`,
            sizeBytes: Number.isFinite(f.sizeBytes) ? Number(f.sizeBytes) : 0,
            status: 'local-only',
            lastSynced: 'Never synced',
          });
        });
      }

      setTransfers((prev) => {
        const filtered = prev.filter((p) => !newItems.some((n) => n.name === p.name));
        const updated = [...newItems, ...filtered];
        try {
          localStorage.setItem('tagai_sync_transfers', JSON.stringify(updated));
        } catch { /* ignore */ }
        return updated;
      });

      // Update storage used in config
      setSyncConfig((prev) => {
        const updated = {
          ...prev,
          storageUsedMb: 0,
          lastSyncedAt: 'Local only — cloud sync not configured',
        };
        try {
          localStorage.setItem('tagai_sync_config', JSON.stringify(updated));
        } catch { /* ignore */ }
        return updated;
      });

      // Local inventory only. Remote upload remains unavailable until a real provider adapter exists.
    },
    []
  );

  const syncSingleFile = (id: string) => {
    retryTransfer(id);
  };

  return (
    <SyncContext.Provider
      value={{
        syncConfig,
        syncStatus,
        transfers,
        triggerSyncNow,
        toggleCloudSync,
        setProvider,
        updateConfig,
        clearCache,
        retryTransfer,
        approveTransfer,
        resolveConflict,
        syncSingleFile,
        setAccountEmail,
        pullFromCloud,
        registerProjectForSync,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
};

export const useSync = () => {
  const context = useContext(SyncContext);
  if (!context) {
    return {
      syncConfig: defaultConfig,
      syncStatus: 'offline' as CloudSyncStatus,
      transfers: [],
      triggerSyncNow: () => {},
      toggleCloudSync: () => {},
      setProvider: () => {},
      updateConfig: () => {},
      clearCache: () => {},
      retryTransfer: () => {},
      approveTransfer: () => {},
      resolveConflict: () => {},
      syncSingleFile: () => {},
      setAccountEmail: () => {},
      pullFromCloud: async () => {},
      registerProjectForSync: () => {},
    };
  }
  return context;
};
