'use strict';

// A valid secret must be set before requiring the auth module.
process.env.JWT_SECRET = 'test-secret-0123456789-abcdef';

const test = require('node:test');
const assert = require('node:assert');
const {
  generateToken,
  verifyToken,
  generateStreamToken,
  generateThumbToken,
  generateRemoteStreamToken,
  generateRemoteThumbToken,
  extractToken,
  hashPassword,
  comparePassword,
  assertSecretConfigured,
  authMiddleware,
  makeStreamAuth,
  DEFAULT_SECRET,
} = require('../lib/auth');

test('generateToken / verifyToken round-trips the payload', () => {
  const token = generateToken({ username: 'alice' });
  const decoded = verifyToken(token);
  assert.strictEqual(decoded.username, 'alice');
  assert.strictEqual(decoded.exp - decoded.iat, 180 * 86400);
});

test('generateStreamToken is scoped to a single file path', () => {
  const token = generateStreamToken('movies/a.mp4');
  const decoded = verifyToken(token);
  assert.strictEqual(decoded.t, 'stream');
  assert.strictEqual(decoded.p, 'movies/a.mp4');
});

test('verifyToken rejects a tampered token', () => {
  const token = generateToken({ username: 'alice' });
  assert.throws(() => verifyToken(token + 'x'));
});

test('extractToken reads the Authorization header', () => {
  const req = { headers: { authorization: 'Bearer abc.def.ghi' }, query: {} };
  assert.strictEqual(extractToken(req), 'abc.def.ghi');
});

test('extractToken falls back to the query token', () => {
  const req = { headers: {}, query: { token: 'qtok' } };
  assert.strictEqual(extractToken(req), 'qtok');
});

test('extractToken prefers the header over the query', () => {
  const req = { headers: { authorization: 'Bearer hdr' }, query: { token: 'qtok' } };
  assert.strictEqual(extractToken(req), 'hdr');
});

test('extractToken returns null when no token is present', () => {
  assert.strictEqual(extractToken({ headers: {}, query: {} }), null);
});

test('password hashing verifies correctly and rejects wrong passwords', async () => {
  const hash = await hashPassword('s3cret-pass');
  assert.ok(await comparePassword('s3cret-pass', hash));
  assert.strictEqual(await comparePassword('wrong', hash), false);
});

test('assertSecretConfigured throws on the insecure default', () => {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = DEFAULT_SECRET;
  assert.throws(() => assertSecretConfigured(), /insecure default/);
  process.env.JWT_SECRET = original;
});

test('assertSecretConfigured throws when secret is too short', () => {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'short';
  assert.throws(() => assertSecretConfigured(), /too short/);
  process.env.JWT_SECRET = original;
});

test('assertSecretConfigured passes with a strong secret', () => {
  assert.doesNotThrow(() => assertSecretConfigured());
});

test('authMiddleware rejects scoped stream/thumb tokens', async () => {
  const tok = generateStreamToken('movies/a.mp4');
  const req = { headers: { authorization: 'Bearer ' + tok }, query: {} };
  let statusCode = 0;
  let body = null;
  const res = {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; return this; },
  };
  await authMiddleware(req, res, () => { throw new Error('should not call next'); });
  assert.strictEqual(statusCode, 403);
  assert.match(body.error, /Scoped token/);
});

test('makeStreamAuth enforces scope and target matching', async () => {
  const localStreamAuth = makeStreamAuth('stream', (c, req) => c.p === req.params[0]);
  const rstreamTok = generateRemoteStreamToken('gd', 'movies/a.mp4');
  const thumbTok = generateThumbToken('movies/a.mp4');
  const validTok = generateStreamToken('movies/a.mp4');

  const run = async (token, filePath) => {
    let statusCode = 200;
    let passed = false;
    const req = { headers: {}, query: { token }, params: { 0: filePath } };
    const res = {
      status(c) { statusCode = c; return this; },
      json() { return this; },
    };
    await localStreamAuth(req, res, () => { passed = true; });
    return { statusCode, passed };
  };

  assert.deepStrictEqual(await run(rstreamTok, 'movies/a.mp4'), { statusCode: 403, passed: false });
  assert.deepStrictEqual(await run(thumbTok, 'movies/a.mp4'), { statusCode: 403, passed: false });
  assert.deepStrictEqual(await run(validTok, 'movies/other.mp4'), { statusCode: 403, passed: false });
  assert.deepStrictEqual(await run(validTok, 'movies/a.mp4'), { statusCode: 200, passed: true });

  const rthumbAuth = makeStreamAuth('rthumb', (c, req) => c.r === req.query.remote && c.p === req.query.path);
  const rthumbTok = generateRemoteThumbToken('onedrive', 'video/1.mp4');
  let rCode = 200;
  let rPassed = false;
  await rthumbAuth(
    { headers: {}, query: { token: rthumbTok, remote: 'onedrive', path: 'video/1.mp4' } },
    { status(c) { rCode = c; return this; }, json() { return this; } },
    () => { rPassed = true; }
  );
  assert.strictEqual(rCode, 200);
  assert.strictEqual(rPassed, true);
});
