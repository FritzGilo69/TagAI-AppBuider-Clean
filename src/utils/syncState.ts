import type { CloudFileTransfer } from '../types/sync.ts';

const LEGACY_PROTOTYPE_IDS = new Set(['t-1', 't-2', 't-3', 't-4', 't-5', 't-6', 't-7']);

/**
 * Migrate old prototype transfer rows to a truthful local-only inventory.
 * No saved success/cache/failure state is evidence of a remote transfer.
 */
export function normalizeTransfersToLocalOnly(value: unknown): CloudFileTransfer[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((transfer: any) => transfer && typeof transfer === 'object' && !LEGACY_PROTOTYPE_IDS.has(String(transfer.id || '')))
    .map((transfer: any) => ({
      ...transfer,
      status: 'local-only' as const,
      lastSynced: 'Never synced',
      progress: undefined,
      hash: undefined,
      error: undefined,
    }));
}
