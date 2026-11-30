import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import portal from '../worker/index.js';

const origin = 'https://employee.example.test';
const sourceOrigin = 'https://owner.example.test';
const sessionToken = 'b'.repeat(64);
const employeeCookie = '__Host-staff_line_session=' + sessionToken;
const mediaId = 'a'.repeat(64);
const mediaPath = '/api/catalog/media/' + mediaId;

test('catalog and images require the same current employee approval', async (t) => {
  const contacted = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    contacted.push([String(url), options.method]);
    assert.equal(options.headers.Authorization, 'Bearer ' + env.LINE_CATALOG_FEED_TOKEN);
    assert.equal(options.headers['OAI-Sites-Authorization'], 'Bearer ' + env.LINE_CATALOG_EDGE_TOKEN);
    assert.equal(Object.keys(options.headers).length, 2);
    assert.equal(options.redirect, 'error');
    if (url.pathname.endsWith(mediaId)) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/webp' } });
    return Response.json({ products: [{ sku: 'TEST-1' }] });
  });
  let status = 'pending';
  const env = {
    LINE_PORTAL_ORIGIN: origin,
    LINE_LOGIN_CHANNEL_ID: '1234567890',
    LINE_LOGIN_CHANNEL_SECRET: 'exercise-only-secret',
    LINE_CATALOG_SOURCE_ORIGIN: sourceOrigin,
    LINE_CATALOG_FEED_TOKEN: 'exercise-only-feed',
    LINE_CATALOG_EDGE_TOKEN: 'exercise-only-edge',
    DB: {
      prepare(sql) {
        assert.match(sql, /SELECT.*a\.status/);
        return { bind(digest, channel) {
          assert.equal(digest, createHash('sha256').update(sessionToken).digest('hex'));
          assert.equal(channel, env.LINE_LOGIN_CHANNEL_ID);
          return { first: async () => ({ status, request_id: 'LS-027900000000', display_name: '測試員工' }) };
        } };
      },
      batch() { assert.fail('A catalog read must avoid database writes'); },
    },
  };
  const request = (path, cookie, method = 'GET') => portal.fetch(new Request(origin + path, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), Authorization: 'Bearer client-value' },
  }), env);
  assert.equal((await request('/api/catalog')).status, 401);
  assert.equal((await request(mediaPath)).status, 401);
  assert.equal((await request('/api/catalog', employeeCookie)).status, 403);
  assert.equal((await request(mediaPath, employeeCookie)).status, 403);
  assert.deepEqual(contacted, []);

  status = 'approved';
  const list = await request('/api/catalog?mode=mainland&extra=ignored', employeeCookie);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await list.json(), { products: [{ sku: 'TEST-1' }] });
  assert.equal((await request(mediaPath, employeeCookie)).headers.get('Content-Type'), 'image/webp');
  const head = await request(mediaPath, employeeCookie, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.deepEqual(contacted, [
    [sourceOrigin + '/api/internal/staff-catalog?mode=mainland', 'GET'],
    [sourceOrigin + '/api/internal/staff-catalog/media/' + mediaId, 'GET'],
    [sourceOrigin + '/api/internal/staff-catalog/media/' + mediaId, 'HEAD'],
  ]);

  status = 'revoked';
  assert.equal((await request('/api/catalog', employeeCookie)).status, 403);
  assert.equal((await request(mediaPath, employeeCookie)).status, 403);
  assert.equal((await request('/catalog-data.js', employeeCookie)).status, 404);
  assert.equal(contacted.length, 3);
});
