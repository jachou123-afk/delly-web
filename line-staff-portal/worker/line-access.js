const authorizeUrl = 'https://access.line.me/oauth2/v2.1/authorize';
const lineIssuer = 'https://access.line.me';
const lineTokenBase = 'https://api.line.me/oauth2/v2.1';
const callbackPath = '/auth/line/callback';
const adminPath = '/api/admin/requests';
const loginCookie = '__Host-staff_line_flow';
const sessionCookie = '__Host-staff_line_session';
const loginSeconds = 10 * 60;
const sessionSeconds = 8 * 60 * 60;
const randomTokenPattern = /^[a-f0-9]{64}$/;
const requestIdPattern = /^LS-[0-9A-F]{12}$/;
const bearerTokenPattern = /^[A-Za-z0-9._~-]{32,128}$/;

function originSetting(env) {
  if (typeof env.LINE_PORTAL_ORIGIN !== 'string') return null;
  try {
    const url = new URL(env.LINE_PORTAL_ORIGIN);
    if (url.protocol === 'https:' && url.href === url.origin + '/') return url.origin;
  } catch {
    return null;
  }
  return null;
}

function settings(request, env) {
  const origin = originSetting(env);
  const channelId = env.LINE_LOGIN_CHANNEL_ID;
  const secret = env.LINE_LOGIN_CHANNEL_SECRET;
  if (!origin || new URL(request.url).origin !== origin || !env.DB?.prepare || !env.DB?.batch ||
    typeof channelId !== 'string' || !/^\d{1,32}$/.test(channelId) ||
    typeof secret !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(secret)) return null;
  return { origin, channelId, secret, db: env.DB };
}

function headers(extra) {
  return {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
}

function json(status, body, extra) {
  return Response.json(body, { status, headers: headers(extra) });
}

function redirect(location, cookie) {
  const next = headers({ Location: location });
  if (cookie) next['Set-Cookie'] = cookie;
  return new Response(null, { status: 303, headers: next });
}

function makeCookie(name, token, lifetime) {
  return `${name}=${token}; Max-Age=${lifetime}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

function readCookie(request, name) {
  const items = (request.headers.get('Cookie') || '').split(';').map((item) => item.trim());
  const matches = items.filter((item) => item.startsWith(`${name}=`));
  const value = matches.length === 1 ? matches[0].slice(name.length + 1) : '';
  return randomTokenPattern.test(value) ? value : null;
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(length = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(length)));
}

async function digest(value) {
  const input = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

async function hash(value) {
  return hex(await digest(value));
}

async function pkceChallenge(verifier) {
  const bytes = await digest(verifier);
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function adminAuthenticated(request, token) {
  const presented = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9._~-]{32,128})$/i)?.[1];
  if (typeof token !== 'string' || !bearerTokenPattern.test(token) || !presented) return false;
  const [expected, received] = await Promise.all([digest(token), digest(presented)]);
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ received[index];
  return difference === 0;
}

function details(row) {
  return { status: row.status, requestId: row.request_id, displayName: row.display_name };
}

function adminDetails(row) {
  const result = { ...details(row), requestedAt: new Date(row.requested_at).toISOString() };
  if (row.reviewed_at !== null) result.reviewedAt = new Date(row.reviewed_at).toISOString();
  return result;
}

async function sessionFor(request, config) {
  const token = readCookie(request, sessionCookie);
  if (!token) return null;
  const row = await config.db.prepare(`SELECT a.status, a.request_id, a.display_name
    FROM line_staff_sessions s JOIN line_staff_accounts a ON a.account_key = s.account_key
    WHERE s.token_hash = ? AND a.channel_id = ? AND s.expires_at > ?
      AND (s.access_version = a.access_version OR a.status = 'revoked')`)
    .bind(await hash(token), config.channelId, Date.now()).first();
  return row ? details(row) : null;
}

export async function readStaffSession(request, env) {
  const config = settings(request, env);
  if (!config) return null;
  try {
    return await sessionFor(request, config);
  } catch {
    return null;
  }
}

async function beginLogin(request, config) {
  const browser = readCookie(request, loginCookie) || randomHex();
  const state = randomHex();
  const nonce = randomHex();
  const verifier = randomHex();
  const now = Date.now();
  const [stateHash, browserHash, challenge] = await Promise.all([hash(state), hash(browser), pkceChallenge(verifier)]);
  await config.db.batch([
    config.db.prepare('DELETE FROM line_staff_login_flows WHERE expires_at <= ?').bind(now),
    config.db.prepare(`INSERT INTO line_staff_login_flows
      (state_hash, browser_hash, channel_id, nonce, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(stateHash, browserHash, config.channelId, nonce, verifier, now + loginSeconds * 1000),
  ]);
  const next = new URL(authorizeUrl);
  next.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.channelId,
    redirect_uri: config.origin + callbackPath,
    state,
    scope: 'openid profile',
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return redirect(next.href, makeCookie(loginCookie, browser, loginSeconds));
}

async function linePost(path, parameters) {
  const response = await fetch(`${lineTokenBase}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(parameters),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('LINE sign-in could not be verified');
  return response.json();
}

async function verifiedProfile(code, flow, config) {
  const tokens = await linePost('token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.origin + callbackPath,
    client_id: config.channelId,
    client_secret: config.secret,
    code_verifier: flow.code_verifier,
  });
  if (typeof tokens?.id_token !== 'string' || tokens.id_token.length > 8192 || !tokens.id_token) return null;
  const claims = await linePost('verify', { id_token: tokens.id_token, client_id: config.channelId, nonce: flow.nonce });
  if (claims?.iss !== lineIssuer || claims.aud !== config.channelId || claims.nonce !== flow.nonce ||
    typeof claims.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub) ||
    !Number.isSafeInteger(claims.exp) || claims.exp * 1000 <= Date.now()) return null;
  return claims;
}

function safeDisplayName(value) {
  if (typeof value !== 'string') return 'LINE 使用者';
  const clean = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return Array.from(clean).slice(0, 80).join('') || 'LINE 使用者';
}

async function issueSession(request, profile, config) {
  const { db, channelId } = config;
  const token = randomHex();
  const now = Date.now();
  const [accountKey, tokenHash] = await Promise.all([hash(`${lineIssuer}\n${channelId}\n${profile.sub}`), hash(token)]);
  const oldSession = readCookie(request, sessionCookie);
  const cleanup = [db.prepare('DELETE FROM line_staff_sessions WHERE expires_at <= ?').bind(now)];
  if (oldSession) cleanup.push(db.prepare('DELETE FROM line_staff_sessions WHERE token_hash = ?').bind(await hash(oldSession)));
  await db.batch([
    ...cleanup,
    db.prepare(`INSERT INTO line_staff_accounts
      (account_key, channel_id, request_id, display_name, status, requested_at) VALUES (?, ?, ?, ?, 'pending', ?)
      ON CONFLICT(account_key) DO UPDATE SET display_name = excluded.display_name`)
      .bind(accountKey, channelId, 'LS-' + randomHex(6).toUpperCase(), safeDisplayName(profile.name), now),
    db.prepare(`INSERT INTO line_staff_sessions (token_hash, account_key, access_version, expires_at)
      SELECT ?, account_key, access_version, ? FROM line_staff_accounts WHERE account_key = ?`)
      .bind(tokenHash, now + sessionSeconds * 1000, accountKey),
  ]);
  return redirect('/', makeCookie(sessionCookie, token, sessionSeconds));
}

async function finishLogin(request, config, params) {
  const browser = readCookie(request, loginCookie);
  const [state] = params.getAll('state');
  if (!browser || !randomTokenPattern.test(state || '') || params.getAll('state').length !== 1) {
    return redirect('/?login=failed');
  }
  const [stateHash, browserHash] = await Promise.all([hash(state), hash(browser)]);
  // Consume each challenge once even if the provider exchange subsequently fails.
  const flow = await config.db.prepare(`DELETE FROM line_staff_login_flows WHERE state_hash = ? AND browser_hash = ?
    AND channel_id = ? AND expires_at > ? RETURNING nonce, code_verifier`)
    .bind(stateHash, browserHash, config.channelId, Date.now()).first();
  if (!flow) return redirect('/?login=failed');
  const error = params.get('error')?.toLowerCase();
  if (error) return redirect(error === 'access_denied' ? '/?login=cancelled' : '/?login=failed');
  const codes = params.getAll('code');
  if (codes.length !== 1 || !/^[\x21-\x7e]{1,2048}$/.test(codes[0])) return redirect('/?login=failed');
  const profile = await verifiedProfile(codes[0], flow, config);
  return profile ? issueSession(request, profile, config) : redirect('/?login=failed');
}

async function logout(request, env) {
  const origin = originSetting(env);
  if (!origin || new URL(request.url).origin !== origin || request.headers.get('Origin') !== origin) {
    return json(403, { error: 'forbidden' });
  }
  const token = readCookie(request, sessionCookie);
  if (token && env.DB?.prepare) {
    await env.DB.prepare('DELETE FROM line_staff_sessions WHERE token_hash = ?').bind(await hash(token)).run();
  }
  return json(200, { status: 'anonymous' }, { 'Set-Cookie': makeCookie(sessionCookie, '', 0) });
}

function only(method) {
  return json(405, { error: 'method_not_allowed' }, { Allow: method });
}

async function readAction(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '') || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + decoder.decode());
    if (!body || Array.isArray(body) || Object.keys(body).length !== 2) return null;
    const { action, expectedStatus } = body;
    if (action === 'approve' && (expectedStatus === 'pending' || expectedStatus === 'revoked')) {
      return { status: 'approved', expectedStatus };
    }
    if (action === 'revoke' && expectedStatus === 'approved') return { status: 'revoked', expectedStatus };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  return null;
}

async function admin(request, env, path) {
  if (!await adminAuthenticated(request, env.LINE_STAFF_ADMIN_TOKEN)) return json(401, { error: 'unauthorized' });
  const config = settings(request, env);
  if (!config) return json(503, { error: 'unconfigured' });
  if (path === adminPath) {
    if (request.method !== 'GET') return only('GET');
    const list = await config.db.prepare(`SELECT request_id, display_name, status, requested_at, reviewed_at
      FROM line_staff_accounts WHERE channel_id = ?
      ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, requested_at DESC`)
      .bind(config.channelId).all();
    return json(200, { requests: list.results.map(adminDetails) });
  }
  const requestId = path.slice(adminPath.length + 1);
  if (!requestIdPattern.test(requestId)) return json(404, { error: 'not_found' });
  if (request.method !== 'POST') return only('POST');
  const transition = await readAction(request);
  if (!transition) return json(400, { error: 'invalid_action' });
  const { status, expectedStatus } = transition;
  // Keep pending sessions usable on approval, but never revive an old session after revocation.
  const row = await config.db.prepare(`UPDATE line_staff_accounts SET
      access_version = access_version + ?,
      reviewed_at = ?,
      status = ?
    WHERE request_id = ? AND channel_id = ? AND status = ?
    RETURNING request_id, display_name, status, requested_at, reviewed_at`)
    .bind(status === 'revoked' ? 1 : 0, Date.now(), status, requestId, config.channelId, expectedStatus).first();
  if (row) return json(200, { request: adminDetails(row) });
  const exists = await config.db.prepare('SELECT 1 FROM line_staff_accounts WHERE request_id = ? AND channel_id = ?')
    .bind(requestId, config.channelId).first();
  return exists ? json(409, { error: 'status_changed' }) : json(404, { error: 'not_found' });
}

export async function lineAccessResponse(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === adminPath || path.startsWith(adminPath + '/')) return await admin(request, env, path);
    if (path === '/api/logout') return request.method === 'POST' ? await logout(request, env) : only('POST');
    if (path === '/api/session') {
      if (request.method !== 'GET') return only('GET');
      const config = settings(request, env);
      return json(200, config ? await sessionFor(request, config) || { status: 'anonymous' } : { status: 'unconfigured' });
    }
    if (path === '/auth/line' || path === callbackPath) {
      if (request.method !== 'GET') return only('GET');
      const config = settings(request, env);
      if (!config) return json(503, { error: 'unconfigured' });
      return path === callbackPath ? await finishLogin(request, config, url.searchParams) : await beginLogin(request, config);
    }
    return null;
  } catch {
    return path === callbackPath ? redirect('/?login=failed') : json(503, { error: 'unavailable' });
  }
}
