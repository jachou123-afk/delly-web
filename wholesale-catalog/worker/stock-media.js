const mediaPath = /^\/api\/(internal\/)?stock-media\/([a-f0-9]{64})\.webp$/;
const maxImageBytes = 2 * 1024 * 1024;

function uploadAuthorized(request, env) {
  const expected = env.STOCK_MEDIA_UPLOAD_TOKEN;
  const supplied = request.headers.get('X-Stock-Media-Token');
  if (!expected || !supplied || expected.length !== supplied.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  }
  return difference === 0;
}

async function readImage(request, length) {
  const bytes = new Uint8Array(length);
  const reader = request.body.getReader();
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.byteLength > length) return null;
      bytes.set(value, received);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== length || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' ||
      String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') return null;
  return bytes;
}

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function stockMediaResponse(request, env, pathname, signedIn) {
  const match = mediaPath.exec(pathname);
  if (!match) return null;
  const [, upload, hash] = match;
  const cacheControl = 'private, no-store';
  const reply = (status, extra = {}) => new Response(null, { status, headers: { 'Cache-Control': cacheControl, ...extra } });
  const key = 'stock/' + hash + '.webp';
  if (upload) {
    if (request.method !== 'PUT') return reply(405, { Allow: 'PUT' });
    if (!uploadAuthorized(request, env)) return reply(401);
    if (!env.STOCK_MEDIA) return reply(503);
    const length = Number(request.headers.get('Content-Length'));
    if (!request.body || !Number.isSafeInteger(length) || length < 12 || length > maxImageBytes) return reply(413);
    if (request.headers.get('Content-Type') !== 'image/webp') return reply(415);
    const bytes = await readImage(request, length);
    if (!bytes) return reply(422);
    if (await sha256(bytes) !== hash) return reply(422);
    await env.STOCK_MEDIA.put(key, bytes, { httpMetadata: { contentType: 'image/webp' } });
    const stored = await env.STOCK_MEDIA.get(key);
    if (!stored || stored.size !== length || await sha256(await stored.arrayBuffer()) !== hash) return reply(502);
    return reply(204);
  }

  if (!signedIn) return reply(401);
  if (request.method !== 'GET' && request.method !== 'HEAD') return reply(405, { Allow: 'GET, HEAD' });
  if (!env.STOCK_MEDIA) return reply(503);
  const asset = request.method === 'HEAD' ? await env.STOCK_MEDIA.head(key) : await env.STOCK_MEDIA.get(key);
  if (!asset) return reply(404);
  return new Response(request.method === 'HEAD' ? null : asset.body, { headers: {
    'Content-Type': 'image/webp', 'Content-Length': String(asset.size),
    'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff',
  } });
}
