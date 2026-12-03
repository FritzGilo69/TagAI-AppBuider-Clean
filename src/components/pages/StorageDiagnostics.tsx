import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';

export const StorageDiagnostics: React.FC = () => {
  const { chats, chatMessages, activeChatId } = useApp();
  const [storageData, setStorageData] = useState<any>(null);
  const [quotaInfo, setQuotaInfo] = useState<any>(null);

  useEffect(() => {
    checkStorage();
    checkQuota();
  }, []);

  const checkStorage = () => {
    try {
      const data: any = {
        isAvailable: typeof localStorage !== 'undefined',
        keys: [],
        sizes: {},
        totalSize: 0,
      };

      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key) {
            data.keys.push(key);
            const value = localStorage.getItem(key);
            if (value) {
              const size = new Blob([value]).size;
              data.sizes[key] = (size / 1024).toFixed(2) + ' KB';
              data.totalSize += size;
            }
          }
        }
        data.totalSizeMB = (data.totalSize / 1024 / 1024).toFixed(2);
      }

      setStorageData(data);
    } catch (error) {
      setStorageData({ error: String(error) });
    }
  };

  const checkQuota = async () => {
    try {
      if ('storage' in navigator && 'estimate' in navigator.storage) {
        const estimate = await navigator.storage.estimate();
        setQuotaInfo({
          usage: ((estimate.usage || 0) / 1024 / 1024).toFixed(2) + ' MB',
          quota: ((estimate.quota || 0) / 1024 / 1024).toFixed(2) + ' MB',
          percentage: estimate.quota ? ((estimate.usage || 0) / estimate.quota * 100).toFixed(1) + '%' : 'N/A',
        });
      }
    } catch (error) {
      setQuotaInfo({ error: String(error) });
    }
  };

  const testWrite = () => {
    try {
      const testKey = 'tagai_test_' + Date.now();
      const testValue = 'test_data_' + Math.random();
      localStorage.setItem(testKey, testValue);
      const retrieved = localStorage.getItem(testKey);
      localStorage.removeItem(testKey);
      
      if (retrieved === testValue) {
        alert('✅ localStorage write test PASSED');
      } else {
        alert('❌ localStorage write test FAILED: Value mismatch');
      }
    } catch (error) {
      alert('❌ localStorage write test FAILED: ' + error);
    }
  };

  const clearStorage = () => {
    if (confirm('⚠️ This will clear ALL localStorage data. Are you sure?')) {
      localStorage.clear();
      alert('Storage cleared. Please refresh the page.');
      checkStorage();
    }
  };

  const messageCount = Object.values(chatMessages).reduce((sum, msgs) => sum + msgs.length, 0);

  return (
    <div className="flex flex-col h-full overflow-y-auto p-4 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] font-mono max-w-4xl mx-auto">
      <h1 className="text-xl font-bold text-[var(--text)] mb-6">🔍 Storage Diagnostics</h1>

      <section className="mb-6 p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
        <h2 className="text-base font-semibold text-[var(--text)] mb-3">Current App State</h2>
        <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-y-2 gap-x-3">
          <strong className="text-[var(--muted)] text-xs">Chats in memory:</strong> <span className="text-xs text-[var(--text)]">{chats.length}</span>
          <strong className="text-[var(--muted)] text-xs">Active chat ID:</strong> <span className="text-xs text-[var(--text)]">{activeChatId || 'None'}</span>
          <strong className="text-[var(--muted)] text-xs">Messages in memory:</strong> <span className="text-xs text-[var(--text)]">{messageCount} across {Object.keys(chatMessages).length} chats</span>
        </div>
      </section>

      <section className="mb-6 p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
        <h2 className="text-base font-semibold text-[var(--text)] mb-3">localStorage Status</h2>
        {storageData ? (
          storageData.error ? (
            <div className="text-red-400 text-sm">❌ Error: {storageData.error}</div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-y-2 gap-x-3 mb-4">
                <strong className="text-[var(--muted)] text-xs">Available:</strong> <span className="text-xs text-[var(--text)]">{storageData.isAvailable ? '✅ Yes' : '❌ No'}</span>
                <strong className="text-[var(--muted)] text-xs">Total keys:</strong> <span className="text-xs text-[var(--text)]">{storageData.keys.length}</span>
                <strong className="text-[var(--muted)] text-xs">Total size:</strong> <span className="text-xs text-[var(--text)]">{storageData.totalSizeMB} MB</span>
              </div>
              
              <h3 className="text-sm font-semibold text-[var(--text)] mb-2">TagAI Keys:</h3>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b-2 border-[var(--border)]">
                    <th className="text-left p-2 text-xs text-[var(--muted)] font-semibold">Key</th>
                    <th className="text-right p-2 text-xs text-[var(--muted)] font-semibold">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {storageData.keys
                    .filter((key: string) => key.startsWith('tagai_'))
                    .map((key: string) => (
                      <tr key={key} className="border-b border-[var(--border)]/50">
                        <td className="p-2 text-xs text-[var(--text)]">{key}</td>
                        <td className="p-2 text-right text-xs text-[var(--text)]">{storageData.sizes[key]}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )
        ) : (
          <div className="text-xs text-[var(--muted)]">Loading...</div>
        )}
      </section>

      <section className="mb-6 p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
        <h2 className="text-base font-semibold text-[var(--text)] mb-3">Storage Quota</h2>
        {quotaInfo ? (
          quotaInfo.error ? (
            <div className="text-orange-400 text-sm">⚠️ {quotaInfo.error}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-y-2 gap-x-3">
              <strong className="text-[var(--muted)] text-xs">Usage:</strong> <span className="text-xs text-[var(--text)]">{quotaInfo.usage}</span>
              <strong className="text-[var(--muted)] text-xs">Quota:</strong> <span className="text-xs text-[var(--text)]">{quotaInfo.quota}</span>
              <strong className="text-[var(--muted)] text-xs">Used:</strong> <span className="text-xs text-[var(--text)]">{quotaInfo.percentage}</span>
            </div>
          )
        ) : (
          <div className="text-xs text-[var(--muted)]">Loading...</div>
        )}
      </section>

      <section className="flex gap-3 flex-wrap">
        <button onClick={testWrite} className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-sm cursor-pointer hover:bg-[var(--border)] transition-colors">
          🧪 Test Write
        </button>
        <button onClick={checkStorage} className="px-4 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-sm cursor-pointer hover:bg-[var(--border)] transition-colors">
          🔄 Refresh
        </button>
        <button onClick={clearStorage} className="px-4 py-2 rounded-lg bg-red-500/20 border border-red-500/40 text-red-400 text-sm cursor-pointer hover:bg-red-500/30 transition-colors">
          🗑️ Clear All Storage
        </button>
      </section>

      <section className="mt-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm">
        <h3 className="font-semibold text-[var(--text)] mb-2">📝 Notes</h3>
        <ul className="list-disc list-inside space-y-1 text-[var(--muted)] text-xs">
          <li>Check browser console for [Storage] logs</li>
          <li>localStorage limit is typically 5-10 MB per domain</li>
          <li>If messages aren't saving, check console for errors</li>
          <li>Try the "Test Write" button to verify localStorage works</li>
        </ul>
      </section>
    </div>
  );
};
