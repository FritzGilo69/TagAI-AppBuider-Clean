export type CloudSyncProvider = 'google-drive' | 'onedrive' | 'tagai-cloud';

export type CloudSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export type TransferStatus =
  | 'up-to-date'
  | 'cached'
  | 'changed'
  | 'uploading'
  | 'waiting-approval'
  | 'conflict'
  | 'failed'
  | 'local-only';

export interface CloudFileTransfer {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  status: TransferStatus;
  progress?: number;
  lastSynced?: string;
  error?: string;
  hash?: string;
}

export interface CloudSyncConfig {
  enabled: boolean;
  provider: CloudSyncProvider;
  accountEmail: string;
  autoSync: boolean;
  syncWorkspaces: boolean;
  syncChats: boolean;
  syncSettings: boolean;
  syncFileCheckpoints: boolean;
  hashVerification: boolean;
  conflictPolicy: 'fork' | 'prompt' | 'manual';
  lastSyncedAt: string;
  storageUsedMb: number;
  storageTotalMb: number;
}

