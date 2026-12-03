'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const {
  pickAudioArgs,
  buildFfmpegArgs,
  buildUniqueOutputPath,
} = require('../lib/transcode');

test('pickAudioArgs copies AAC, transcodes other codecs, and skips missing audio', () => {
  assert.deepStrictEqual(pickAudioArgs(null), []);
  assert.deepStrictEqual(pickAudioArgs({ codec_name: 'aac' }), ['-map', '0:a:0?', '-c:a', 'copy']);
  assert.deepStrictEqual(pickAudioArgs({ codec_name: 'ac3' }), [
    '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
  ]);
});

test('buildFfmpegArgs adds HTTP reconnect flags only for HTTP URLs', () => {
  const localArgs = buildFfmpegArgs({
    inputSpec: '/data/movie.mp4',
    audioStream: { codec_name: 'aac' },
    tempOutputPath: '/data/movie [H264].mp4.transcoding.mp4',
  });
  assert.ok(!localArgs.includes('-reconnect'));
  assert.ok(localArgs.includes('libx264'));
  assert.ok(localArgs.includes('yuv420p'));
  assert.ok(localArgs.includes('+faststart'));

  const httpArgs = buildFfmpegArgs({
    inputSpec: 'http://127.0.0.1:5572/%5Bgdrive:%5D/a.mp4',
    audioStream: { codec_name: 'mp3' },
    tempOutputPath: '/data/a [H264].mp4.transcoding.mp4',
  });
  assert.ok(httpArgs.includes('-reconnect'));
  assert.ok(httpArgs.includes('aac'));
});

test('buildUniqueOutputPath appends [H264] and increments when target exists', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-tc-test-'));
  try {
    const p1 = await buildUniqueOutputPath(tmpDir, '姐妹.mp4');
    assert.strictEqual(p1, path.join(tmpDir, '姐妹 [H264].mp4'));

    await fs.writeFile(p1, '');
    const p2 = await buildUniqueOutputPath(tmpDir, '姐妹.mp4');
    assert.strictEqual(p2, path.join(tmpDir, '姐妹 [H264] (2).mp4'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
