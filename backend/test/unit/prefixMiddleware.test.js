const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../../src/server');
const db = require('../../src/shared/db');
const redis = require('../../src/shared/redis');

async function withServer(fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test.after(async () => {
  await db.close().catch(() => {});
  await redis.close().catch(() => {});
});

test('strips /payops/api prefix for health and status routes while keeping unprefixed routes working', async () => {
  await withServer(async (baseUrl) => {
    for (const path of ['/payops/api/health', '/health']) {
      const res = await fetch(`${baseUrl}${path}`);
      const body = await res.json();
      assert.equal(res.status, 200, `Expected 200 for ${path}`);
      assert.equal(body.service, 'payops-backend');
      assert.equal(body.status, 'ok');
    }

    for (const path of ['/payops/api/status', '/status']) {
      const res = await fetch(`${baseUrl}${path}`);
      const body = await res.json();
      assert.notEqual(res.status, 404, `Expected ${path} not to 404`);
      assert.notEqual(body?.error?.code, 'route_not_found');
    }
  });
});

test('strips /payops/api prefix for API routes with query params and avoids partial-segment matches', async () => {
  await withServer(async (baseUrl) => {
    for (const path of ['/payops/api/api/payments?limit=5', '/api/payments?limit=5']) {
      const res = await fetch(`${baseUrl}${path}`);
      const body = await res.json();
      // Payments router requires auth, so reaching 401 confirms the route matched (not route_not_found)
      assert.equal(res.status, 401, `Expected 401 from payments auth middleware for ${path}`);
      assert.notEqual(body?.error?.code, 'route_not_found');
    }

    // Partial-segment prefix must not be stripped
    const partialRes = await fetch(`${baseUrl}/payops/api-other`);
    const partialBody = await partialRes.json();
    assert.equal(partialRes.status, 404);
    assert.equal(partialBody?.error?.code, 'route_not_found');
  });
});
