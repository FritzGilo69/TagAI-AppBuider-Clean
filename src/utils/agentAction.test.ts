import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentActionResponse } from './agentAction.ts';

test('agent action parser accepts bounded file reads and completion', () => {
  assert.deepEqual(parseAgentActionResponse('{"tool":"read_file","reason":"Inspect entry","input":{"path":"src/main.tsx"}}'), {
    done: false, tool: 'read_file', reason: 'Inspect entry', input: { path: 'src/main.tsx' },
  });
  assert.deepEqual(parseAgentActionResponse('{"done":true,"summary":"Verified"}'), { done: true, summary: 'Verified' });
});

test('agent action parser rejects arbitrary tools, malformed JSON, and unsafe write sizes', () => {
  assert.throws(() => parseAgentActionResponse('{"tool":"shell","input":{"command":"rm -rf ."}}'), /not in TagAI/);
  assert.throws(() => parseAgentActionResponse('not json'), /valid action JSON/);
  assert.throws(() => parseAgentActionResponse('{\"tool\":\"write_file\",\"input\":{\"path\":\"\",\"content\":\"x\"}}'), /relative path/);
  assert.throws(() => parseAgentActionResponse('x'.repeat(24_001)), /24 KB safety limit/);
});

test('agent action parser validates Android emulator install and launch requests', () => {
  assert.deepEqual(parseAgentActionResponse(JSON.stringify({ tool: 'android_emulator', input: { operation: 'install_launch', apkPath: 'app/build/outputs/apk/debug/app-debug.apk', packageName: 'com.example.demo' } })), {
    done: false, tool: 'android_emulator', reason: '', input: { operation: 'install_launch', apkPath: 'app/build/outputs/apk/debug/app-debug.apk', packageName: 'com.example.demo' },
  });
  assert.throws(() => parseAgentActionResponse(JSON.stringify({ tool: 'android_emulator', input: { operation: 'install_launch', apkPath: '../secret.apk', packageName: 'com.example.demo' } })), /relative APK path/);
  assert.throws(() => parseAgentActionResponse(JSON.stringify({ tool: 'android_emulator', input: { operation: 'stop', apkPath: 'app.apk', packageName: 'com.example.demo' } })), /install_launch/);
  assert.deepEqual(parseAgentActionResponse(JSON.stringify({ tool: 'android_emulator', input: { operation: 'capture', sessionId: '123e4567-e89b-42d3-a456-426614174000' } })), {
    done: false, tool: 'android_emulator', reason: '', input: { operation: 'capture', sessionId: '123e4567-e89b-42d3-a456-426614174000' },
  });
  assert.throws(() => parseAgentActionResponse(JSON.stringify({ tool: 'android_emulator', input: { operation: 'capture', sessionId: 'bad' } })), /valid session ID/);
});

test('agent action parser validates Windows Sandbox dispatch and status requests', () => {
  assert.deepEqual(parseAgentActionResponse(JSON.stringify({ tool: 'windows_emulator', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: 'dist/setup.exe', installMsi: 'false' } })), {
    done: false, tool: 'windows_emulator', reason: '', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: 'dist/setup.exe', installMsi: 'false' },
  });
  assert.deepEqual(parseAgentActionResponse(JSON.stringify({ tool: 'windows_emulator', input: { operation: 'status', runId: '1234567890' } })), {
    done: false, tool: 'windows_emulator', reason: '', input: { operation: 'status', runId: '1234567890' },
  });
  assert.deepEqual(parseAgentActionResponse(JSON.stringify({ tool: 'windows_emulator', input: { operation: 'status', requestId: '123e4567-e89b-42d3-a456-426614174000' } })), {
    done: false, tool: 'windows_emulator', reason: '', input: { operation: 'status', requestId: '123e4567-e89b-42d3-a456-426614174000' },
  });
  assert.throws(() => parseAgentActionResponse(JSON.stringify({ tool: 'windows_emulator', input: { operation: 'dispatch', sourceRepository: 'owner/demo', sourceRef: 'main', appPath: '../secret.exe', installMsi: 'false' } })), /relative EXE\/MSI path/);
  assert.throws(() => parseAgentActionResponse(JSON.stringify({ tool: 'windows_emulator', input: { operation: 'status', runId: 'not-a-run' } })), /numeric runId/);
});

test('agent action parser accepts only the fixed sandboxed verification commands', () => {
  assert.deepEqual(parseAgentActionResponse('{"tool":"run_check","input":{"check":"test"}}'), {
    done: false, tool: 'run_check', reason: '', input: { check: 'test' },
  });
  assert.throws(() => parseAgentActionResponse('{"tool":"run_check","input":{"check":"install"}}'), /check to be test, build, or typecheck/);
  assert.throws(() => parseAgentActionResponse('{"tool":"run_check","input":{"check":"test","command":"whoami"}}'), /Unexpected input field/);
});


test('parser accepts only the three fixed read-only Git inspection tools', () => {
  for (const tool of ['git_status', 'git_diff', 'git_log']) {
    const parsed = parseAgentActionResponse(JSON.stringify({ done: false, tool, input: {} }));
    assert.equal(parsed.done, false);
    if (!parsed.done) assert.equal(parsed.tool, tool);
  }
  assert.throws(
    () => parseAgentActionResponse(JSON.stringify({ done: false, tool: 'git_push', input: {} })),
    /not in TagAI’s allowlist/,
  );
});


test('parser accepts local semantic indexing and bounded RAG searches', () => {
  assert.deepEqual(parseAgentActionResponse('{"tool":"rag_index","input":{}}'), {
    done: false, tool: 'rag_index', reason: '', input: {},
  });
  const search = parseAgentActionResponse('{"tool":"rag_search","input":{"query":"find authentication flow","topK":"5"}}');
  assert.equal(search.done, false);
  if (!search.done) assert.equal(search.tool, 'rag_search');
  assert.throws(() => parseAgentActionResponse('{"tool":"rag_search","input":{"query":""}}'), /at most 1000/);
  assert.throws(() => parseAgentActionResponse('{"tool":"rag_search","input":{"query":"abc","topK":"99"}}'), /topK/);
});


test('agent action parser accepts safe project skill discovery and reading', () => {
  assert.deepEqual(parseAgentActionResponse('{"tool":"list_skills","input":{}}'), {
    done: false, tool: 'list_skills', reason: '', input: {},
  });
  assert.deepEqual(parseAgentActionResponse('{"tool":"read_skill","input":{"name":"code-review"}}'), {
    done: false, tool: 'read_skill', reason: '', input: { name: 'code-review' },
  });
  assert.throws(() => parseAgentActionResponse('{"tool":"read_skill","input":{"name":"../secrets"}}'), /valid skill name/);
});


test('agent action parser rejects extra fields, malformed input objects and prototype keys', () => {
  assert.throws(() => parseAgentActionResponse('{"tool":"list_files","input":{"command":"whoami"}}'), /Unexpected input field/);
  assert.throws(() => parseAgentActionResponse('{"tool":"list_files","input":[]}'), /JSON object/);
  assert.throws(() => parseAgentActionResponse('{"tool":"list_files","input":{"__proto__":"unsafe"}}'), /Unsafe tool input property/);
  assert.throws(() => parseAgentActionResponse('{"tool":"read_file","input":{"path":"README.md","lineCount":"1","extra":"x"}}'), /Unexpected input field/);
});
