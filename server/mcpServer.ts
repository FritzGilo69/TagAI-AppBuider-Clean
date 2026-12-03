import { executeAgentTool, type AgentToolName } from './agentTools.ts';

const PROTOCOL_VERSIONS = new Set(['2025-03-26', '2024-11-05']);
const TOOL_DEFINITIONS = [
  { name: 'tagai_list_files', description: 'List non-sensitive files in a selected local project.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string', description: 'Absolute path to the selected TagAI project.' } }, required: ['projectPath'], additionalProperties: false }, tool: 'list_files' },
  { name: 'tagai_read_file', description: 'Read a bounded window from a text/source file inside a selected local project.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' }, path: { type: 'string' }, startLine: { type: 'integer', minimum: 1 }, lineCount: { type: 'integer', minimum: 1, maximum: 120 } }, required: ['projectPath', 'path'], additionalProperties: false }, tool: 'read_file' },
  { name: 'tagai_search_text', description: 'Search project text files for a literal case-insensitive substring.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' }, query: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['projectPath', 'query'], additionalProperties: false }, tool: 'search_text' },
  { name: 'tagai_git_status', description: 'Read-only Git working-tree status for a selected project.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' } }, required: ['projectPath'], additionalProperties: false }, tool: 'git_status' },
  { name: 'tagai_git_diff', description: 'Read-only unstaged Git diff for a selected project.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' } }, required: ['projectPath'], additionalProperties: false }, tool: 'git_diff' },
  { name: 'tagai_git_log', description: 'Read-only recent Git commit history for a selected project.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' } }, required: ['projectPath'], additionalProperties: false }, tool: 'git_log' },
  { name: 'tagai_rag_index', description: 'Build or refresh a local semantic index of eligible project source and documentation using the local Ollama embedding model.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' } }, required: ['projectPath'], additionalProperties: false }, tool: 'rag_index' },
  { name: 'tagai_rag_search', description: 'Search the selected project semantic index using local embeddings. Index the project first.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' }, query: { type: 'string', minLength: 1, maxLength: 1000 }, topK: { type: 'integer', minimum: 1, maximum: 10 } }, required: ['projectPath', 'query'], additionalProperties: false }, tool: 'rag_search' },\n  { name: 'tagai_list_skills', description: 'List bounded, project-local reusable agent skills in .tagai/skills.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' } }, required: ['projectPath'], additionalProperties: false }, tool: 'list_skills' },\n  { name: 'tagai_read_skill', description: 'Read one project-local SKILL.md workflow (maximum 64 KB) by skill name.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' }, name: { type: 'string', minLength: 1, maxLength: 64 } }, required: ['projectPath', 'name'], additionalProperties: false }, tool: 'read_skill' },
] as const;

type JsonRpcRequest = { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: unknown };

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export async function handleMcpRequest(
  body: unknown,
  execute: typeof executeAgentTool = executeAgentTool,
): Promise<{ status: number; body?: Record<string, unknown> }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, body: rpcError(null, -32600, 'Invalid JSON-RPC request.') };
  }
  const request = body as JsonRpcRequest;
  const id = typeof request.id === 'string' || typeof request.id === 'number' ? request.id : null;
  const isNotification = !Object.prototype.hasOwnProperty.call(request, 'id');
  if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return { status: 400, body: rpcError(id, -32600, 'Invalid JSON-RPC request.') };
  }
  const params = request.params && typeof request.params === 'object' && !Array.isArray(request.params)
    ? request.params as Record<string, any>
    : {};

  if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') {
    return { status: 202 };
  }
  if (request.method === 'initialize') {
    const requestedVersion = String(params.protocolVersion || '');
    if (!PROTOCOL_VERSIONS.has(requestedVersion)) {
      return { status: 200, body: rpcError(id, -32602, 'Unsupported MCP protocol version.') };
    }
    return {
      status: 200,
      body: {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'tagai-appbuilder', version: '1.27.0' },
          instructions: 'TagAI exposes bounded, project-scoped inspection tools. Most tools are read-only; tagai_rag_index writes only the private .tagai index metadata. tagai_rag_index creates or refreshes only .tagai/rag-index.json inside the selected project and sends source chunks only to a loopback Ollama embedding endpoint. Writes to project source files, arbitrary shell execution, package installation, and remote network access are not exposed. Git mutation tools are not exposed. All calls require the TagAI session credential and an explicit absolute projectPath.',
        },
      },
    };
  }
  if (request.method === 'ping') return { status: 200, body: { jsonrpc: '2.0', id, result: {} } };
  if (request.method === 'tools/list') {
    return { status: 200, body: { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS.map((item) => ({ name: item.name, description: item.description, inputSchema: item.inputSchema, annotations: { readOnlyHint: item.tool !== 'rag_index', destructiveHint: false, idempotentHint: item.tool !== 'rag_index', openWorldHint: false } })) } } };
  }
  if (request.method === 'tools/call') {
    const name = String(params.name || '');
    const definition = TOOL_DEFINITIONS.find((item) => item.name === name);
    if (!definition) return { status: 200, body: rpcError(id, -32602, 'Unknown TagAI MCP tool.') };
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
      ? params.arguments as Record<string, unknown>
      : {};
    const projectPath = typeof args.projectPath === 'string' ? args.projectPath : '';
    if (!projectPath.trim()) return { status: 200, body: rpcError(id, -32602, 'A projectPath is required.') };
    const input: Record<string, unknown> = { ...args };
    delete input.projectPath;
    try {
      const result = await execute({
        projectPath,
        mode: 'Auto',
        approved: false,
        tool: definition.tool as AgentToolName,
        input,
      });
      const text = JSON.stringify(result);
      return { status: 200, body: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], structuredContent: result, isError: result.success === false } } };
    } catch (error) {
      const message = String((error as Error)?.message || 'TagAI MCP tool failed.');
      return { status: 200, body: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } } };
    }
  }
  if (isNotification) return { status: 202 };
  return { status: 200, body: rpcError(id, -32601, 'Method not found.') };
}
