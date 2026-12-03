'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const MAX_JOB_HISTORY = 50;
const jobs = new Map();       // id -> job state
const queue = [];             // queued job ids (FIFO)
let activeJobId = null;
let activeChild = null;
let activeTempFile = null;

/**
 * Pick audio encoding args: passthrough AAC directly, transcode non-AAC audio
 * to stereo AAC for browser MP4 compatibility, or omit when there is no audio.
 * @param {{ codec_name?: string } | undefined | null} audioStream
 * @returns {string[]}
 */
function pickAudioArgs(audioStream) {
  if (!audioStream) return [];
  const codec = String(audioStream.codec_name || '').toLowerCase();
  if (codec === 'aac') {
    return ['-map', '0:a:0?', '-c:a', 'copy'];
  }
  return ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k', '-ac', '2'];
}

/**
 * Build ffmpeg arguments to produce a universally browser-compatible
 * H.264 (8-bit yuv420p, High@L4.1) + AAC MP4 with faststart metadata.
 * @param {{ inputSpec: string, audioStream?: { codec_name?: string } | null, tempOutputPath: string }} opts
 * @returns {string[]}
 */
function buildFfmpegArgs({ inputSpec, audioStream, tempOutputPath }) {
  const isHttp = /^https?:\/\//i.test(inputSpec);
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (isHttp) {
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
  }
  args.push(
    '-i', inputSpec,
    '-map', '0:v:0',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-level', '4.1',
    '-threads', '2',
    ...pickAudioArgs(audioStream),
    '-movflags', '+faststart',
    '-max_muxing_queue_size', '1024',
    '-progress', 'pipe:1',
    '-nostats',
    '-f', 'mp4',
    '-y',
    tempOutputPath
  );
  return args;
}

/**
 * Compute a non-colliding output path `<stem> [H264].mp4` in `destDir`,
 * checking both disk and pending/running transcode jobs.
 * @param {string} destDir
 * @param {string} originalName
 * @returns {Promise<string>}
 */
async function buildUniqueOutputPath(destDir, originalName) {
  const parsed = path.parse(String(originalName || 'video.mp4'));
  const stem = parsed.name || 'video';
  const reserved = new Set(
    [...jobs.values()]
      .filter((j) => !j.finished && j.outputPath)
      .map((j) => j.outputPath)
  );

  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? ' [H264].mp4' : ` [H264] (${n}).mp4`;
    const candidate = path.join(destDir, `${stem}${suffix}`);
    if (reserved.has(candidate)) continue;
    try {
      await fsp.access(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(destDir, `${stem} [H264] (${Date.now()}).mp4`);
}

/**
 * Inspect input media duration and primary video/audio streams.
 * @param {string} inputSpec
 */
async function probeMedia(inputSpec) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration:stream=index,codec_type,codec_name,pix_fmt,width,height', '-of', 'json', inputSpec],
    { timeout: 30000, maxBuffer: 1024 * 1024 }
  );
  const data = JSON.parse(stdout || '{}');
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video') || null;
  const audioStream = streams.find((s) => s.codec_type === 'audio') || null;
  const durationSec = Number(data.format?.duration) || 0;
  return { durationSec, videoStream, audioStream };
}

function pruneOldJobs() {
  if (jobs.size <= MAX_JOB_HISTORY) return;
  for (const [id, j] of jobs) {
    if (j.finished) {
      jobs.delete(id);
      if (jobs.size <= MAX_JOB_HISTORY) break;
    }
  }
}

async function runNext() {
  if (activeJobId || queue.length === 0) return;
  const nextId = queue.shift();
  const job = jobs.get(nextId);
  if (!job || job.finished) {
    return runNext();
  }

  activeJobId = nextId;
  job.status = 'running';
  const tempOutputPath = `${job.outputPath}.transcoding.mp4`;
  activeTempFile = tempOutputPath;

  try {
    const info = await probeMedia(job.inputSpec);
    if (job.cancelled) {
      finishCancelled(job, tempOutputPath);
      return;
    }
    if (!info.videoStream) {
      throw new Error('文件中未检测到视频画面轨道');
    }

    job.durationSec = info.durationSec;
    const args = buildFfmpegArgs({
      inputSpec: job.inputSpec,
      audioStream: info.audioStream,
      tempOutputPath,
    });

    await new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      activeChild = child;

      let outBuf = '';
      const errLines = [];

      child.stdout.on('data', (chunk) => {
        outBuf += chunk.toString('utf8');
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() || '';
        for (const line of lines) {
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const k = line.slice(0, eq).trim();
          const v = line.slice(eq + 1).trim();
          if (k === 'out_time_us' || k === 'out_time_ms') {
            const us = Number(v);
            if (Number.isFinite(us) && us >= 0 && job.durationSec > 0) {
              const sec = us / 1e6;
              job.percentage = Math.min(99, Math.max(0, Math.round((sec / job.durationSec) * 100)));
            }
          } else if (k === 'speed' && v && v !== 'N/A') {
            job.speed = v;
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8').trim();
        if (text) {
          errLines.push(...text.split(/\r?\n/).slice(-8));
          if (errLines.length > 20) errLines.splice(0, errLines.length - 20);
        }
      });

      child.on('error', (err) => reject(err));
      child.on('close', (code, signal) => {
        if (job.cancelled) return reject(new Error('用户已取消转码'));
        if (code === 0) return resolve();
        const detail = errLines.slice(-3).join(' | ') || `ffmpeg exited with code ${code ?? signal}`;
        reject(new Error(detail));
      });
    });

    await fsp.rename(tempOutputPath, job.outputPath);
    job.finished = true;
    job.success = true;
    job.status = 'completed';
    job.percentage = 100;
    console.log(`[MagnetFlow] Transcode complete: ${job.outputPath}`);
  } catch (err) {
    try { await fsp.unlink(tempOutputPath); } catch { /* ignore */ }
    if (!job.finished) {
      job.finished = true;
      job.success = false;
      job.status = job.cancelled ? 'cancelled' : 'failed';
      job.error = err.message || '转码失败';
      console.error(`[MagnetFlow] Transcode failed (${job.name}): ${job.error}`);
    }
  } finally {
    activeChild = null;
    activeTempFile = null;
    activeJobId = null;
    pruneOldJobs();
    setImmediate(runNext);
  }
}

function finishCancelled(job, tempPath) {
  try { if (tempPath) fs.unlinkSync(tempPath); } catch { /* ignore */ }
  job.finished = true;
  job.success = false;
  job.status = 'cancelled';
  job.error = '用户已取消转码';
  activeChild = null;
  activeTempFile = null;
  activeJobId = null;
  setImmediate(runNext);
}

/**
 * Enqueue a transcode job (or return an already active/queued job for the same source).
 * @param {{ sourceKey: string, inputSpec: string, name: string, destDir: string, downloadDir: string, sourceLabel: string }} opts
 */
async function enqueueTranscode({ sourceKey, inputSpec, name, destDir, downloadDir, sourceLabel }) {
  for (const job of jobs.values()) {
    if (!job.finished && job.sourceKey === sourceKey) {
      return serializeJob(job);
    }
  }

  await fsp.mkdir(destDir, { recursive: true });
  const outputPath = await buildUniqueOutputPath(destDir, name);
  const outputName = path.basename(outputPath);
  const outputRelPath = path.relative(path.resolve(downloadDir), path.resolve(outputPath));
  const id = 'tc_' + crypto.randomBytes(6).toString('hex');

  const job = {
    id,
    sourceKey,
    inputSpec,
    name,
    sourceLabel,
    outputPath,
    outputName,
    outputRelPath,
    status: 'queued',
    finished: false,
    success: false,
    cancelled: false,
    percentage: 0,
    speed: '',
    durationSec: 0,
    error: '',
    createdAt: Date.now(),
  };

  jobs.set(id, job);
  queue.push(id);
  setImmediate(runNext);
  return serializeJob(job);
}

function serializeJob(job) {
  if (!job) return null;
  return {
    jobid: job.id,
    name: job.name,
    sourceLabel: job.sourceLabel,
    outputName: job.outputName,
    outputRelPath: job.outputRelPath,
    status: job.status,
    finished: job.finished,
    success: job.success,
    percentage: job.percentage,
    speed: job.speed,
    error: job.error,
  };
}

function getTranscodeJob(id) {
  return serializeJob(jobs.get(id));
}

async function stopTranscodeJob(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (job.finished) return serializeJob(job);

  job.cancelled = true;
  if (activeJobId === id && activeChild) {
    try { activeChild.kill('SIGTERM'); } catch { /* ignore */ }
  } else {
    const idx = queue.indexOf(id);
    if (idx !== -1) queue.splice(idx, 1);
    job.finished = true;
    job.success = false;
    job.status = 'cancelled';
    job.error = '用户已取消转码';
  }
  return serializeJob(job);
}

function shutdownTranscodes() {
  queue.length = 0;
  if (activeChild) {
    try { activeChild.kill('SIGTERM'); } catch { /* ignore */ }
  }
  if (activeTempFile) {
    try { fs.unlinkSync(activeTempFile); } catch { /* ignore */ }
  }
}

module.exports = {
  pickAudioArgs,
  buildFfmpegArgs,
  buildUniqueOutputPath,
  enqueueTranscode,
  getTranscodeJob,
  stopTranscodeJob,
  shutdownTranscodes,
};
