/** Persist a project scaffold before starting any model-generated follow-up. */
export async function saveProjectScaffold(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<Record<string, any>> {
  const response = await fetcher(input, init);
  const payload = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok || payload?.success !== true) {
    throw new Error(payload?.error || payload?.message || `Project save failed (HTTP ${response.status}).`);
  }
  return payload;
}
