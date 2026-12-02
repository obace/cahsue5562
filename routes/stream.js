'use strict';

const express = require('express');
const fs = require('fs');
const fsPromises = require('fs/promises');
const path = require('path');
const mime = require('mime-types');
const {
  authMiddleware,
  makeStreamAuth,
  generateStreamToken,
} = require('../lib/auth');
const { resolveSafePath, isAccessDenied } = require('../lib/paths');
const { DOWNLOAD_DIR } = require('../lib/config');

const router = express.Router();

/**
 * GET /token?path=<relativePath>
 * Mint a short-lived token authorizing streaming of exactly one file.
 * Requires a normal (header) session token.
 */
router.get('/token', authMiddleware, (req, res) => {
  const relativePath = req.query.path;
  if (!relativePath || typeof relativePath !== 'string') {
    return res.status(400).json({ error: 'File path is required' });
  }
  try {
    // Ensure the path is inside DOWNLOAD_DIR before issuing a token for it.
    resolveSafePath(relativePath, DOWNLOAD_DIR);
  } catch (err) {
    if (isAccessDenied(err)) return res.status(403).json({ error: err.message });
    return res.status(400).json({ error: 'Invalid path' });
  }
  res.json({ token: generateStreamToken(relativePath) });
});

/**
 * Auth for the media endpoint: accept a stream-scoped token for this exact
 * file, or a valid (non-revoked) session token.
 */
const streamAuth = makeStreamAuth('stream', (claims, req) => claims.p === req.params[0]);

/**
 * GET /video/*
 * Stream a file with HTTP Range support. Path is relative to DOWNLOAD_DIR.
 */
router.get('/video/*', streamAuth, async (req, res) => {
  try {
    const relativePath = req.params[0];

    if (!relativePath) {
      return res.status(400).json({ error: 'File path is required' });
    }

    const filePath = resolveSafePath(relativePath, DOWNLOAD_DIR);

    let stat;
    try {
      stat = await fsPromises.stat(filePath);
    } catch (e) {
      if (e.code === 'ENOENT') {
        console.log(`[MagnetFlow] Stream 404: ${filePath}`);
        return res.status(404).json({ error: 'File not found' });
      }
      throw e;
    }
    if (stat.isDirectory()) {
      return res.status(400).json({ error: 'Cannot stream a directory' });
    }

    const fileSize = stat.size;
    const contentType = mime.lookup(filePath) || 'application/octet-stream';
    const fileName = path.basename(filePath);
    if (req.query.download === '1' || req.query.download === 'true') {
      const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
      );
    }
    res.setHeader('Accept-Ranges', 'bytes');
    // Allow the browser to cache the streamed media for this session
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      if (fileSize === 0) {
        res.setHeader('Content-Range', 'bytes */0');
        return res.status(416).end();
      }
      const m = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim());
      if (!m || (!m[1] && !m[2])) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }

      let start;
      let end;
      if (!m[1] && m[2]) {
        // Suffix byte range: bytes=-N (last N bytes)
        const suffix = parseInt(m[2], 10);
        if (!suffix || suffix <= 0) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          return res.status(416).end();
        }
        start = Math.max(0, fileSize - suffix);
        end = fileSize - 1;
      } else {
        start = parseInt(m[1], 10);
        end = m[2] ? parseInt(m[2], 10) : fileSize - 1;
      }

      if (isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || end < start) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }

      const clampedEnd = Math.min(end, fileSize - 1);
      const chunkSize = clampedEnd - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${clampedEnd}/${fileSize}`,
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });

      const stream = fs.createReadStream(filePath, {
        start,
        end: clampedEnd,
        highWaterMark: 256 * 1024, // 256KB chunks for smoother streaming
      });
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', (err) => {
        console.error('[MagnetFlow] Stream read error:', err.message);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
      });

      const stream = fs.createReadStream(filePath, {
        highWaterMark: 256 * 1024, // 256KB chunks for smoother streaming
      });
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', (err) => {
        console.error('[MagnetFlow] Stream read error:', err.message);
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
    }
  } catch (err) {
    console.error('[MagnetFlow] Stream error:', err.message);
    if (isAccessDenied(err)) {
      return res.status(403).json({ error: err.message });
    }
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
