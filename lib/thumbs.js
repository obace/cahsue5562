'use strict';

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const THUMB_DIR = path.join(__dirname, '../data/thumbnails');
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico']);
const VIDEO_EXTS = new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'ts', '3gp', 'm4v', 'rmvb', 'rm', 'asf', 'divx', 'mpg', 'mpeg', 'vob']);

fs.mkdir(THUMB_DIR, { recursive: true }).catch(() => {});

const MAX_THUMB_JOBS = 2;
let activeThumbJobs = 0;
const thumbQueue = [];
const pendingThumbs = new Map();

function runWithThumbSlot(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeThumbJobs += 1;
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      } finally {
        activeThumbJobs -= 1;
        const next = thumbQueue.shift();
        if (next) next();
      }
    };
    if (activeThumbJobs < MAX_THUMB_JOBS) run();
    else thumbQueue.push(run);
  });
}

function getThumbType(name) {
  const ext = path.extname(String(name || '')).toLowerCase().slice(1);
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return null;
}

function isThumbable(name) {
  return getThumbType(name) !== null;
}

function hashKey(key) {
  return crypto.createHash('md5').update(String(key)).digest('hex');
}

async function cleanupThumbsForPrefix(pathHash, keepFilename = null) {
  try {
    const files = await fs.readdir(THUMB_DIR);
    await Promise.all(
      files
        .filter((f) => f.startsWith(pathHash + '_') && f !== keepFilename)
        .map((f) => fs.unlink(path.join(THUMB_DIR, f)).catch(() => {}))
    );
  } catch { /* ignore */ }
}

async function cleanupThumbsForKey(key) {
  return cleanupThumbsForPrefix(hashKey(key));
}

/**
 * Return path to a cached JPEG thumbnail, generating it via ffmpeg if needed.
 * Uses a concurrency-limited queue, atomic temp-file write, and mtime/size versioning.
 * @param {{ key: string, version?: string, inputTarget: string, isImage: boolean, timeoutMs?: number }} opts
 * @returns {Promise<string>} absolute path to JPEG thumbnail
 */
async function getOrGenerateThumb({ key, version = '0', inputTarget, isImage, timeoutMs = 20000 }) {
  const pathHash = hashKey(key);
  const verHash = hashKey(String(version || '0')).slice(0, 10);
  const thumbFile = `${pathHash}_${verHash}.jpg`;
  const thumbPath = path.join(THUMB_DIR, thumbFile);

  try {
    await fs.access(thumbPath);
    return thumbPath;
  } catch {
    // Generate below
  }

  let job = pendingThumbs.get(thumbPath);
  if (!job) {
    job = runWithThumbSlot(async () => {
      // Double-check cache in case a queued job just finished it.
      try {
        await fs.access(thumbPath);
        return thumbPath;
      } catch { /* proceed */ }

      const tmpPath = path.join(THUMB_DIR, `.tmp_${pathHash}_${verHash}_${Date.now()}.jpg`);
      const execOpts = { timeout: timeoutMs };
      const isHttp = /^https?:\/\//i.test(inputTarget);
      const rwArgs = isHttp ? ['-rw_timeout', String(Math.max(5000, timeoutMs - 2000) * 1000)] : [];

      try {
        if (isImage) {
          await execFileAsync('ffmpeg', [
            ...rwArgs,
            '-i', inputTarget,
            '-frames:v', '1',
            '-q:v', '4',
            '-vf', "scale='min(480,iw)':-1",
            '-f', 'image2',
            '-y', tmpPath,
          ], execOpts);
        } else {
          const baseArgs = [
            '-i', inputTarget,
            '-vframes', '1',
            '-q:v', '4',
            '-vf', "scale='min(480,iw)':-1",
            '-f', 'image2',
            '-y', tmpPath,
          ];
          try {
            await execFileAsync('ffmpeg', [...rwArgs, '-ss', '00:00:03', ...baseArgs], execOpts);
          } catch {
            await execFileAsync('ffmpeg', [...rwArgs, '-ss', '00:00:00', ...baseArgs], execOpts);
          }
        }
        await fs.rename(tmpPath, thumbPath);
        await cleanupThumbsForPrefix(pathHash, thumbFile);
        return thumbPath;
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }
    }).finally(() => {
      pendingThumbs.delete(thumbPath);
    });
    pendingThumbs.set(thumbPath, job);
  }

  return job;
}

module.exports = {
  THUMB_DIR,
  IMAGE_EXTS,
  VIDEO_EXTS,
  getThumbType,
  isThumbable,
  getOrGenerateThumb,
  cleanupThumbsForKey,
};
