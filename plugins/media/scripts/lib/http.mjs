// One HTTP call to a provider: the key goes in a header, never in the URL, and only to the provider's own origin.
// Redirects are followed here, not by fetch: a hop to another origin (a storage host serving a download) goes without
// the key header, which fetch itself would keep.
const MAX_HOPS = 5;
// The one URL rule for a base URL and every redirect hop: https, or plain http to this machine only.
const allowed = (u) => u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname));

// A base URL a test or a proxy may set: https, or plain http to this machine only.
export function checkBase(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`not a URL: ${raw}`);
  }
  if (!allowed(u)) throw new Error(`a provider base URL must be https (or http on 127.0.0.1): ${u.origin}`);
  if (u.username || u.password || u.search) throw new Error('a provider base URL holds no credentials or query');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export async function call({ url, method = 'GET', body, headers = {}, key, keyHeader, origin, fetchImpl = fetch, binary = false }) {
  let at = new URL(url);
  if (at.searchParams.has('key')) throw new Error('refused: an API key in a URL query');
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const own = at.origin === origin;
    const h = { ...headers, ...(own && key ? { [keyHeader]: key } : {}) };
    if (body !== undefined) h['content-type'] = 'application/json';
    // A provider that never answers ends the call (and frees the submit lock) instead of hanging the run.
    const signal = AbortSignal.timeout(Number(process.env.MEDIA_HTTP_TIMEOUT_MS) > 0 ? Number(process.env.MEDIA_HTTP_TIMEOUT_MS) : 10 * 60 * 1000);
    const res = await fetchImpl(at.href, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      at = new URL(res.headers.get('location'), at);
      if (!allowed(at)) throw new Error(`refused a redirect to ${at.protocol} ${at.host}`);
      method = 'GET';
      body = undefined;
      continue;
    }
    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 600);
      const err = new Error(`HTTP ${res.status} from ${at.host}${at.pathname}: ${text}`);
      err.status = res.status;
      throw err;
    }
    return binary ? Buffer.from(await res.arrayBuffer()) : res.json();
  }
  throw new Error(`more than ${MAX_HOPS} redirects`);
}
