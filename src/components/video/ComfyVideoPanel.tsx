import React, { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, Download, Play, RefreshCw, Server } from 'lucide-react';

type Output = { nodeId: string; type: string; filename: string; subfolder: string; format: string };

export const ComfyVideoPanel: React.FC = () => {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [status, setStatus] = useState('Checking local ComfyUI…');
  const [prompt, setPrompt] = useState('A cinematic tracking shot of a lone astronaut walking across a red Martian desert at sunrise, realistic lighting, subtle dust movement');
  const [workflow, setWorkflow] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [inputName, setInputName] = useState('text');
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState('');
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [stopping, setStopping] = useState(false);
  const [mediaError, setMediaError] = useState('');

  const check = useCallback(async () => {
    try {
      const r = await fetch('/api/video/comfy/status'); const d = await r.json();
      setConnected(Boolean(d.connected)); setStatus(d.connected ? `Connected · ${d.url}` : d.error || 'ComfyUI offline');
    } catch { setConnected(false); setStatus('TagAI could not contact its local video backend.'); }
  }, []);
  useEffect(() => { void check(); }, [check]);

  const submit = async () => {
    setError(''); setOutputs([]);
    let parsed: any;
    try { parsed = JSON.parse(workflow); } catch { setError('Paste a valid ComfyUI API-format workflow JSON.'); return; }
    setBusy(true); setJobId('');
    try {
      const r = await fetch('/api/video/comfy/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workflow: parsed, prompt, promptNodeId: nodeId, promptInput: inputName }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Generation request failed.');
      setJobId(d.promptId); setStatus(`Queued · ${d.promptId}`);
    } catch (e: any) { setError(e?.message || 'Unable to submit generation.'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    let active = true;
    const created: string[] = [];
    setMediaError('');
    const resolve = async () => {
      const next: Record<string, string> = {};
      for (const output of outputs) {
        const url = `/api/video/comfy/view?filename=${encodeURIComponent(output.filename)}&subfolder=${encodeURIComponent(output.subfolder)}&type=${encodeURIComponent(output.format)}`;
        try { const response = await fetch(url); if (!response.ok) throw new Error(`Media request returned HTTP ${response.status}`); const objectUrl = URL.createObjectURL(await response.blob()); created.push(objectUrl); next[url] = objectUrl; } catch (e: any) { if (active) setMediaError(e?.message || 'Unable to load generated media.'); }
      }
      if (active) setMediaUrls(next);
    };
    if (outputs.length) void resolve();
    return () => { active = false; created.forEach((url) => URL.revokeObjectURL(url)); };
  }, [outputs]);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: number | undefined;
    const startedAt = Date.now();
    const poll = async () => {
      if (!active) return;
      if (Date.now() - startedAt > 60 * 60 * 1000) {
        setError('This job exceeded 60 minutes. Check ComfyUI for its status; a polling timeout does not cancel the upstream job.');
        setJobId('');
        return;
      }
      try {
        const r = await fetch(`/api/video/comfy/history/${encodeURIComponent(jobId)}`);
        const d = await r.json();
        if (!active) return;
        if (!r.ok) throw new Error(d.error || 'Status check failed.');
        if (d.status === 'completed') {
          const completedOutputs = Array.isArray(d.outputs) ? d.outputs : [];
          if (!completedOutputs.length) throw new Error('ComfyUI completed but returned no supported image, video, or GIF outputs. Check the workflow output nodes.');
          setOutputs(completedOutputs);
          setStatus('Generation completed');
          setJobId('');
          return;
        }
        if (d.status === 'failed') throw new Error(d.error || 'ComfyUI reported a failed workflow. Check its console for details.');
        setStatus('Generating · waiting for ComfyUI…');
      } catch (e: any) {
        if (active) { setError(e?.message || 'Unable to poll generation.'); setJobId(''); }
        return;
      }
      if (active) timer = window.setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [jobId]);

  return <section className="w-full max-w-3xl rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 font-semibold"><Server className="h-4 w-4 text-cyan-400"/> Local AI video engine</div><button onClick={() => void check()} className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-xs"><RefreshCw className="h-3 w-3"/> Check</button></div>
    <div className="flex items-center gap-2 text-xs"><span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`}/><span className="text-[var(--muted)]">{status}</span></div>
    <label className="block text-xs font-medium">Video prompt<textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={3} maxLength={8000} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2 text-sm"/></label>
    <div className="grid grid-cols-2 gap-2"><label className="text-xs">Prompt node ID<input value={nodeId} onChange={e => setNodeId(e.target.value)} placeholder="e.g. 6" className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2"/></label><label className="text-xs">Prompt input name<input value={inputName} onChange={e => setInputName(e.target.value)} placeholder="text" className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2"/></label></div>
    <label className="block text-xs font-medium">ComfyUI API workflow JSON<textarea value={workflow} onChange={e => setWorkflow(e.target.value)} rows={7} placeholder="Paste workflow exported using ComfyUI → Save (API Format)…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2 font-mono text-[11px]"/></label>
    <a href="/docs/IMAGE_VIDEO_SETUP_GUIDE.md" target="_blank" rel="noreferrer" className="text-xs text-cyan-300 underline">Open step-by-step setup and troubleshooting</a><p className="text-[11px] leading-relaxed text-[var(--muted)]">Use a workflow for FreeVideo, FramePack, or Wan 2.2 installed in ComfyUI. Export it in API format, then set the text-encoder node ID and its text input (commonly `text`, `text_g`, or `text_l`). TagAI submits the workflow to your local ComfyUI runtime. A stop request targets this prompt ID; ComfyUI may only interrupt it once execution has started.</p>
    <button disabled={!connected || busy || Boolean(jobId) || !prompt.trim() || !workflow.trim() || !nodeId.trim() || !inputName.trim()} onClick={() => void submit()} className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"><Play className="h-4 w-4"/>{busy ? 'Submitting…' : jobId ? 'Generating…' : 'Generate video locally'}</button>
    {jobId && <div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-1 text-xs text-cyan-400"><Activity className="h-3 w-3"/> Job {jobId.slice(0, 12)}</span><button disabled={stopping} onClick={async () => { setStopping(true); try { const r = await fetch('/api/video/comfy/interrupt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ promptId: jobId }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not stop the job.'); setStatus('Interrupt request sent; checking the job status…'); } catch (e: any) { setError(e?.message || 'Could not stop the job.'); } finally { setStopping(false); } }} className="rounded-md border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-50">{stopping ? 'Stopping…' : 'Stop generation'}</button></div>}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    {mediaError && <p role="alert" className="text-xs text-red-400">Media retrieval: {mediaError}</p>}
    {outputs.map((o, i) => { const source = `/api/video/comfy/view?filename=${encodeURIComponent(o.filename)}&subfolder=${encodeURIComponent(o.subfolder)}&type=${encodeURIComponent(o.format)}`; const mediaUrl = mediaUrls[source]; return <div key={`${o.filename}-${i}`} className="space-y-2 rounded-lg border border-[var(--border)] p-2"><div className="flex items-center gap-2 text-xs text-emerald-400"><CheckCircle2 className="h-4 w-4"/> Generated output</div>{mediaUrl ? (o.type === 'videos' || o.type === 'gifs' ? <video controls playsInline className="max-h-96 w-full rounded-md bg-black" src={mediaUrl}/> : <img alt="Generated ComfyUI output" className="max-h-96 w-full rounded-md object-contain" src={mediaUrl}/>) : <p className="text-xs text-[var(--muted)]">Preparing media preview…</p>}{mediaUrl ? <a className="inline-flex items-center gap-1 text-xs text-cyan-400" href={mediaUrl} download={o.filename}><Download className="h-3 w-3"/> Download output</a> : <span className="text-xs text-[var(--muted)]">Preparing secure download…</span>}</div>; })}
  </section>;
};
