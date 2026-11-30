import { lineAccessResponse, readStaffSession } from './line-access.js';

const publicAssets = new Set(['/', '/index.html', '/portal.css', '/portal.js', '/line-login.png']);
const privateMedia = /^\/api\/catalog\/media\/([a-f0-9]{64})$/;
const imageTypes = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/avif']);
const noCache = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function problem(message, status, headers = {}) {
  return Response.json({ error: message }, { status, headers: { ...noCache, ...headers } });
}

function catalogSource(env) {
  try {
    const origin = new URL(env.LINE_CATALOG_SOURCE_ORIGIN);
    if (origin.protocol !== 'https:' || origin.origin !== env.LINE_CATALOG_SOURCE_ORIGIN ||
        !env.LINE_CATALOG_FEED_TOKEN || !env.LINE_CATALOG_EDGE_TOKEN) return null;
    return origin;
  } catch {
    return null;
  }
}

async function catalogReply(request, env, url, media) {
  const methods = media ? ['GET', 'HEAD'] : ['GET'];
  if (!methods.includes(request.method)) return problem('此操作不受支援。', 405, { Allow: methods.join(', ') });
  const member = await readStaffSession(request, env);
  if (member?.status !== 'approved') return problem('須經店主核准後才能查看。', member ? 403 : 401);

  const origin = catalogSource(env);
  const unavailable = () => problem('商品資料暫時無法載入，請稍後再試。', 503);
  if (!origin) return unavailable();
  const upstream = new URL('/api/internal/staff-catalog', origin);
  if (media) upstream.pathname += '/media/' + media[1];
  else if (url.searchParams.get('mode') === 'mainland') upstream.searchParams.set('mode', 'mainland');

  try {
    const response = await fetch(upstream, {
      method: request.method,
      headers: {
        Authorization: 'Bearer ' + env.LINE_CATALOG_FEED_TOKEN,
        'OAI-Sites-Authorization': 'Bearer ' + env.LINE_CATALOG_EDGE_TOKEN,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (media && response.status === 404) return new Response(null, { status: 404, headers: noCache });
    if (response.status !== 200) return unavailable();
    const contentType = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    if (media ? !imageTypes.has(contentType) : contentType !== 'application/json') return unavailable();
    return new Response(request.method === 'HEAD' ? null : response.body, {
      headers: { ...noCache, 'Content-Type': contentType },
    });
  } catch {
    return unavailable();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (env.LINE_PORTAL_ORIGIN && url.origin !== env.LINE_PORTAL_ORIGIN) return problem('網址無效。', 400);
    try {
      const access = await lineAccessResponse(request, env);
      if (access) return access;

      const media = privateMedia.exec(url.pathname);
      if (url.pathname === '/api/catalog' || media) return await catalogReply(request, env, url, media);
      if (!publicAssets.has(url.pathname)) return problem('找不到這個頁面。', 404);
      if (request.method !== 'GET' && request.method !== 'HEAD') return problem('此操作不受支援。', 405, { Allow: 'GET, HEAD' });
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      for (const [key, value] of Object.entries(noCache)) headers.set(key, value);
      headers.set('Content-Security-Policy', contentPolicy);
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(asset.body, { status: asset.status, headers });
    } catch {
      return problem('服務暫時無法使用，請稍後再試。', 503);
    }
  },
};
