import React, { useCallback, useEffect, useState } from 'react';
import { Download, Image as ImageIcon, LoaderCircle, RefreshCw, Sparkles } from 'lucide-react';

type Engine = 'comfyui' | 'invokeai' | 'sdnext';
type EngineStatus = { id: Engine; connected: boolean; status?: number; error?: string };
type ResultImage = { url: string; name?: string };

export const ImageGenerationPanel: React.FC = () => {
  const [engine, setEngine] = useState<Engine>('sdnext');
  const [engines, setEngines] = useState<EngineStatus[]>([]);
  const [prompt, setPrompt] = useState('A detailed cinematic fantasy landscape, dramatic golden-hour lighting, intricate environment, professional concept art');
  const [negative, setNegative] = useState('blurry, low quality, distorted, watermark');
  const [width, setWidth] = useState(768);
  const [height, setHeight] = useState(768);
  const [steps, setSteps] = useState(25);
  const [cfg, setCfg] = useState(7);
  const [workflow, setWorkflow] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [inputName, setInputName] = useState('text');
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState('');
  const [images, setImages] = useState<ResultImage[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [mediaError, setMediaError] = useState('');

  const check = useCallback(async () => {
    setChecking(true);
    try { const r = await fetch('/api/image/engines/status'); const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Engine status check failed.'); setEngines(d.engines || []); }
    catch (e: any) { setEngines([]); setError(e?.message || 'Unable to check local engines.'); }
    finally { setChecking(false); }
  }, []);
  useEffect(() => { void check(); }, [check]);

  const generate = async () => {
    setError(''); setImages([]); setBusy(true);
    try {
      if (engine === 'sdnext') {
        const r = await fetch('/api/image/sdnext/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, negativePrompt: negative, width, height, steps, cfgScale: cfg }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || 'SD.Next generation failed.');
        setImages((d.images || []).map((url: string) => ({ url })));
      } else if (engine === 'comfyui') {
        const graph: any = JSON.parse(workflow);
        if (!nodeId.trim() || !inputName.trim() || !graph[nodeId]?.inputs || !(inputName in graph[nodeId].inputs)) throw new Error('The selected ComfyUI node must contain the configured text input.');
        const r = await fetch('/api/video/comfy/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow: graph, prompt, promptNodeId: nodeId, promptInput: inputName }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || 'ComfyUI rejected the workflow.');
        setJobId(d.promptId);
      } else {
        const graph: any = JSON.parse(workflow);
        if (!nodeId.trim() || !inputName.trim() || !graph.nodes?.[nodeId] || !(inputName in graph.nodes[nodeId])) throw new Error('The selected InvokeAI graph node must contain the configured text field.');
        graph.nodes[nodeId][inputName] = prompt;
        const r = await fetch('/api/image/invokeai/enqueue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ graph, promptNodeId: nodeId, promptInput: inputName, prompt }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || 'InvokeAI rejected the workflow.');
        setJobId(`invoke:${d.itemId}`);
      }
    } catch (e: any) { setError(e?.message || 'Image generation failed.'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: number | undefined;
    const startedAt = Date.now();
    const poll = async () => {
      if (!active) return;
      if (Date.now() - startedAt > 30 * 60 * 1000) {
        setError('Generation exceeded 30 minutes. Check the selected engine; a polling timeout does not cancel the upstream job.');
        setJobId('');
        return;
      }
      try {
        const isInvoke = jobId.startsWith('invoke:');
        const id = isInvoke ? jobId.slice(7) : jobId;
        const r = await fetch(isInvoke ? `/api/image/invokeai/job/${encodeURIComponent(id)}` : `/api/video/comfy/history/${encodeURIComponent(id)}`);
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Generation status failed.');
        if (!active) return;
        if (isInvoke && d.status === 'completed') {
          const completedImages = (d.images || []).map((x: any) => ({ url: x.url, name: x.name }));
          if (!completedImages.length) throw new Error('InvokeAI completed but returned no image outputs. Check that the graph ends with an image output node.');
          setImages(completedImages); setJobId(''); return;
        }
        if (isInvoke && ['failed', 'canceled'].includes(d.status)) throw new Error(d.error || `InvokeAI job ${d.status}.`);
        if (!isInvoke && d.status === 'failed') throw new Error(d.error || 'ComfyUI workflow failed. Check its console for node details.');
        if (!isInvoke && d.status === 'completed') {
          const completedImages = (d.outputs || []).filter((o: any) => o.type === 'images').map((o: any) => ({ url: `/api/video/comfy/view?filename=${encodeURIComponent(o.filename)}&subfolder=${encodeURIComponent(o.subfolder)}&type=${encodeURIComponent(o.format)}`, name: o.filename }));
          if (!completedImages.length) throw new Error('ComfyUI completed but returned no image outputs. Check the workflow output nodes.');
          setImages(completedImages); setJobId(''); return;
        }
      } catch (e: any) { if (active) { setError(e?.message || 'Unable to poll generation.'); setJobId(''); } return; }
      if (active) timer = window.setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [jobId]);

  useEffect(() => {
    let active = true;
    const created: string[] = [];
    setMediaError('');
    const resolve = async () => {
      const next: Record<string, string> = {};
      for (const item of images) {
        if (item.url.startsWith('/api/')) {
          try { const response = await fetch(item.url); if (!response.ok) throw new Error(`Media request returned HTTP ${response.status}`); const url = URL.createObjectURL(await response.blob()); created.push(url); next[item.url] = url; } catch (e: any) { if (active) setMediaError(e?.message || 'Unable to load generated image media.'); }
        }
      }
      if (active) setMediaUrls(next);
    };
    void resolve();
    return () => { active = false; created.forEach((url) => URL.revokeObjectURL(url)); };
  }, [images]);

  const connected = engines.find((e) => e.id === engine)?.connected;
  return <section className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 font-semibold"><ImageIcon className="h-4 w-4 text-purple-400"/> Local image generation</div><button disabled={checking} onClick={() => void check()} className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50"><RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`}/> {checking ? 'Checking…' : 'Check engines'}</button></div>
    <div className="grid grid-cols-3 gap-2">{(['comfyui', 'invokeai', 'sdnext'] as Engine[]).map((id) => <button key={id} onClick={() => setEngine(id)} className={`rounded-lg border p-2 text-xs font-semibold ${engine === id ? 'border-purple-500 bg-purple-500/10 text-purple-300' : 'border-[var(--border)] text-[var(--muted)]'}`}>{id === 'sdnext' ? 'SD.Next' : id === 'invokeai' ? 'InvokeAI' : 'ComfyUI'}<span className={`mt-1 block text-[10px] ${engines.find((e) => e.id === id)?.connected ? 'text-emerald-400' : 'text-[var(--muted)]'}`}>{engines.find((e) => e.id === id)?.connected ? 'Online' : 'Offline'}</span></button>)}</div>
    <label className="block text-xs font-medium">Prompt<textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} maxLength={8000} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2 text-sm"/></label>
    {engine === 'sdnext' ? <>
      <label className="block text-xs">Negative prompt<textarea value={negative} onChange={(e) => setNegative(e.target.value)} rows={2} maxLength={8000} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2 text-xs"/></label>
      <div className="grid grid-cols-4 gap-2">{[['Width', width, setWidth], ['Height', height, setHeight], ['Steps', steps, setSteps], ['CFG', cfg, setCfg]].map(([label, value, setter]: any) => <label key={label} className="text-xs">{label}<input type="number" min={label === 'Width' || label === 'Height' ? 256 : label === 'Steps' ? 1 : 1} max={label === 'Width' || label === 'Height' ? 2048 : label === 'Steps' ? 100 : 30} step={label === 'CFG' ? 0.5 : label === 'Width' || label === 'Height' ? 8 : 1} value={value} onChange={(e) => setter(Number(e.target.value))} className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2"/></label>)}</div>
    </> : <>
      <div className="grid grid-cols-2 gap-2"><label className="text-xs">Prompt node ID<input value={nodeId} onChange={(e) => setNodeId(e.target.value)} className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2"/></label><label className="text-xs">Text field<input value={inputName} onChange={(e) => setInputName(e.target.value)} className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2"/></label></div>
      <label className="block text-xs">{engine === 'comfyui' ? 'ComfyUI API workflow JSON' : 'InvokeAI executable graph JSON'}<textarea value={workflow} onChange={(e) => setWorkflow(e.target.value)} rows={7} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2 font-mono text-[11px]" placeholder="Paste an API-format workflow/graph JSON"/></label>
      <p className="text-[11px] text-[var(--muted)]">These engines require a model-specific graph. For ComfyUI, enter the node ID and input key from API-format JSON. For InvokeAI, enter the node ID and direct input property from the executable graph. TagAI replaces that field with the prompt you enter above. See the setup guide for examples.</p>
    </>}
    <button disabled={!connected || busy || Boolean(jobId) || !prompt.trim() || (engine !== 'sdnext' && (!workflow.trim() || !nodeId.trim() || !inputName.trim()))} onClick={() => void generate()} className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"><Sparkles className="h-4 w-4"/>{busy ? 'Generating…' : jobId ? 'Generating…' : 'Generate image'}</button>
    {!connected && <p className="text-[11px] text-amber-400">Start the selected local engine first. Defaults: ComfyUI :8188, InvokeAI :9090, SD.Next :7860. Use Check engines after starting it. {engines.find((e) => e.id === engine)?.error || ''}</p>}
    <a href="/docs/IMAGE_VIDEO_SETUP_GUIDE.md" target="_blank" rel="noreferrer" className="text-xs text-purple-300 underline">Step-by-step setup and troubleshooting</a>
    {(busy || jobId) && <p className="text-xs text-purple-300"><LoaderCircle className="mr-1 inline h-3 w-3 animate-spin"/> {engine === 'sdnext' && busy ? 'SD.Next is generating your image. This request returns when generation finishes.' : 'Generation is running…'}</p>}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    {mediaError && <p role="alert" className="text-xs text-red-400">Image retrieval: {mediaError}</p>}
    {images.map((img, i) => { const mediaUrl = mediaUrls[img.url] || (img.url.startsWith('data:') ? img.url : ''); return <div key={`${img.name || img.url}-${i}`} className="space-y-2 rounded-lg border border-[var(--border)] p-2">{mediaUrl ? <img src={mediaUrl} alt="Generated image" className="max-h-[560px] w-full rounded-md object-contain"/> : <p className="text-xs text-[var(--muted)]">Loading image preview…</p>}{mediaUrl ? <a href={mediaUrl} download={img.name || 'tagai-generated-image.png'} className="inline-flex items-center gap-1 text-xs text-purple-300"><Download className="h-3 w-3"/> Download image</a> : <span className="text-xs text-[var(--muted)]">Preparing secure download…</span>}</div>; })}
  </section>;
};
