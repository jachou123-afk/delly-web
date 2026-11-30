import { stockMediaResponse } from './stock-media.js';

const ownerPage = '/staff-access';
const ownerApi = '/api/staff-access/requests';
const sourceApi = '/api/internal/staff-catalog';
const portalMedia = '/api/catalog/media/';
const idPattern = /^LS-[0-9A-F]{12}$/;
const mediaIdPattern = /^[a-f0-9]{64}$/;
const r2MediaPattern = /^\/api\/stock-media\/[a-f0-9]{64}\.webp$/;
const bundleMediaPattern = /^\.\/images\/(?:stock\/)?[a-z0-9][a-z0-9._-]*\.(?:avif|jpe?g|png|webp)$/i;
const mediaTypes = { avif: 'image/avif', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const statuses = new Set(['pending', 'approved', 'revoked']);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const mediaIndexes = new WeakMap();
const mainlandCatalogs = new WeakMap();

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extra } });
}

function methodError(allow) {
  return json({ error: '此入口不支援這個操作。' }, 405, { Allow: allow });
}

function configuredPortal(env) {
  const token = env.LINE_STAFF_ADMIN_TOKEN?.trim();
  const feedToken = env.STAFF_CATALOG_FEED_TOKEN?.trim();
  const edgeToken = env.LINE_STAFF_PORTAL_EDGE_TOKEN?.trim();
  if (!token || token === feedToken || (edgeToken && (edgeToken === token || edgeToken === feedToken)) ||
      !env.LINE_STAFF_PORTAL_ORIGIN) return null;
  try {
    const origin = new URL(env.LINE_STAFF_PORTAL_ORIGIN);
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') return null;
    return { origin, token, edgeToken };
  } catch {
    return null;
  }
}

function feedAuthorized(request, env) {
  const token = env.STAFF_CATALOG_FEED_TOKEN?.trim();
  if (!token || token === env.LINE_STAFF_ADMIN_TOKEN?.trim() || token === env.LINE_STAFF_PORTAL_EDGE_TOKEN?.trim()) return false;
  const expected = 'Bearer ' + token;
  const supplied = request.headers.get('Authorization');
  if (!supplied || supplied.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return difference === 0;
}

function reviewRecord(value) {
  if (!value || typeof value.requestId !== 'string' || !idPattern.test(value.requestId) ||
      !statuses.has(value.status) || typeof value.displayName !== 'string' ||
      typeof value.requestedAt !== 'string' || !Number.isFinite(Date.parse(value.requestedAt))) return null;
  const record = {
    requestId: value.requestId,
    status: value.status,
    displayName: value.displayName.slice(0, 120),
    requestedAt: value.requestedAt,
  };
  if (typeof value.reviewedAt === 'string' && Number.isFinite(Date.parse(value.reviewedAt))) {
    record.reviewedAt = value.reviewedAt;
  }
  return record;
}

async function reviewAction(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const parsed = JSON.parse(text + decoder.decode());
    if (!parsed || Object.keys(parsed).length !== 2) return null;
    const { action, expectedStatus } = parsed;
    const valid = action === 'approve' ? expectedStatus === 'pending' || expectedStatus === 'revoked' :
      action === 'revoke' && expectedStatus === 'approved';
    return valid ? { action, expectedStatus } : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function proxyReview(request, env, url) {
  const id = url.pathname === ownerApi ? null : url.pathname.slice(ownerApi.length + 1);
  if (id !== null && !idPattern.test(id)) return json({ error: '找不到這筆申請。' }, 404);
  if (request.method !== (id === null ? 'GET' : 'POST')) return methodError(id === null ? 'GET' : 'POST');

  let body = null;
  if (id !== null) {
    if (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
      return json({ error: '請從私人報價系統進行審核。' }, 403);
    }
    body = await reviewAction(request);
    if (!body) return json({ error: '審核資料格式有誤。' }, 400);
  }

  const portal = configuredPortal(env);
  if (!portal) return json({ error: '員工入口尚未完成連接。' }, 503);
  const requestHeaders = { Authorization: 'Bearer ' + portal.token, Accept: 'application/json' };
  if (portal.edgeToken) requestHeaders['OAI-Sites-Authorization'] = 'Bearer ' + portal.edgeToken;
  const path = '/api/admin/requests' + (id === null ? '' : '/' + id);
  if (body) requestHeaders['Content-Type'] = 'application/json';
  try {
    const response = await fetch(new URL(path, portal.origin), {
      method: request.method,
      headers: requestHeaders,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return json({ error: '找不到這筆申請。' }, 404);
    if (response.status === 409) return json({ error: '申請狀態已更新，請重新整理清單。' }, 409);
    if (response.status === 503 && (await response.json().catch(() => null))?.error === 'unconfigured') {
      return json({ error: 'LINE 登入尚未連接。' }, 503);
    }
    if (!response.ok) return json({ error: '員工入口暫時無法連接。' }, 502);
    const value = await response.json();
    if (id === null) {
      const rows = Array.isArray(value?.requests) ? value.requests.map(reviewRecord) : null;
      if (rows && rows.every(Boolean)) return json({ requests: rows });
    } else {
      const row = reviewRecord(value?.request);
      const nextStatus = body.action === 'approve' ? 'approved' : 'revoked';
      if (row?.requestId === id && row.status === nextStatus) return json({ request: row });
    }
    return json({ error: '員工入口回傳格式有誤。' }, 502);
  } catch {
    return json({ error: '員工入口暫時無法連接。' }, 502);
  }
}

async function makeMediaIndex(catalog) {
  const paths = new Set();
  for (const { image, galleryImages = [] } of catalog.products) {
    for (const path of [image, ...galleryImages]) {
      if (typeof path === 'string' && (r2MediaPattern.test(path) || bundleMediaPattern.test(path))) paths.add(path);
    }
  }
  const encoder = new TextEncoder();
  const entries = await Promise.all([...paths].map(async (path) => {
    const bytes = encoder.encode('staff-catalog:v1:' + path);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return [path, id];
  }));
  return { byPath: new Map(entries), byId: new Map(entries.map(([path, id]) => [id, path])) };
}

function catalogMediaIndex(catalog) {
  if (!mediaIndexes.has(catalog)) mediaIndexes.set(catalog, makeMediaIndex(catalog));
  return mediaIndexes.get(catalog);
}

function catalogProduct(product, media, mainland) {
  const imageUrl = (path) => {
    const id = media.byPath.get(path);
    return id ? portalMedia + id : undefined;
  };
  const shared = {
    name: product.name,
    unit: product.unit,
    specs: product.specs?.map(({ label, value }) => ({ label, value })),
    image: imageUrl(product.image),
    galleryImages: product.galleryImages?.map(imageUrl).filter(Boolean),
  };
  if (mainland) return { ...shared, sku: product.code, price: product.price, pack: product.pack, category: product.category };
  return {
    ...shared,
    sku: product.sku,
    variant: product.variant,
    albumCategory: product.albumCategory,
    additionalAlbumCategories: product.additionalAlbumCategories,
    albumListedOn: product.albumListedOn,
    tiers: product.tiers.map(({ label, quantity, unitPrice, total, consult, note }) => ({ label, quantity, unitPrice, total, consult, note })),
    availableQuantity: Number.isSafeInteger(product.availableQuantity) && product.availableQuantity >= 0 ? product.availableQuantity : undefined,
  };
}

async function readCatalogMedia(request, env, url, source) {
  let response;
  if (r2MediaPattern.test(source)) {
    response = await stockMediaResponse(request, env, source, true);
  } else if (env.ASSETS) {
    response = await env.ASSETS.fetch(new Request(new URL(source.slice(1), url.origin), { method: request.method }));
  }
  const contentType = mediaTypes[source.slice(source.lastIndexOf('.') + 1).toLowerCase()];
  if (!response || response.status === 503) return new Response(null, { status: 503, headers });
  if (response.status !== 200 || response.headers.get('Content-Type')?.split(';')[0].trim() !== contentType) {
    return new Response(null, { status: 404, headers });
  }
  const outgoing = new Headers({ ...headers, 'Content-Type': contentType });
  const length = response.headers.get('Content-Length');
  if (length !== null && /^\d+$/.test(length)) outgoing.set('Content-Length', length);
  return new Response(request.method === 'HEAD' ? null : response.body, { headers: outgoing });
}

function mainlandSource(env, origin, loadMainland) {
  if (!env.ASSETS) throw new Error('Catalog assets unavailable');
  if (!mainlandCatalogs.has(env.ASSETS)) {
    const catalog = loadMainland(env, origin).then((products) => {
      if (!Array.isArray(products)) throw new Error('Invalid mainland catalog');
      return { products };
    }).catch((error) => {
      mainlandCatalogs.delete(env.ASSETS);
      throw error;
    });
    mainlandCatalogs.set(env.ASSETS, catalog);
  }
  return mainlandCatalogs.get(env.ASSETS);
}

async function sourceResponse(request, env, url, catalog, withAvailableStock, loadMainland) {
  if (!feedAuthorized(request, env)) return json({ error: '需要現貨資料讀取授權。' }, 401);
  const isList = url.pathname === sourceApi;
  if (request.method !== 'GET' && (isList || request.method !== 'HEAD')) {
    return methodError(isList ? 'GET' : 'GET, HEAD');
  }
  if (!catalog || !Array.isArray(catalog.products)) return json({ error: '現貨資料暫時無法使用。' }, 503);

  try {
    if (!isList) {
      const id = url.pathname.slice(sourceApi.length + '/media/'.length);
      if (!mediaIdPattern.test(id)) return new Response(null, { status: 404, headers });
      let source = (await catalogMediaIndex(catalog)).byId.get(id);
      if (!source && env.ASSETS) {
        const mainland = await mainlandSource(env, url.origin, loadMainland);
        source = (await catalogMediaIndex(mainland)).byId.get(id);
      }
      return source ? await readCatalogMedia(request, env, url, source) : new Response(null, { status: 404, headers });
    }
    const mode = url.searchParams.get('mode');
    if (mode !== null && mode !== 'stock' && mode !== 'mainland') return json({ error: '找不到這個商品類別。' }, 400);
    const mainland = mode === 'mainland';
    const data = mainland ? await mainlandSource(env, url.origin, loadMainland) : await withAvailableStock(catalog, env);
    const imageIndex = await catalogMediaIndex(mainland ? data : catalog);
    return json({
      version: 1,
      checkedAt: data.checkedAt ?? null,
      inventoryUpdatedAt: data.inventoryUpdatedAt ?? null,
      products: data.products.map((product) => catalogProduct(product, imageIndex, mainland)),
    });
  } catch {
    return json({ error: '現貨資料暫時無法使用。' }, 503);
  }
}

const reviewHtml = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>員工存取審核｜長頸鹿內部報價系統</title>
  <link rel="stylesheet" href="/staff-access/review.css">
  <script src="/staff-access/review.js" defer></script>
</head>
<body>
  <main>
    <a href="/">返回內部報價系統</a>
    <header><h1>員工存取審核</h1><button id="reload" type="button">重新整理</button></header>
    <p id="notice" role="status" aria-live="polite">正在讀取申請…</p>
    <div id="requests"></div>
  </main>
</body>
</html>`;

const reviewCss = `
:root { color-scheme: light; color: #1e2a42; background: #f8f7f3; font: 16px/1.6 system-ui, sans-serif; }
main { max-width: 48rem; margin: auto; padding: clamp(1rem, 4vw, 3rem); }
a { color: #233958; text-underline-offset: .15em; }
header, li { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; justify-content: space-between; }
h1 { font-size: clamp(1.45rem, 5vw, 2rem); line-height: 1.2; }
h2 { font-size: 1.2rem; margin: 1.5rem 0 .5rem; }
ul { padding: 0; list-style: none; }
li { border: 1px solid #ddd9cf; border-radius: .55rem; margin-block: .5rem; padding: .7rem .9rem; background: white; }
strong, small { display: block; overflow-wrap: anywhere; }
small { color: #515866; }
li div { min-width: 0; flex: 1 1 12rem; }
button { border: 1px solid #2d4260; border-radius: .45rem; padding: .42rem .75rem; background: #fff; color: #233958; font: inherit; cursor: pointer; }
button[data-approve] { color: #f9e1a7; background: #1e304b; }
button:focus-visible, a:focus-visible { outline: 3px solid #b17724; outline-offset: 3px; }
button:disabled { opacity: .6; cursor: wait; }
#notice { color: #515866; min-height: 1.6em; }
`;

function reviewScript() {
  const list = document.getElementById('requests');
  const notice = document.getElementById('notice');
  const refresh = document.getElementById('reload');
  const endpoint = '/api/staff-access/requests';
  const time = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei' });
  let busy = false;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  async function request(path, options) {
    const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '申請資料暫時無法使用。');
    return result;
  }

  function render(rows) {
    const sections = [];
    for (const [status, label] of [['pending', '待審核'], ['approved', '已核准'], ['revoked', '已撤銷']]) {
      const section = element('section');
      const matches = rows.filter((row) => row.status === status).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
      section.append(element('h2', label + '（' + matches.length + '）'));
      if (!matches.length) {
        section.append(element('p', '目前沒有申請。'));
      } else {
        const items = element('ul');
        for (const row of matches) {
          const item = element('li');
          const details = element('div');
          details.append(element('strong', row.displayName || '未顯示 LINE 暱稱'));
          details.append(element('small', row.requestId + ' · 申請 ' + time.format(new Date(row.requestedAt))));
          if (row.reviewedAt) details.append(element('small', '審核 ' + time.format(new Date(row.reviewedAt))));
          item.append(details);
          const action = status === 'approved' ? 'revoke' : 'approve';
          const button = element('button', status === 'revoked' ? '重新核准' : action === 'approve' ? '核准' : '撤銷');
          button.type = 'button';
          button.setAttribute('aria-label', button.textContent + ' ' + (row.displayName || row.requestId));
          if (action === 'approve') button.dataset.approve = '';
          button.addEventListener('click', async () => {
            if (busy) return;
            busy = true;
            refresh.disabled = true;
            for (const actionButton of list.querySelectorAll('button')) actionButton.disabled = true;
            notice.textContent = '正在送出審核…';
            try {
              const result = await request(endpoint + '/' + row.requestId, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, expectedStatus: status }),
              });
              render(rows.map((item) => item.requestId === row.requestId ? result.request : item));
              notice.textContent = action === 'approve' ? '已核准申請。' : '已撤銷存取權。';
            } catch (error) {
              notice.textContent = error.message;
            } finally {
              busy = false;
              refresh.disabled = false;
              for (const actionButton of list.querySelectorAll('button')) actionButton.disabled = false;
              refresh.focus();
            }
          });
          item.append(button);
          items.append(item);
        }
        section.append(items);
      }
      sections.push(section);
    }
    list.replaceChildren(...sections);
  }

  async function load() {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    notice.textContent = '正在讀取申請…';
    try {
      const { requests } = await request(endpoint);
      render(requests);
      notice.textContent = '';
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      busy = false;
      refresh.disabled = false;
    }
  }

  refresh.addEventListener('click', load);
  load();
}

function reviewAsset(path) {
  if (path === ownerPage || path === ownerPage + '/') {
    return new Response(reviewHtml, { headers: {
      ...headers,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'self' https://chatgpt.com",
    } });
  }
  if (path === ownerPage + '/review.js') {
    return new Response('(' + reviewScript.toString() + ')();', { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } });
  }
  if (path === ownerPage + '/review.css') {
    return new Response(reviewCss, { headers: { ...headers, 'Content-Type': 'text/css; charset=utf-8' } });
  }
  return json({ error: '找不到員工審核頁面。' }, 404);
}

export function getStaffAccessResponse(request, env, url, { ownerSignedIn, stockProductIndex, withAvailableStock, loadMainland }) {
  const path = url.pathname;
  if (path === sourceApi || path.startsWith(sourceApi + '/media/')) {
    return sourceResponse(request, env, url, stockProductIndex, withAvailableStock, loadMainland);
  }
  const isOwnerPage = path === ownerPage || path.startsWith(ownerPage + '/');
  const isOwnerApi = path === ownerApi || path.startsWith(ownerApi + '/');
  if (!isOwnerPage && !isOwnerApi) return null;
  if (!ownerSignedIn(request, env)) return json({ error: '請以網站擁有者帳號登入。' }, 401);
  if (isOwnerApi) return proxyReview(request, env, url);
  if (request.method !== 'GET') return methodError('GET');
  return reviewAsset(path);
}
