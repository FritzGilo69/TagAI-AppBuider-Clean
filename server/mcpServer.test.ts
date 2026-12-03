import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest } from './mcpServer.ts';

test('MCP initialize negotiates supported protocol and advertises only safe capabilities', async () => {
  const response = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(response.status, 200);
  const result = response.body?.result as any;
  assert.equal(result.protocolVersion, '2025-03-26');
  assert.equal(result.capabilities.tools.listChanged, false);
  assert.match(result.instructions, /Most tools are read-only/);\n  assert.match(result.instructions, /tagai_rag_index writes only the private \.tagai index metadata/);
  assert.match(result.instructions, /tagai_rag_index creates or refreshes only/);
  assert.match(result.instructions, /loopback Ollama/);
  assert.match(result.instructions, /Git mutation tools are not exposed/);
});

test('MCP rejects unsupported protocol versions and malformed JSON-RPC', async () => {
  const unsupported = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1900-01-01' } });
  assert.equal((unsupported.body?.error as any).code, -32602);
  const malformed = await handleMcpRequest({ method: 'tools/list' });
  assert.equal(malformed.status, 400);
});

test('MCP tools/list exposes project-scoped tools without destructive capabilities', async () => {
  const response = await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const tools = (response.body?.result as any).tools;
  assert.deepEqual(tools.map((tool: any) => tool.name), [
    'tagai_list_files', 'tagai_read_file', 'tagai_search_text',
    'tagai_git_status', 'tagai_git_diff', 'tagai_git_log', 'tagai_rag_index', 'tagai_rag_search', 'tagai_list_skills', 'tagai_read_skill',
  ]);
  assert.ok(tools.every((tool: any) => tool.annotations.destructiveHint === false));
  assert.ok(tools.filter((tool: any) => tool.name !== 'tagai_rag_index').every((tool: any) => tool.annotations.readOnlyHint === true));
  assert.equal(tools.find((tool: any) => tool.name === 'tagai_rag_index').annotations.readOnlyHint, false);
  assert.equal(tools.find((tool: any) => tool.name === 'tagai_rag_index').annotations.idempotentHint, false);
  assert.equal(tools.some((tool: any) => /write|shell|exec|commit|push/i.test(tool.name)), false);
});

test('MCP tools/call forwards project-scoped arguments to the existing safe tool registry', async () => {
  let captured: any;
  const response = await handleMcpRequest({
    jsonrpc: '2.0', id: 'call-1', method: 'tools/call',
    params: { name: 'tagai_read_file', arguments: { projectPath: '/safe/project', path: 'README.md', startLine: 2, lineCount: 4 } },
  }, async (request: any) => {
    captured = request;
    return { success: true, content: 'read-only result' };
  });
  assert.equal(captured.projectPath, '/safe/project');
  assert.equal(captured.mode, 'Auto');
  assert.equal(captured.tool, 'read_file');
  assert.deepEqual(captured.input, { path: 'README.md', startLine: 2, lineCount: 4 });
  assert.equal((response.body?.result as any).structuredContent.content, 'read-only result');
});

test('MCP requires projectPath and rejects unknown tool names', async () => {
  const missing = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tagai_list_files', arguments: {} } });
  assert.equal((missing.body?.error as any).code, -32602);
  const unknown = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'shell', arguments: { projectPath: '/tmp' } } });
  assert.equal((unknown.body?.error as any).code, -32602);
});

test('MCP notifications receive HTTP 202 without a JSON-RPC body', async () => {
  const response = await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(response.status, 202);
  assert.equal(response.body, undefined);
});


test('MCP exposes project skills as read-only tools and forwards skill names safely', async () => {
  let captured: any;
  const response = await handleMcpRequest({
    jsonrpc: '2.0', id: 'skill-1', method: 'tools/call',
    params: { name: 'tagai_read_skill', arguments: { projectPath: '/safe/project', name: 'review' } },
  }, async (request: any) => {
    captured = request;
    return { success: true, name: 'review', content: '# Review' };
  });
  assert.equal(captured.tool, 'read_skill');
  assert.deepEqual(captured.input, { name: 'review' });
  assert.equal((response.body?.result as any).structuredContent.name, 'review');
});
