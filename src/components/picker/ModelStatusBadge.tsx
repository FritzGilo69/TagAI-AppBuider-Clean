import React from 'react';

type ModelStatus = 'online' | 'offline' | 'unconfigured';

export const ModelStatusBadge: React.FC<{ status?: ModelStatus }> = ({ status }) => {
  const online = status === 'online';
  return (
    <span
      className={`text-[9px] px-1.5 py-0.2 rounded-[4px] font-bold tracking-tight flex-shrink-0 ${
        online
          ? 'bg-emerald-500/20 text-emerald-400'
          : 'bg-[var(--surface-2)] text-[var(--muted)] border border-[var(--border)]'
      }`}
      title={online ? 'Online' : 'Offline'}
    >
      {online ? 'Online' : 'Offline'}
    </span>
  );
};
