import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeAgentTool } from './agentTools.ts';
import { registerWriteRoot } from './paths.ts';

const enabled = process.platform === 'linux' && process.env.TAGAI_RUN_BWRAP_INTEGRATION === '1';

test('agent run_check executes npm scripts in a disposable bubblewrap workspace', { skip: !enabled }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagai-agent-check-integration-'));
  try {
    const registered = registerWriteRoot(root);
    if ('status' in registered) throw new Error(registered.error);
    const packageJson = {
      name: 'tagai-sandbox-check-fixture',
      version: '1.0.0',
      scripts: {
        test: "node -e \"require('fs').writeFileSync('sandbox-only.txt','inside'); console.log('TAGAI_AGENT_SANDBOX_OK')\"",
      },
    };
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(packageJson));
    const result = await executeAgentTool({
      projectPath: root,
      mode: 'Auto',
      tool: 'run_check',
      input: { check: 'test' },
    });
    assert.equal(result.success, true);
    assert.equal(result.backend, 'linux-bubblewrap');
    assert.match(String(result.output), /TAGAI_AGENT_SANDBOX_OK/);
    assert.equal(fs.existsSync(path.join(root, 'sandbox-only.txt')), false, 'sandbox writes must not persist into the original project');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
