/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppProvider } from './context/AppContext';
import { SyncProvider } from './context/SyncContext';
import { AppShell } from './components/shell/AppShell';

export default function App() {
  return (
    <SyncProvider>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </SyncProvider>
  );
}

