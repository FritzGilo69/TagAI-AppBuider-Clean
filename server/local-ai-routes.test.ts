import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const serverSource = readFileSync(resolve(process.cwd(), 'server.ts'), 'utf8');
const routerSource = readFileSync(resolve(process.cwd(), 'server/localGenerationRouter.ts'), 'utf8');

test('local AI routes are registered after session authentication and JSON parsing', () => {
  const auth = serverSource.indexOf("app.use('/api', requireSession)");
  const parser = serverSource.indexOf("app.use(express.json({ limit: '10mb' }))");
  const mount = serverSource.indexOf('app.use(createLocalGenerationRouter())');
  assert.ok(auth >= 0 && parser > auth && mount > parser);
  assert.ok(routerSource.includes("router.get('/api/video/comfy/status'"));
  assert.ok(routerSource.includes("router.get('/api/image/engines/status'"));
});

test('local engine proxies reject upstream redirects', () => {
  assert.ok(routerSource.includes("redirect: 'error'"));
  assert.ok(routerSource.includes("['127.0.0.1', 'localhost', '::1', '[::1]']"));
});

test('image generation adapters expose ComfyUI, InvokeAI, and SD.Next routes', () => {
  for (const route of [
    "'/api/image/engines/status'",
    "'/api/image/sdnext/generate'",
    "'/api/image/invokeai/enqueue'",
    "'/api/image/invokeai/job/:itemId'",
    "'/api/image/invokeai/view'",
  ]) assert.ok(routerSource.includes(route), `Missing route ${route}`);
});


test('InvokeAI endpoint applies the user prompt to the selected executable graph input', () => {
  assert.ok(routerSource.includes('applyInvokePrompt(req.body?.graph, req.body?.promptNodeId, req.body?.promptInput, req.body?.prompt)'));
  const panel = readFileSync(resolve(process.cwd(), 'src/components/video/ImageGenerationPanel.tsx'), 'utf8');
  assert.ok(panel.includes('promptNodeId: nodeId, promptInput: inputName, prompt'));
});

test('ComfyUI interrupt is scoped to the submitted prompt ID', () => {
  assert.ok(routerSource.includes("JSON.stringify({ prompt_id: promptId })"));
  const panel = readFileSync(resolve(process.cwd(), 'src/components/video/ComfyVideoPanel.tsx'), 'utf8');
  assert.ok(panel.includes('JSON.stringify({ promptId: jobId })'));
});

test('Image and video panels remain available after a conversation has messages', () => {
  const workspace = readFileSync(resolve(process.cwd(), 'src/components/pages/WorkspacePage.tsx'), 'utf8');
  assert.ok(workspace.includes(`activeWorkspace === 'image' && <div className="mb-6"><ImageGenerationPanel />`));
  assert.ok(workspace.includes(`activeWorkspace === 'video' && <div className="mb-6"><ComfyVideoPanel />`));
});

test('Image/video setup guide is copied to the Vite public directory for runtime access', () => {
  const guide = readFileSync(resolve(process.cwd(), 'public/docs/IMAGE_VIDEO_SETUP_GUIDE.md'), 'utf8');
  assert.ok(guide.includes('Generate your first image with SD.Next'));
  assert.ok(guide.includes('Generate video with ComfyUI'));
});


test('generated media proxy streams upstream bodies and aborts when the client disconnects', () => {
  assert.ok(routerSource.includes('Readable.fromWeb(upstream.body as any)'));
  assert.ok(routerSource.includes("res.on('close', () => { if (!res.writableEnded) controller.abort(); })"));
  assert.ok(routerSource.includes("upstream.headers.get('content-length')"));
  assert.ok(routerSource.includes('Do not forward upstream Content-Length')); 
});

test('ComfyUI media references reject traversal and unsupported output types', () => {
  assert.ok(routerSource.includes("subfolder.includes('..')"));
  assert.ok(routerSource.includes(String.raw`subfolder.includes('\\')`));
  assert.ok(routerSource.includes("!['output', 'temp', 'input'].includes(type)"));
});


test('all local engine JSON responses use bounded upstream readers', () => {
  const localRoutes = routerSource;
  assert.ok(localRoutes.includes('readJsonLimited(response, 8 *  1024 * 1024)'));
  assert.equal(localRoutes.includes('await response.json()'), false, 'local generation routes must not parse unbounded JSON');
  assert.ok(localRoutes.includes('extractInvokeImages(data.session?.results || [])'));
});


test('ComfyUI routes use bounded prompt injection and bounded status diagnostics', () => {
  assert.ok(routerSource.includes('applyComfyPrompt(workflow, nodeId, inputName, prompt)'));
  assert.ok(routerSource.includes('summarizeComfyMessages(item.status?.messages)'));
});


test('disconnecting clients abort long-running SD.Next, InvokeAI enqueue, and ComfyUI submit requests', () => {
  assert.ok(routerSource.includes('createClientDisconnectAbortController(res)'));
  assert.ok(routerSource.includes('AbortSignal.any([clientController.signal, AbortSignal.timeout(30 * 60 * 1000)])'));
  assert.ok(routerSource.includes('AbortSignal.any([clientController.signal, AbortSignal.timeout(15000)])'));
});


test('README environment template exists and contains safe blank local-engine credentials', () => {
  const templatePath = resolve(process.cwd(), '.env.example');
  assert.equal(existsSync(templatePath), true, 'README references a template that must ship with the project');
  const template = readFileSync(templatePath, 'utf8');
  for (const key of ['TAGAI_COMFY_URL', 'TAGAI_INVOKE_URL', 'TAGAI_SDNEXT_URL', 'TAGAI_INVOKE_TOKEN', 'TAGAI_SDNEXT_USER', 'TAGAI_SDNEXT_PASSWORD']) {
    assert.match(template, new RegExp(`^${key}=`, 'm'), `Missing ${key} in environment template`);
  }
  assert.doesNotMatch(template, /(?:API_KEY|TOKEN|PASSWORD)=\S+/i, 'template must not contain populated secrets');
});
