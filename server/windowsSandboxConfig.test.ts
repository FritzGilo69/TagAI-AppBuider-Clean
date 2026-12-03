import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildWindowsSandboxConfig, getWindowsSandboxUnavailableReason, validateWindowsHostFolder } from './windowsSandboxConfig.ts';

test('Windows Sandbox config disables host integration channels and enables Protected Client', () => {
  const config = buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\TagAI\\snapshots\\workspace',
    dependencySnapshot: 'D:\\TagAI\\snapshots\\dependencies',
    runtimeSnapshot: 'D:\\TagAI\\snapshots\\runtime',
    runnerSnapshot: 'D:\\TagAI\\snapshots\\runner',
  });
  for (const setting of [
    '<Networking>Disable</Networking>',
    '<ClipboardRedirection>Disable</ClipboardRedirection>',
    '<PrinterRedirection>Disable</PrinterRedirection>',
    '<AudioInput>Disable</AudioInput>',
    '<VideoInput>Disable</VideoInput>',
    '<VGpu>Disable</VGpu>',
    '<ProtectedClient>Enable</ProtectedClient>',
    '<MemoryInMB>4096</MemoryInMB>',
    '<HostFolder>C:\\TagAI\\snapshots\\workspace</HostFolder>',
    '<ReadOnly>false</ReadOnly>',
  ]) assert.ok(config.includes(setting), setting);
  assert.equal(config.split('<ReadOnly>true</ReadOnly>').length - 1, 3);
});

test('Windows Sandbox config escapes XML metacharacters in host paths', () => {
  const config = buildWindowsSandboxConfig({ workspaceSnapshot: 'C:\\TagAI\\snapshots\\work&safe' });
  assert.ok(config.includes('work&amp;safe'));
  assert.equal(config.includes('work&safe'), false);
});

test('Windows Sandbox host paths reject traversal, relative, UNC and device paths', () => {
  for (const invalid of ['relative\\workspace', 'C:\\safe\\..\\secret', '\\\\server\\share', '\\\\?\\C:\\secret', 'C:\\bad<name']) {
    assert.throws(() => validateWindowsHostFolder(invalid));
  }
  assert.equal(validateWindowsHostFolder('C:\\TagAI\\snapshot\\'), 'C:\\TagAI\\snapshot');
  assert.equal(validateWindowsHostFolder('C:\\'), 'C:\\');
});

test('Windows Sandbox memory is bounded and validated', () => {
  assert.throws(() => buildWindowsSandboxConfig({ workspaceSnapshot: 'C:\\snapshot', memoryInMB: 1024 }));
  assert.throws(() => buildWindowsSandboxConfig({ workspaceSnapshot: 'C:\\snapshot', memoryInMB: 16385 }));
  assert.throws(() => buildWindowsSandboxConfig({ workspaceSnapshot: 'C:\\snapshot', memoryInMB: 4096.5 }));
});

test('Windows Sandbox execution remains explicitly unavailable until a runtime supervisor exists', () => {
  assert.match(getWindowsSandboxUnavailableReason('win32') || '', /not implemented/i);
  assert.match(getWindowsSandboxUnavailableReason('linux') || '', /No host execution fallback/);
});

test('Windows Sandbox rejects overlapping host mappings that could bypass read-only folders', () => {
  assert.throws(() => buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\TagAI\\snapshots',
    dependencySnapshot: 'C:\\TagAI\\snapshots\\dependencies',
  }), /must not overlap/i);
  assert.throws(() => buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\TagAI\\snapshots\\workspace',
    dependencySnapshot: 'c:\\tagai\\snapshots\\workspace',
  }), /must not overlap/i);
  assert.doesNotThrow(() => buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\TagAI\\snapshots\\workspace',
    dependencySnapshot: 'C:\\TagAI\\snapshots\\dependencies',
  }));
  assert.doesNotThrow(() => buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\TagAI\\cache',
    dependencySnapshot: 'C:\\TagAI\\cache-old',
  }));
  assert.throws(() => buildWindowsSandboxConfig({
    workspaceSnapshot: 'C:\\',
    dependencySnapshot: 'C:\\TagAI\\dependencies',
  }), /must not overlap/i);
});
