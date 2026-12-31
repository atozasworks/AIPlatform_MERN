/**
 * Thin fetch wrapper for the JSON REST API. Uses cookies (credentials: include)
 * so the browser sends the HTTP-only auth cookies automatically. On a 401 it
 * attempts a one-time token refresh, then retries the original request.
 */
const BASE = '/api/v1';

let refreshing = null;

async function request(
  path,
  { method = 'GET', body, headers = {}, withMeta = false, _retried = false } = {},
) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: {
      // Let the browser set multipart boundary for FormData.
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && !_retried && !path.startsWith('/auth/')) {
    const ok = await tryRefresh();
    if (ok) return request(path, { method, body, headers, withMeta, _retried: true });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    // An ATOZAS plan refusal (402) carries its text and code at the top level.
    const err = new Error(data?.error?.message || data?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    err.details = data?.error?.details;
    throw err;
  }
  // Paged lists carry `meta` (nextCursor, hasMore) beside the data.
  return withMeta ? { ...data.data, meta: data.meta || {} } : data.data;
}

/**
 * Single-flight access-token refresh. Concurrent 401s (e.g. a REST call and an
 * SSE stream at once) share one `/auth/refresh` round trip. Exported so the SSE
 * client in `stream.js` reuses the exact same de-duplicated refresh.
 */
export function tryRefresh() {
  if (!refreshing) {
    refreshing = fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export const api = {
  get: (path, { withMeta = false } = {}) => request(path, { withMeta }),
  post: (path, body) => request(path, { method: 'POST', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  delete: (path) => request(path, { method: 'DELETE' }),
  /**
   * A DELETE that still goes out while the page is closing. Nothing can be
   * awaited at that point, so there is no result and no retry.
   */
  deleteOnExit(path) {
    try {
      fetch(`${BASE}${path}`, { method: 'DELETE', credentials: 'include', keepalive: true }).catch(
        () => {},
      );
    } catch {
      /* the page is going away; the server clears up later */
    }
  },
  /** Multipart upload (FormData). Do not set Content-Type manually. */
  upload: (path, formData) => request(path, { method: 'POST', body: formData }),
};

export default api;
