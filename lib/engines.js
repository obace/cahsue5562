const fs = require('fs');
const path = require('path');
const { aria2, transmission, DOWNLOAD_DIR, MAX_LIST } = require('./config');

const TR_FIELDS = [
  'id', 'name', 'status', 'percentDone', 'sizeWhenDone', 'leftUntilDone',
  'rateDownload', 'rateUpload', 'peersConnected', 'peersSendingToUs',
  'error', 'errorString', 'downloadDir', 'metadataPercentComplete', 'eta',
];

// ── Transmission availability (cached health check) ─────────────────────────
let cachedActiveDownloadPaths = new Set();
let _tr = { at: 0, ok: false };
async function trAvailable() {
  if (Date.now() - _tr.at < 30000) return _tr.ok;
  let ok = false;
  try { await transmission.version(); ok = true; } catch { ok = false; }
  _tr = { at: Date.now(), ok };
  return ok;
}

/** Parse a namespaced task id, e.g. "tr:7" → {engine:'tr', id:'7'}. */
function parseId(gid) {
  const s = String(gid);
  const i = s.indexOf(':');
  if (i === -1) return { engine: 'aria2', id: s };
  return { engine: s.slice(0, i), id: s.slice(i + 1) };
}

function normAria2(d) {
  return Object.assign({}, d, { gid: 'aria2:' + d.gid, engine: 'aria2' });
}

function normTr(t) {
  const total = Number(t.sizeWhenDone || 0);
  const left = Number(t.leftUntilDone || 0);
  const completed = Math.max(0, total - left);
  const done = total > 0 && left === 0;
  let status;
  // Transmission error: 1=tracker warning, 2=tracker error, 3=local error.
  // Only a LOCAL error (3) is fatal; tracker warnings still download via DHT/PEX.
  if (t.error === 3) status = 'error';
  else if (done) status = 'complete';
  else if (t.status === 0) status = 'paused';
  else if (t.status === 4 || t.status === 2 || t.status === 6) status = 'active';
  else status = 'waiting';
  return {
    gid: 'tr:' + t.id,
    engine: 'tr',
    status,
    totalLength: String(total),
    completedLength: String(completed),
    downloadSpeed: String(Number(t.rateDownload || 0)),
    uploadSpeed: String(Number(t.rateUpload || 0)),
    connections: String(Number(t.peersConnected || 0)),
    numSeeders: String(Number(t.peersSendingToUs || 0)),
    dir: t.downloadDir,
    bittorrent: { info: { name: t.name } },
    errorMessage: t.errorString || '',
  };
}

/** Merge both engines' tasks into the aria2-style {active,waiting,stopped,stats}. */
async function collectDownloads() {
  const out = {
    active: [], waiting: [], stopped: [],
    stats: { downloadSpeed: 0, uploadSpeed: 0, numActive: 0, numWaiting: 0, numStopped: 0 },
  };

  try {
    const [a, w, s, st] = await Promise.all([
      aria2.tellActive(),
      aria2.tellWaiting(0, MAX_LIST),
      aria2.tellStopped(0, MAX_LIST),
      aria2.getGlobalStat(),
    ]);
    a.forEach((d) => out.active.push(normAria2(d)));
    w.forEach((d) => out.waiting.push(normAria2(d)));
    s.forEach((d) => {
      if (d.status === 'removed') {
        aria2.removeDownloadResult(d.gid).catch(() => {});
      } else {
        out.stopped.push(normAria2(d));
      }
    });
    out.stats.downloadSpeed += Number(st.downloadSpeed || 0);
    out.stats.uploadSpeed += Number(st.uploadSpeed || 0);
  } catch { /* aria2 down */ }

  if (await trAvailable()) {
    try {
      const torrents = await transmission.list(TR_FIELDS);
      torrents.forEach((t) => {
        const n = normTr(t);
        out.stats.downloadSpeed += Number(n.downloadSpeed);
        out.stats.uploadSpeed += Number(n.uploadSpeed);
        (n.status === 'active' ? out.active : n.status === 'waiting' ? out.waiting : out.stopped).push(n);
      });
    } catch { /* transmission hiccup */ }
  }

  out.stats.numActive = out.active.length;
  out.stats.numWaiting = out.waiting.length;
  out.stats.numStopped = out.stopped.length;

  // Update cached active download relative paths (under DOWNLOAD_DIR)
  const baseDir = path.resolve(DOWNLOAD_DIR);
  const newPaths = new Set();
  const addRel = (targetPath, taskDir) => {
    if (!targetPath) return;
    const abs = path.isAbsolute(targetPath)
      ? path.resolve(targetPath)
      : path.resolve(taskDir || baseDir, targetPath);
    const rel = path.relative(baseDir, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      newPaths.add(rel);
    }
  };

  const allTasks = [
    ...out.active,
    ...out.waiting,
    ...out.stopped.filter(t => t.status !== 'complete' && t.status !== 'removed')
  ];
  for (const t of allTasks) {
    const name = t.bittorrent?.info?.name || t.name;
    if (name) addRel(name, t.dir);

    if (t.files) {
      for (const f of t.files) {
        if (f.path) addRel(f.path, t.dir);
      }
    }
  }
  cachedActiveDownloadPaths = newPaths;

  return out;
}

async function engineList() {
  const list = ['aria2'];
  if (await trAvailable()) list.push('transmission');
  return list;
}

// ── Operations (dispatch by engine) ─────────────────────────────────────────
async function addUrl(url, engine) {
  if (engine === 'transmission' || engine === 'tr') return 'tr:' + (await transmission.addMagnet(url, DOWNLOAD_DIR));
  return 'aria2:' + (await aria2.addUri([url], { dir: DOWNLOAD_DIR }));
}
async function addTorrentFile(base64, engine) {
  if (engine === 'transmission' || engine === 'tr') return 'tr:' + (await transmission.addTorrent(base64, DOWNLOAD_DIR));
  return 'aria2:' + (await aria2.addTorrent(base64, { dir: DOWNLOAD_DIR }));
}
async function pause(gid) {
  const { engine, id } = parseId(gid);
  return engine === 'tr' ? transmission.stop([Number(id)]) : aria2.pause(id);
}
async function resume(gid) {
  const { engine, id } = parseId(gid);
  return engine === 'tr' ? transmission.start([Number(id)]) : aria2.unpause(id);
}
function cleanupDownloadFiles(files, downloadDir) {
  if (!files || !files.length) return;
  const parentDirs = new Set();
  const topLevelEntries = new Set();

  for (const f of files) {
    if (!f.path) continue;

    let absPath = f.path;
    if (!path.isAbsolute(absPath)) {
      absPath = path.resolve(downloadDir, absPath);
    }

    let relPath = f.path;
    if (path.isAbsolute(relPath)) {
      relPath = path.relative(downloadDir, relPath);
    }
    const firstSegment = relPath.split(path.sep)[0];
    if (firstSegment) {
      topLevelEntries.add(firstSegment);
    }

    // Delete the file itself
    try {
      if (fs.existsSync(absPath)) {
        fs.rmSync(absPath, { force: true });
      }
    } catch (e) {
      console.error(`[MagnetFlow] Failed to delete file ${absPath}:`, e.message);
    }

    // Delete Aria2 control file (.aria2)
    const aria2ControlFile = absPath + '.aria2';
    try {
      if (fs.existsSync(aria2ControlFile)) {
        fs.rmSync(aria2ControlFile, { force: true });
      }
    } catch (e) {
      console.error(`[MagnetFlow] Failed to delete control file ${aria2ControlFile}:`, e.message);
    }

    // Track parent directories
    const dir = path.dirname(absPath);
    if (dir.startsWith(downloadDir) && dir !== downloadDir) {
      parentDirs.add(dir);
    }
  }

  // Delete top-level control files (.aria2) for torrents or files
  for (const entry of topLevelEntries) {
    const topAria2File = path.resolve(downloadDir, entry + '.aria2');
    try {
      if (fs.existsSync(topAria2File)) {
        fs.rmSync(topAria2File, { force: true });
      }
    } catch (e) {
      console.error(`[MagnetFlow] Failed to delete top-level control file ${topAria2File}:`, e.message);
    }
  }

  // Delete parent directories if they are empty
  const sortedDirs = Array.from(parentDirs).sort((a, b) => b.length - a.length);
  for (const dir of sortedDirs) {
    try {
      if (fs.existsSync(dir)) {
        const contents = fs.readdirSync(dir);
        if (contents.length === 0) {
          fs.rmdirSync(dir);
        }
      }
    } catch (e) {
      console.error(`[MagnetFlow] Failed to delete empty directory ${dir}:`, e.message);
    }
  }
}

async function remove(gid) {
  const { engine, id } = parseId(gid);
  if (engine === 'tr') {
    let isComplete = false;
    try {
      const [t] = await transmission.list(['id', 'percentDone'], [Number(id)]);
      if (t && t.percentDone >= 1) {
        isComplete = true;
      }
    } catch (e) {
      console.error('[MagnetFlow] Failed to check Transmission status:', e.message);
    }
    // Delete local files if not complete
    return transmission.remove([Number(id)], !isComplete);
  }

  // Fetch status of the download before removal to get files and download dir info
  let statusInfo = null;
  try {
    statusInfo = await aria2.tellStatus(id, ['status', 'files', 'dir']);
  } catch (e) {
    console.error('[MagnetFlow] Failed to fetch aria2 task status before removal:', e.message);
  }

  let removeResult;
  try {
    removeResult = await aria2.remove(id);
    // Purge the stopped record from aria2 so it disappears immediately
    try {
      await aria2.removeDownloadResult(id);
    } catch (e) {
      // Ignore if not yet in stopped list
    }
  } catch (err) {
    // If already stopped (e.g. error/complete), remove it directly
    try {
      removeResult = await aria2.removeDownloadResult(id);
    } catch (e) {
      throw err; // throw original error if both fail
    }
  }

  // If download was not complete, clean up the files and directories from disk
  if (statusInfo && statusInfo.status !== 'complete' && statusInfo.files) {
    const downloadDir = statusInfo.dir || DOWNLOAD_DIR;
    cleanupDownloadFiles(statusInfo.files, downloadDir);
  }

  return removeResult;
}
async function getFiles(gid) {
  const { engine, id } = parseId(gid);
  if (engine === 'tr') {
    const [t] = await transmission.list(['id', 'files', 'fileStats', 'name'], [Number(id)]);
    const files = ((t && t.files) || []).map((f, i) => ({
      index: i,
      path: f.name,
      length: String(f.length),
      completedLength: String(f.bytesCompleted),
      selected: (t.fileStats && t.fileStats[i] && t.fileStats[i].wanted) ? 'true' : 'false',
    }));
    return { gid, files };
  }
  return aria2.tellStatus(id, ['gid', 'files', 'bittorrent', 'totalLength', 'status']);
}
async function selectFiles(gid, indexes) {
  const { engine, id } = parseId(gid);
  const nums = (Array.isArray(indexes) ? indexes : [])
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isInteger(n));

  if (engine === 'tr') {
    const [t] = await transmission.list(['id', 'files'], [Number(id)]);
    const total = ((t && t.files) || []).length;
    const wanted = nums.filter((n) => n >= 0 && n < total);
    if (!wanted.length) throw new Error('请选择至少一个有效文件');
    const wset = new Set(wanted);
    const unwanted = [];
    for (let i = 0; i < total; i++) if (!wset.has(i)) unwanted.push(i);
    return transmission.setWanted(Number(id), wanted, unwanted);
  }
  const validAria = nums.filter((n) => n > 0);
  if (!validAria.length) throw new Error('请选择至少一个有效文件');
  return aria2.changeOption(id, { 'select-file': validAria.join(',') });
}

/** Clear a completed task's record (keep files on disk). */
async function removeCompletedRecord(gid) {
  const { engine, id } = parseId(gid);
  if (engine === 'tr') return transmission.remove([Number(id)], false);
  return aria2.removeDownloadResult(id);
}

/** Purge all completed/error/removed task records across both engines (keep files). */
async function purgeCompletedRecords() {
  try {
    await aria2.purgeDownloadResult();
  } catch { /* aria2 may be down */ }

  if (await trAvailable()) {
    try {
      const torrents = await transmission.list(TR_FIELDS);
      const doneIds = torrents
        .filter((t) => {
          const st = normTr(t).status;
          return st === 'complete' || st === 'error';
        })
        .map((t) => t.id);
      if (doneIds.length) {
        await transmission.remove(doneIds, false);
      }
    } catch { /* transmission hiccup */ }
  }
}

function isRelativePathDownloading(relPath) {
  if (!relPath) return false;
  const target = path.normalize(String(relPath)).replace(/^[/\\]+|[/\\]+$/g, '');
  if (!target || target === '.') return false;
  for (const p of cachedActiveDownloadPaths) {
    if (p === target || p.startsWith(target + path.sep) || target.startsWith(p + path.sep)) {
      return true;
    }
  }
  return false;
}

function isPathDownloading(absPath) {
  const rel = path.relative(path.resolve(DOWNLOAD_DIR), path.resolve(absPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return isRelativePathDownloading(rel);
}

module.exports = {
  parseId, collectDownloads, engineList, trAvailable,
  addUrl, addTorrentFile, pause, resume, remove, getFiles, selectFiles,
  removeCompletedRecord, purgeCompletedRecords,
  isRelativePathDownloading, isPathDownloading,
};
