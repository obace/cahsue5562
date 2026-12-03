'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getTokenVersions } = require('./users-store');

const DEFAULT_SECRET = 'magnetflow-secret-change-this-in-production';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_SECRET;
const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = process.env.TOKEN_EXPIRY || '180d';
// Short-lived, single-file scoped token used only for media streaming URLs.
const STREAM_TOKEN_EXPIRY = '24h';

/**
 * Validate that a strong JWT secret is configured.
 * Call once at startup; throws if the secret is missing or left at the
 * insecure default value.
 * @throws {Error}
 */
function assertSecretConfigured() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEFAULT_SECRET) {
    throw new Error(
      'JWT_SECRET is missing or set to the insecure default. ' +
        'Set a strong, random JWT_SECRET in your environment (.env) before starting. ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
    );
  }
  if (process.env.JWT_SECRET.length < 16) {
    throw new Error('JWT_SECRET is too short; use at least 16 characters.');
  }
}

/**
 * Hash a plaintext password using bcrypt.
 * @param {string} password
 * @returns {Promise<string>} bcrypt hash
 */
async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compare a plaintext password against a bcrypt hash.
 * @param {string} password
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/**
 * Generate a signed JWT token.
 * @param {object} payload - Data to embed in the token
 * @returns {string} Signed JWT
 */
function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
}

/**
 * Generate a scoped token that authorizes streaming a single file only.
 * Embedded in the media URL instead of the long-lived session JWT, so a leaked
 * URL grants access only to that single file for STREAM_TOKEN_EXPIRY (24h).
 * @param {string} relativePath - file path (relative to DOWNLOAD_DIR)
 * @returns {string}
 */
function generateStreamToken(relativePath) {
  return jwt.sign({ t: 'stream', p: relativePath }, JWT_SECRET, {
    expiresIn: STREAM_TOKEN_EXPIRY,
  });
}

/**
 * Generate a scoped token authorizing thumbnail retrieval for a single file only.
 * @param {string} relativePath
 * @returns {string}
 */
function generateThumbToken(relativePath) {
  return jwt.sign({ t: 'thumb', p: relativePath }, JWT_SECRET, {
    expiresIn: STREAM_TOKEN_EXPIRY,
  });
}

/**
 * Short-lived token authorizing streaming of a single object on a cloud
 * remote (rclone). Scoped to one remote + path.
 * @param {string} remote
 * @param {string} relativePath
 * @returns {string}
 */
function generateRemoteStreamToken(remote, relativePath) {
  return jwt.sign({ t: 'rstream', r: remote, p: relativePath }, JWT_SECRET, {
    expiresIn: STREAM_TOKEN_EXPIRY,
  });
}

/**
 * Short-lived token authorizing thumbnail generation/retrieval for a single
 * cloud object on a remote.
 * @param {string} remote
 * @param {string} relativePath
 * @returns {string}
 */
function generateRemoteThumbToken(remote, relativePath) {
  return jwt.sign({ t: 'rthumb', r: remote, p: relativePath }, JWT_SECRET, {
    expiresIn: STREAM_TOKEN_EXPIRY,
  });
}

/**
 * Verify and decode a JWT token.
 * @param {string} token
 * @returns {object} Decoded payload
 * @throws {Error} If token is invalid or expired
 */
function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

/**
 * Extract a bearer token from the Authorization header, or — as a fallback —
 * from the `token` query parameter. The query fallback exists for media
 * streaming where the browser's <video> element cannot send custom headers.
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  if (typeof req.query?.token === 'string' && req.query.token) {
    return req.query.token;
  }
  return null;
}

/**
 * Check whether a session token's tokenVersion is still current (not revoked
 * by a password change).
 * @param {object} decoded
 * @returns {Promise<boolean>}
 */
async function isSessionValid(decoded) {
  if (!decoded || !decoded.username) return false;
  const versions = await getTokenVersions();
  const current = versions[decoded.username];
  if (current !== undefined && (decoded.tv || 0) !== current) {
    return false;
  }
  return true;
}

/**
 * Build an Express auth middleware for API routes (rejects scoped stream/thumb tokens).
 * @param {object} [opts]
 * @param {boolean} [opts.allowQueryToken=false] - Accept token via ?token= query
 * @returns {import('express').RequestHandler}
 */
function makeAuthMiddleware({ allowQueryToken = false } = {}) {
  return async function authMiddleware(req, res, next) {
    try {
      const token = allowQueryToken
        ? extractToken(req)
        : (req.headers.authorization?.startsWith('Bearer ')
            ? req.headers.authorization.slice(7)
            : null);

      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      const decoded = verifyToken(token);

      // Scoped stream/thumb tokens must never grant access to general API routes.
      if (decoded.t) {
        return res.status(403).json({ error: 'Scoped token cannot access API endpoints' });
      }

      if (!(await isSessionValid(decoded))) {
        return res.status(401).json({ error: 'Session expired, please log in again' });
      }

      req.user = decoded;
      next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}

/**
 * Build an auth middleware for media/thumbnail streaming endpoints.
 * Accepts either a valid session token (checking tokenVersion revocation)
 * or a scoped token matching `expectedScope` and `isTargetMatch(claims, req)`.
 * @param {'stream'|'rstream'|'thumb'} expectedScope
 * @param {(claims: object, req: import('express').Request) => boolean} isTargetMatch
 * @returns {import('express').RequestHandler}
 */
function makeStreamAuth(expectedScope, isTargetMatch) {
  return async function streamAuthHandler(req, res, next) {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    let claims;
    try {
      claims = verifyToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    if (claims.t) {
      if (claims.t !== expectedScope || !isTargetMatch(claims, req)) {
        return res.status(403).json({ error: 'Token is not valid for this resource' });
      }
    } else if (!(await isSessionValid(claims))) {
      return res.status(401).json({ error: 'Session expired, please log in again' });
    }

    req.streamClaims = claims;
    req.user = claims;
    next();
  };
}

// Header-only middleware (used by JSON APIs).
const authMiddleware = makeAuthMiddleware();

// Header-or-query middleware (used by media streaming endpoints).
const streamAuthMiddleware = makeAuthMiddleware({ allowQueryToken: true });

module.exports = {
  DEFAULT_SECRET,
  assertSecretConfigured,
  hashPassword,
  comparePassword,
  generateToken,
  generateStreamToken,
  generateThumbToken,
  generateRemoteStreamToken,
  generateRemoteThumbToken,
  verifyToken,
  extractToken,
  isSessionValid,
  makeStreamAuth,
  authMiddleware,
  streamAuthMiddleware,
};
