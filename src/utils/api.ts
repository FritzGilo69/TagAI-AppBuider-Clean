/**
 * The server injects a per-process session token into index.html as
 * `<meta name="tagai-token">`. Every /api request must present it.
 *
 * Attaching the header in one place (here, around `fetch`) guarantees that no
 * call site can be forgotten — a missed request would otherwise be a hard 401.
 */

const TOKEN_SELECTOR = 'meta[name="tagai-token"]';
const INSTALL_FLAG = '__tagaiApiTokenInstalled';

type FetchInput = RequestInfo | URL;

function requestUrl(input: FetchInput): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function isApiRequest(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export function installApiToken(): void {
  const target = window as unknown as Record<string, unknown>;
  if (target[INSTALL_FLAG]) return;

  const token = document.querySelector<HTMLMetaElement>(TOKEN_SELECTOR)?.content.trim() ?? '';
  if (!token) return;

  target[INSTALL_FLAG] = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: FetchInput, init: RequestInit = {}): Promise<Response> => {
    if (!isApiRequest(requestUrl(input))) return nativeFetch(input, init);

    const headers = new Headers(init.headers);
    headers.set('x-tagai-token', token);
    const response = await nativeFetch(input, {
      credentials: 'same-origin',
      ...init,
      headers,
    });

    // The server issues a fresh token on every restart. Reload once so the app
    // picks up the new token instead of showing 401s until a manual refresh.
    if (response.status === 401 && sessionStorage.getItem('tagai-auth-reload') !== '1') {
      sessionStorage.setItem('tagai-auth-reload', '1');
      window.location.reload();
    } else if (response.ok) {
      sessionStorage.removeItem('tagai-auth-reload');
    }

    return response;
  };
}
