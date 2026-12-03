/** Restore a project checkpoint after an interrupted or failed mutation workflow. */
export async function restoreProjectAfterMutation(
  fetcher: typeof fetch,
  checkpointId: string,
  projectPath: string,
  projectId: string,
): Promise<Record<string, any>> {
  const response = await fetcher(`/api/projects/checkpoints/${encodeURIComponent(checkpointId)}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectPath, projectId }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok || payload?.success !== true) {
    throw new Error(payload?.error || `Checkpoint restore failed (HTTP ${response.status}).`);
  }
  return payload;
}
