import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { lineAccessResponse, readStaffSession } from '../worker/line-access.js';

const origin = 'https://staff.example.com';
const authPath = '/auth/line';
const callbackPath = '/auth/line/callback';
const sessionPath = '/api/session';
const adminPath = '/api/admin/requests';
const adminToken = 'test-only-portal-bearer-token-0123456789';
const channelId = '1234567890';
const channelSecret = 'test-only-line-channel-secret';
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON');
const schema = await readFile(new URL('../drizzle/0000_line_staff.sql', import.meta.url), 'utf8');
sqlite.exec(schema);

const db = {
  prepare(sql) {
    const prepared = sqlite.prepare(sql);
    return {
      bind(...args) {
        return {
          first: async () => prepared.get(...args) ?? null,
          all: async () => ({ results: prepared.all(...args) }),
          run: async () => prepared.run(...args),
        };
      },
    };
  },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      for (const statement of statements) await statement.run();
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

const env = { DB: db, LINE_PORTAL_ORIGIN: origin, LINE_LOGIN_CHANNEL_ID: channelId,
  LINE_LOGIN_CHANNEL_SECRET: channelSecret, LINE_STAFF_ADMIN_TOKEN: adminToken };
const lineCodes = new Map();
let tokenCalls = 0;
const actualFetch = globalThis.fetch;

globalThis.fetch = async (url, init) => {
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.body.get('client_id'), channelId);
  if (url === 'https://api.line.me/oauth2/v2.1/token') {
    tokenCalls += 1;
    const code = init.body.get('code');
    const entry = lineCodes.get(code);
    assert.ok(entry);
    assert.equal(init.body.get('grant_type'), 'authorization_code');
    assert.equal(init.body.get('client_secret'), channelSecret);
    assert.equal(init.body.get('redirect_uri'), origin + callbackPath);
    assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), entry.challenge);
    return Response.json({ id_token: code });
  }
  assert.equal(url, 'https://api.line.me/oauth2/v2.1/verify');
  const entry = lineCodes.get(init.body.get('id_token'));
  assert.equal(init.body.get('nonce'), entry.nonce);
  return Response.json({ iss: 'https://access.line.me', aud: channelId,
    nonce: entry.wrongNonce ? 'mismatch' : entry.nonce,
    exp: Math.floor(Date.now() / 1000) + 300, sub: entry.sub, name: '  測試同事  ' });
};

const request = (path, init) => new Request(new URL(path, origin), init);
const call = (path, init, configuration = env) => lineAccessResponse(request(path, init), configuration);
const bearer = { Authorization: `Bearer ${adminToken}` };
const status = async (cookie) => (await call(sessionPath, { headers: { Cookie: cookie } })).json();
const cookieValue = (response) => response.headers.get('Set-Cookie').split(';', 1)[0];

async function start(sub, options = {}) {
  const response = await call(authPath);
  assert.equal(response.status, 303);
  assert.match(response.headers.get('Set-Cookie'), /^__Host-staff_line_flow=[a-f0-9]{64};.*Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const authorization = new URL(response.headers.get('Location'));
  assert.equal(authorization.origin, 'https://access.line.me');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.get('redirect_uri'), origin + callbackPath);
  assert.equal(authorization.searchParams.get('scope'), 'openid profile');
  assert.equal(authorization.searchParams.has('client_secret'), false);
  const code = `test-authorization-code-${lineCodes.size}`;
  lineCodes.set(code, { sub, nonce: authorization.searchParams.get('nonce'),
    challenge: authorization.searchParams.get('code_challenge'), ...options });
  const callback = callbackPath + '?' + new URLSearchParams({ code, state: authorization.searchParams.get('state') });
  return { cookie: cookieValue(response), callback };
}

function finish(flow, headers = {}) {
  return call(flow.callback, { headers: { Cookie: flow.cookie, ...headers } });
}

async function review(id, action, expectedStatus, headers = bearer) {
  return call(`${adminPath}/${id}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, expectedStatus }) });
}

try {
  assert.deepEqual(await (await call(sessionPath)).json(), { status: 'anonymous' });
  assert.deepEqual(await (await call(sessionPath, null, { ...env, LINE_LOGIN_CHANNEL_SECRET: undefined })).json(), { status: 'unconfigured' });
  assert.equal(await readStaffSession(request('https://wrong.invalid/api/catalog'), env), null);
  assert.equal(await call('/api/catalog'), null);
  assert.equal((await call(authPath, { method: 'POST' })).status, 405);
  assert.equal((await call(adminPath)).status, 401);
  assert.deepEqual(await (await call(adminPath, { headers: bearer })).json(), { requests: [] });

  const one = await start('test-line-account-one');
  const two = await start('test-line-account-two');
  assert.equal((await finish(one, { Cookie: two.cookie })).headers.get('Location'), '/?login=failed');
  assert.equal(tokenCalls, 0);
  const finished = await finish(one);
  assert.equal(finished.headers.get('Location'), '/');
  assert.match(finished.headers.get('Set-Cookie'), /^__Host-staff_line_session=[a-f0-9]{64}; Max-Age=28800; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  const sessionOne = cookieValue(finished);
  assert.equal((await finish(one)).headers.get('Location'), '/?login=failed');
  assert.equal(tokenCalls, 1);
  const pending = await status(sessionOne);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.displayName, '測試同事');
  assert.match(pending.requestId, /^LS-[A-F0-9]{12}$/);
  assert.deepEqual(await readStaffSession(request('/api/catalog', { headers: { Cookie: sessionOne } }), env), pending);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM line_staff_accounts').get().count, 1);
  assert.equal(sqlite.prepare('SELECT token_hash FROM line_staff_sessions').get().token_hash.includes(sessionOne.split('=')[1]), false);

  assert.equal((await review(pending.requestId, 'approve', 'pending', {})).status, 401);
  assert.equal((await review(pending.requestId, 'self-approve', 'pending')).status, 400);
  assert.equal((await review(pending.requestId, 'approve')).status, 400);
  assert.equal((await review('LS-000000000001', 'approve', 'pending')).status, 404);
  const approved = await (await review(pending.requestId, 'approve', 'pending')).json();
  assert.equal(approved.request.status, 'approved');
  assert.ok(Date.parse(approved.request.reviewedAt));
  assert.equal((await status(sessionOne)).status, 'approved');
  assert.equal((await review(pending.requestId, 'approve', 'pending')).status, 409);

  const sessionTwo = cookieValue(await finish(two));
  const other = await status(sessionTwo);
  assert.equal(other.displayName, pending.displayName);
  assert.notEqual(other.requestId, pending.requestId);
  assert.equal(other.status, 'pending');
  const bad = await start('test-line-token-mismatch', { wrongNonce: true });
  assert.equal((await finish(bad)).headers.get('Location'), '/?login=failed');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM line_staff_accounts').get().count, 2);

  const repeated = await finish(await start('test-line-account-one'), { Cookie: sessionOne + '; ' + one.cookie });
  // Sign-in cookies belong to the current challenge's browser. Completing the actual callback must use that binding.
  assert.equal(repeated.headers.get('Location'), '/?login=failed');
  const again = await start('test-line-account-one');
  const newSession = cookieValue(await finish(again, { Cookie: sessionOne + '; ' + again.cookie }));
  assert.equal((await status(sessionOne)).status, 'anonymous');
  assert.equal((await status(newSession)).status, 'approved');
  assert.equal((await status(newSession)).requestId, pending.requestId);

  const list = await (await call(adminPath, { headers: bearer })).json();
  assert.deepEqual(list.requests.map(({ status: itemStatus }) => itemStatus), ['pending', 'approved']);
  assert.equal(list.requests.every((item) => !('sub' in item)), true);
  assert.equal((await review(pending.requestId, 'revoke', 'approved')).status, 200);
  assert.equal((await status(newSession)).status, 'revoked');
  const staleApproval = await review(pending.requestId, 'approve', 'pending');
  assert.equal(staleApproval.status, 409);
  assert.deepEqual(await staleApproval.json(), { error: 'status_changed' });
  assert.equal((await status(newSession)).status, 'revoked');
  assert.equal((await review(pending.requestId, 'approve', 'revoked')).status, 200);
  assert.equal((await status(newSession)).status, 'anonymous');

  const finalSession = cookieValue(await finish(await start('test-line-account-one')));
  const badLogout = await call('/api/logout', { method: 'POST', headers: { Cookie: finalSession, Origin: 'https://wrong.invalid' } });
  assert.equal(badLogout.status, 403);
  assert.equal((await status(finalSession)).status, 'approved');
  const logout = await call('/api/logout', { method: 'POST', headers: { Cookie: finalSession, Origin: origin } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal((await status(finalSession)).status, 'anonymous');
  console.log('LINE login simulation passed: browser-bound flow, PKCE, one-time callback, pending/approval, revocation, logout');
} finally {
  globalThis.fetch = actualFetch;
  sqlite.close();
}
