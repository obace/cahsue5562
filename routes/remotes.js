'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const {
  authMiddleware,
  makeStreamAuth,
  generateRemoteStreamToken,
  generateRemoteThumbToken,
} = require('../lib/auth');
const { resolveSafePath, isAccessDenied } = require('../lib/paths');
const { rclone, DOWNLOAD_DIR, RCLONE_RC_URL } = require('../lib/config');
const { getThumbType, isThumbable, getOrGenerateThumb, cleanupThumbsForKey } = require('../lib/thumbs');
const { enqueueTranscode } = require('../lib/transcode');
const engines = require('../lib/engines');

const router = express.Router();

/**
 * Check whether the given absolute path belongs to any active/waiting download
 * across aria2 and Transmission.
 */
async function isPathDownloading(absPath) {
  try {
    await engines.collectDownloads();
  } catch { /* fall back to cached state */ }
  return engines.isPathDownloading(absPath);
}

// All remote routes require authentication (the streaming proxy uses a
// query-token instead and is registered before this middleware).
const STREAM_BASE = RCLONE_RC_URL.replace(/\/$/, '');

/** Build the rclone --rc-serve object URL for remote:path. */
function objectUrl(remote, relPath) {
  const encPath = String(relPath || '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  return `${STREAM_BASE}/%5B${encodeURIComponent(remote)}:%5D/${encPath}`;
}

const remoteStreamAuth = makeStreamAuth(
  'rstream',
  (claims, req) => claims.r === req.query.remote && claims.p === (req.query.path || '')
);

/**
 * GET /stream?remote=&path=&token=
 * Proxy a cloud object through rclone's object server, preserving Range.
 * Auth via a scoped query token (so <video>/<audio> can stream it) or a
 * normal Authorization header. Registered BEFORE authMiddleware.
 */
router.get('/stream', remoteStreamAuth, async (req, res) => {
  const remote = req.query.remote;
  const relPath = req.query.path || '';
  if (!remote) return res.status(400).json({ error: 'remote is required' });

  const controller = new AbortController();
  let upstreamStream = null;
  req.on('close', () => {
    controller.abort();
    if (upstreamStream && !upstreamStream.destroyed) upstreamStream.destroy();
  });

  try {
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(objectUrl(remote, relPath), { headers, signal: controller.signal });

    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (req.query.download === '1' || req.query.download === 'true') {
      const fileName = path.posix.basename(relPath) || 'download';
      const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
      );
    }
    if (!upstream.body) return res.end();
    upstreamStream = Readable.fromWeb(upstream.body);
    upstreamStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    upstreamStream.pipe(res);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    console.error('[MagnetFlow] Remote stream error:', err.message);
    if (!res.headersSent) res.status(502).json({ error: 'Stream failed: ' + err.message });
  }
});

const remoteThumbAuth = makeStreamAuth(
  'rthumb',
  (claims, req) => claims.r === req.query.remote && claims.p === (req.query.path || '')
);

/**
 * GET /thumbnail?remote=&path=&v=&token=
 * Generate & cache a JPEG cover thumbnail for a remote image/video using
 * rclone's local HTTP Range server (--rc-serve) + ffmpeg.
 */
router.get('/thumbnail', remoteThumbAuth, async (req, res) => {
  const remote = req.query.remote;
  const relPath = String(req.query.path || '');
  const version = String(req.query.v || '0');
  if (!remote || !relPath) return res.status(400).json({ error: 'remote and path are required' });

  const kind = getThumbType(relPath);
  if (!kind) return res.status(400).json({ error: 'Unsupported file type' });

  try {
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    const ext = path.posix.extname(relPath).toLowerCase().slice(1);
    if (ext === 'svg' || ext === 'ico') {
      const upstream = await fetch(objectUrl(remote, relPath));
      if (!upstream.ok) return res.status(upstream.status).end();
      const ct = upstream.headers.get('content-type');
      if (ct) res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      if (!upstream.body) return res.end();
      return Readable.fromWeb(upstream.body).pipe(res);
    }

    const thumbPath = await getOrGenerateThumb({
      key: `remote:${remote}:${relPath}`,
      version,
      inputTarget: objectUrl(remote, relPath),
      isImage: kind === 'image',
      timeoutMs: 25000,
    });
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.sendFile(thumbPath);
  } catch (err) {
    console.error('[MagnetFlow] Remote thumbnail error:', err.message);
    if (!res.headersSent) res.status(502).json({ error: 'Thumbnail failed: ' + err.message });
  }
});

// Everything below requires a normal session token.
router.use(authMiddleware);

/** Strip the trailing ':' from rclone remote names. */
function remoteNames(list) {
  return (list || []).map((r) => r.replace(/:$/, ''));
}

/**
 * GET /list
 * List configured rclone remotes (cloud drives).
 */
router.get('/list', async (req, res) => {
  try {
    const data = await rclone.listRemotes();
    res.json({ remotes: remoteNames(data.remotes) });
  } catch (err) {
    console.error('[MagnetFlow] List remotes error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /upload
 * Copy a local file/folder (inside DOWNLOAD_DIR) to a cloud remote.
 * Body: { path, remote, dest? }  — local files are kept after upload.
 * Returns: { jobid, name }
 */
router.post('/upload', async (req, res) => {
  try {
    const { path: localPath, remote, dest } = req.body;
    if (!localPath || !remote) {
      return res.status(400).json({ error: 'path and remote are required' });
    }

    // Whitelist the remote against the actually-configured ones (prevents
    // pointing the destination at an arbitrary filesystem/target).
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    const absPath = resolveSafePath(localPath, DOWNLOAD_DIR);
    let stat;
    try {
      stat = await fs.stat(absPath);
    } catch {
      return res.status(404).json({ error: 'File not found' });
    }

    const name = path.basename(absPath);

    // Refuse anything aria2 is still downloading (handles single files AND
    // BitTorrent folders). Uploading a file that is still being written fails.
    if (await isPathDownloading(absPath)) {
      return res.status(409).json({ error: '该文件仍在下载中，请等下载完成后再上传' });
    }
    // Cheap fallback: a "<file>.aria2" control file next to a single file.
    if (!stat.isDirectory()) {
      try {
        await fs.access(absPath + '.aria2');
        return res.status(409).json({ error: '该文件仍在下载中，请等下载完成后再上传' });
      } catch { /* finished */ }
    }

    // Normalize the destination folder on the remote (no leading slash).
    const destDir = String(dest || '').replace(/^\/+/, '').replace(/\/+$/, '');

    let job;
    if (stat.isDirectory()) {
      // Copy the folder itself (dest/<name>/...) into the remote.
      const dstFs = `${remote}:${destDir ? destDir + '/' + name : name}`;
      job = await rclone.copyDirAsync(absPath, dstFs);
    } else {
      const dstFs = `${remote}:${destDir}`;
      job = await rclone.copyFileAsync(path.dirname(absPath), name, dstFs, name);
    }

    console.log(`[MagnetFlow] Upload started: ${absPath} → ${remote}:${destDir} (job ${job.jobid})`);
    res.json({ jobid: job.jobid, name, remote, isDirectory: stat.isDirectory() });
  } catch (err) {
    console.error('[MagnetFlow] Upload error:', err.message);
    if (isAccessDenied(err)) return res.status(403).json({ error: err.message });
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /download
 * Copy a file/folder from a cloud remote to local (DOWNLOAD_DIR).
 * Body: { remote, path, dest? } — dest is the relative destination folder inside DOWNLOAD_DIR.
 * Returns: { jobid, name, remote, isDirectory }
 */
router.post('/download', async (req, res) => {
  try {
    const { remote, path: remotePath, dest } = req.body;
    if (!remote || !remotePath) {
      return res.status(400).json({ error: 'remote and path are required' });
    }

    // Whitelist the remote
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    // Stat the remote object to get size, name, isDir
    let remoteInfo;
    try {
      remoteInfo = await rclone.call('operations/stat', { fs: remote + ':', remote: remotePath });
    } catch (e) {
      return res.status(502).json({ error: '无法读取网盘文件信息: ' + e.message });
    }

    if (!remoteInfo || !remoteInfo.item) {
      return res.status(404).json({ error: '网盘文件或文件夹不存在' });
    }

    const { item } = remoteInfo;
    const isDirectory = !!item.IsDir;
    const name = item.Name || path.posix.basename(remotePath);

    // Resolve and validate local destination path
    const localDestDir = dest ? resolveSafePath(dest, DOWNLOAD_DIR) : DOWNLOAD_DIR;
    const absPath = path.join(localDestDir, name);

    // Refuse download if already downloading/incomplete in aria2
    if (await isPathDownloading(absPath)) {
      return res.status(409).json({ error: '该文件已经在下载任务中，请勿重复下载' });
    }

    let job;
    if (isDirectory) {
      // For directories, sync/copy remotePath into localDestDir/name
      const srcFs = `${remote}:${remotePath}`;
      const dstFs = absPath;
      job = await rclone.copyDirAsync(srcFs, dstFs);
    } else {
      // For single files, copyfile from remote dir to localDestDir
      const remoteDir = path.posix.dirname(remotePath);
      const srcFs = `${remote}:${remoteDir === '.' ? '' : remoteDir}`;
      const srcRemote = name;
      const dstFs = localDestDir;
      const dstRemote = name;
      job = await rclone.copyFileAsync(srcFs, srcRemote, dstFs, dstRemote);
    }

    console.log(`[MagnetFlow] Download started: ${remote}:${remotePath} → ${absPath} (job ${job.jobid})`);
    res.json({ jobid: job.jobid, name, remote, isDirectory });
  } catch (err) {
    console.error('[MagnetFlow] Download from remote error:', err.message);
    if (isAccessDenied(err)) return res.status(403).json({ error: err.message });
    res.status(502).json({ error: err.message });
  }
});

/** Turn a verbose rclone error into a short, user-friendly message. */
function cleanUploadError(msg) {
  msg = String(msg || '');
  if (/source file is being updated|mod time changed/i.test(msg)) {
    return '源文件仍在变化（可能还在下载中），请等下载完成后再上传';
  }
  if (/itemNotFound|resource could not be found/i.test(msg)) {
    return '目标位置暂不可用，请稍后重试';
  }
  if (/quota|insufficient|storage/i.test(msg)) {
    return '网盘空间不足';
  }
  if (/unauthor|401|invalid_grant|token/i.test(msg)) {
    return '网盘授权已失效，请重新连接该网盘';
  }
  // Strip URLs/tokens and truncate anything else.
  const stripped = msg.replace(/https?:\/\/\S+/g, '[url]').slice(0, 160);
  return stripped || '上传失败';
}

/**
 * GET /job/:jobid
 * Progress + completion status of an upload job.
 */
router.get('/job/:jobid', async (req, res) => {
  const jobid = parseInt(req.params.jobid, 10);
  if (Number.isNaN(jobid)) return res.status(400).json({ error: 'Invalid jobid' });

  let status;
  try {
    status = await rclone.jobStatus(jobid);
  } catch (err) {
    // rclone returns an error from job/status when the job FAILED, or
    // "job not found" once the finished job has expired. Report it as a
    // finished state instead of a 5xx so the UI stops waiting.
    const msg = err.message || '';
    if (/job not found/i.test(msg)) {
      return res.json({ jobid, finished: true, gone: true, success: false, error: '', percentage: 0 });
    }
    return res.json({ jobid, finished: true, success: false, error: cleanUploadError(msg), percentage: 0 });
  }

  let stats = {};
  try {
    stats = await rclone.stats(`job/${jobid}`);
  } catch {
    // stats group may be gone once the job is finished — ignore
  }

  const totalBytes = Number(stats.totalBytes || 0);
  const bytes = Number(stats.bytes || 0);
  const percentage = totalBytes > 0 ? Math.min(100, Math.round((bytes / totalBytes) * 100)) : (status.finished && status.success ? 100 : 0);

  res.json({
    jobid,
    finished: !!status.finished,
    success: !!status.success,
    error: status.error ? cleanUploadError(status.error) : '',
    bytes,
    totalBytes,
    speed: Number(stats.speed || 0),
    eta: stats.eta,
    percentage,
  });
});

/**
 * GET /browse?remote=&path=
 * List the contents of a folder on a cloud remote.
 */
router.get('/browse', async (req, res) => {
  try {
    const remote = req.query.remote;
    const relPath = String(req.query.path || '').replace(/^\/+/, '');
    if (!remote) return res.status(400).json({ error: 'remote is required' });

    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    const data = await rclone.call('operations/list', { fs: `${remote}:`, remote: relPath });
    const items = (data.list || []).map((it) => {
      const itemPath = relPath ? `${relPath}/${it.Name}` : it.Name;
      const isDir = !!it.IsDir;
      const thumbToken = (!isDir && isThumbable(it.Name))
        ? generateRemoteThumbToken(remote, itemPath)
        : undefined;
      return {
        name: it.Name,
        path: itemPath,
        isDir,
        size: it.Size,
        mimeType: it.MimeType || '',
        modified: it.ModTime,
        ...(thumbToken ? { thumbToken } : {}),
      };
    });
    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    res.json({ remote, path: relPath, items });
  } catch (err) {
    console.error('[MagnetFlow] Browse remote error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * GET /stream-token?remote=&path=
 * Mint a short-lived token to stream one cloud object.
 */
router.get('/stream-token', async (req, res) => {
  try {
    const remote = req.query.remote;
    const relPath = String(req.query.path || '');
    if (!remote || !relPath) return res.status(400).json({ error: 'remote and path are required' });

    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }
    res.json({ token: generateRemoteStreamToken(remote, relPath) });
  } catch (err) {
    console.error('[MagnetFlow] Stream-token error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * GET /info
 * Remotes with their type and (cached) storage quota — for the picker UI.
 */
const _aboutCache = new Map(); // remote -> { at, data }
async function aboutCached(remote) {
  const c = _aboutCache.get(remote);
  if (c && Date.now() - c.at < 5 * 60 * 1000) return c.data;
  let data = null;
  try { data = await rclone.about(remote); } catch { data = null; }
  _aboutCache.set(remote, { at: Date.now(), data });
  return data;
}

router.get('/info', async (req, res) => {
  try {
    const names = remoteNames((await rclone.listRemotes()).remotes);
    let dump = {};
    try { dump = await rclone.configDump(); } catch { /* ignore */ }

    const out = await Promise.all(
      names.map(async (name) => {
        const type = (dump[name] && dump[name].type) || '';
        const about = await aboutCached(name);
        return {
          name,
          type,
          total: about && about.total != null ? Number(about.total) : null,
          used: about && about.used != null ? Number(about.used) : null,
          free: about && about.free != null ? Number(about.free) : null,
        };
      })
    );

    res.json({ remotes: out });
  } catch (err) {
    console.error('[MagnetFlow] Remotes info error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /mkdir  { remote, path }
 * Create a folder on a cloud remote.
 */
router.post('/mkdir', async (req, res) => {
  try {
    const { remote, path: dir } = req.body;
    if (!remote || !dir) return res.status(400).json({ error: 'remote and path are required' });
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) return res.status(400).json({ error: `Unknown remote: ${remote}` });
    await rclone.mkdir(remote, String(dir).replace(/^\/+/, ''));
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /rename  { remote, path, newName, isDir? }
 * Rename a file or folder on a cloud remote in-place (server-side via rclone).
 */
router.post('/rename', async (req, res) => {
  try {
    const { remote, path: targetPath, newName, isDir } = req.body;
    if (!remote || !targetPath || !newName) {
      return res.status(400).json({ error: 'remote, path and newName are required' });
    }

    const cleanName = String(newName).trim();
    if (!cleanName || cleanName === '.' || cleanName === '..' || /[\\/]/.test(cleanName)) {
      return res.status(400).json({ error: '文件名无效（不能为空或包含 / \\）' });
    }

    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    const oldPath = String(targetPath).replace(/^\/+|\/+$/g, '');
    if (!oldPath) {
      return res.status(400).json({ error: 'Invalid path' });
    }

    const parentDir = path.posix.dirname(oldPath);
    const newPath = parentDir === '.' ? cleanName : `${parentDir}/${cleanName}`;
    if (newPath === oldPath) {
      return res.status(400).json({ error: '名称未发生改变' });
    }

    const srcStat = await rclone.call('operations/stat', { fs: `${remote}:`, remote: oldPath });
    if (!srcStat || !srcStat.item) {
      return res.status(404).json({ error: '云端文件或文件夹不存在' });
    }
    const itemIsDir = typeof srcStat.item.IsDir === 'boolean' ? srcStat.item.IsDir : !!isDir;

    // Prevent overwriting an existing file/folder (allowing pure case-only rename on case-insensitive remotes like OneDrive).
    const dstStat = await rclone.call('operations/stat', { fs: `${remote}:`, remote: newPath });
    if (dstStat && dstStat.item) {
      const sameCaseInsensitive = oldPath.toLowerCase() === newPath.toLowerCase();
      if (!sameCaseInsensitive || dstStat.item.Name === cleanName) {
        return res.status(409).json({ error: `目标名称「${cleanName}」已存在` });
      }
    }

    if (itemIsDir) {
      await rclone.moveDir(`${remote}:${oldPath}`, `${remote}:${newPath}`);
    } else {
      await rclone.moveFile(`${remote}:`, oldPath, `${remote}:`, newPath);
    }

    cleanupThumbsForKey(`remote:${remote}:${oldPath}`);
    console.log(`[MagnetFlow] Cloud rename ${remote}:${oldPath} → ${newPath}`);
    res.json({ ok: true, path: newPath, name: cleanName });
  } catch (err) {
    console.error('[MagnetFlow] Cloud rename error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /delete  { remote, path, isDir }
 * Delete a file or folder on a cloud remote.
 */
router.post('/delete', async (req, res) => {
  try {
    const { remote, path: target, isDir } = req.body;
    if (!remote || !target) return res.status(400).json({ error: 'remote and path are required' });
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) return res.status(400).json({ error: `Unknown remote: ${remote}` });
    const p = String(target).replace(/^\/+/, '');
    if (isDir) await rclone.purge(remote, p);
    else {
      await rclone.deleteFile(remote, p);
      cleanupThumbsForKey(`remote:${remote}:${p}`);
    }
    console.log(`[MagnetFlow] Cloud delete ${remote}:${p} (dir=${!!isDir})`);
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

/**
 * POST /transcode  { remote, path }
 * Transcode a cloud remote video via rclone HTTP Range into a browser-compatible
 * H.264 + AAC MP4 saved under DOWNLOAD_DIR.
 */
router.post('/transcode', async (req, res) => {
  try {
    const { remote, path: targetPath } = req.body;
    if (!remote || !targetPath) {
      return res.status(400).json({ error: 'remote and path are required' });
    }
    const configured = remoteNames((await rclone.listRemotes()).remotes);
    if (!configured.includes(remote)) {
      return res.status(400).json({ error: `Unknown remote: ${remote}` });
    }

    const cleanPath = String(targetPath).replace(/^\/+|\/+$/g, '');
    if (!cleanPath) return res.status(400).json({ error: 'Invalid path' });

    const stat = await rclone.call('operations/stat', { fs: `${remote}:`, remote: cleanPath });
    if (!stat || !stat.item) {
      return res.status(404).json({ error: '云端文件不存在' });
    }
    if (stat.item.IsDir) {
      return res.status(400).json({ error: '不能对文件夹进行转码' });
    }

    const name = stat.item.Name || path.posix.basename(cleanPath);
    const job = await enqueueTranscode({
      sourceKey: `remote:${remote}:${cleanPath}`,
      inputSpec: objectUrl(remote, cleanPath),
      name,
      destDir: DOWNLOAD_DIR,
      downloadDir: DOWNLOAD_DIR,
      sourceLabel: `${remote} → H.264`,
    });
    res.json(job);
  } catch (err) {
    console.error('[MagnetFlow] Cloud transcode error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
