export type ProviderProbeStatus = 'online' | 'offline';

export interface ProviderProbeResult {
  status: ProviderProbeStatus;
  tested: true;
  reason: string;
}

export type ProviderProbeFetch = typeof fetch;

async function probeEndpoint(
  endpoint: string,
  headers: Record<string, string>,
  fetchImpl: ProviderProbeFetch,
  providerLabel: string,
): Promise<ProviderProbeResult> {
  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    const status = response.status;
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) {
      return { status: 'online', tested: true, reason: `${providerLabel} model catalog responded with HTTP ${status}; inference has not been tested.` };
    }
    if (status === 429) {
      return { status: 'online', tested: true, reason: `${providerLabel} model catalog is reachable but rate-limited (HTTP 429); inference has not been tested.` };
    }
    if (status === 401 || status === 403) {
      return { status: 'offline', tested: true, reason: `${providerLabel} rejected the configured credentials (HTTP ${status}).` };
    }
    return { status: 'offline', tested: true, reason: `${providerLabel} model catalog probe returned HTTP ${status}.` };
  } catch (error: any) {
    const reason = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? 'timed out'
      : 'could not be reached';
    return { status: 'offline', tested: true, reason: `${providerLabel} model catalog probe ${reason}; inference has not been tested.` };
  }
}

export function probeBearerModelsEndpoint(
  providerLabel: string,
  endpoint: string,
  apiKey: string | null | undefined,
  fetchImpl: ProviderProbeFetch = fetch,
): Promise<ProviderProbeResult | null> {
  if (!apiKey?.trim()) return Promise.resolve(null);
  return probeEndpoint(endpoint, { authorization: `Bearer ${apiKey.trim()}` }, fetchImpl, providerLabel);
}

export function probeGeminiModelsEndpoint(
  apiKey: string | null | undefined,
  fetchImpl: ProviderProbeFetch = fetch,
): Promise<ProviderProbeResult | null> {
  if (!apiKey?.trim()) return Promise.resolve(null);
  return probeEndpoint(
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
    { 'x-goog-api-key': apiKey.trim() },
    fetchImpl,
    'Google Gemini',
  );
}
