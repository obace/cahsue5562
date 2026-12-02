'use strict';

const express = require('express');
const crypto = require('crypto');
const { authMiddleware } = require('../lib/auth');
const { validateDownloadUrl } = require('../lib/ssrf-guard');
const rss = require('../lib/rss');

const router = express.Router();
router.use(authMiddleware);

// Return subscriptions without the bulky `seen` arrays.
function publicSubs(subs) {
  return (subs || []).map((s) => ({
    id: s.id, name: s.name, url: s.url, filter: s.filter || '',
    enabled: s.enabled !== false, lastCheck: s.lastCheck || null,
    lastError: s.lastError || '', itemCount: s.itemCount || 0,
    seenCount: (s.seen || []).length,
  }));
}

router.get('/list', async (req, res) => {
  const data = await rss.read();
  res.json({ subs: publicSubs(data.subs) });
});

router.post('/add', async (req, res) => {
  try {
    const { name, url, filter } = req.body;
    if (!url || !/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: '请填写有效的 RSS 链接 (http/https)' });
    }
    const trimmedUrl = url.trim();
    const safety = await validateDownloadUrl(trimmedUrl);
    if (!safety.ok) {
      return res.status(400).json({ error: safety.error || '不允许访问该 RSS 地址' });
    }

    const sub = {
      id: crypto.randomBytes(6).toString('hex'),
      name: (name && name.trim()) || trimmedUrl,
      url: trimmedUrl,
      filter: (filter || '').trim(),
      enabled: true,
      seen: [],
    };
    // Baseline: record current items as seen so only NEW items trigger.
    try { await rss.checkSub(sub, true); } catch (e) { sub.lastError = e.message; }
    await rss.update((data) => {
      data.subs = data.subs || [];
      data.subs.push(sub);
    });
    res.json({ id: sub.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  await rss.update((data) => {
    data.subs = (data.subs || []).filter((s) => s.id !== req.params.id);
  });
  res.json({ ok: true });
});

router.post('/toggle/:id', async (req, res) => {
  const result = await rss.update((data) => {
    const sub = (data.subs || []).find((s) => s.id === req.params.id);
    if (!sub) return null;
    sub.enabled = sub.enabled === false;
    return { id: sub.id, enabled: sub.enabled };
  });
  if (!result) return res.status(404).json({ error: 'Not found' });
  res.json(result);
});

router.post('/check/:id', async (req, res) => {
  const data = await rss.read();
  const found = (data.subs || []).find((s) => s.id === req.params.id);
  if (!found) return res.status(404).json({ error: 'Not found' });
  const copy = { ...found, seen: [...(found.seen || [])] };
  try {
    const added = await rss.checkSub(copy);
    await rss.update((latest) => {
      const target = (latest.subs || []).find((s) => s.id === req.params.id);
      if (!target) return;
      const merged = new Set([...(target.seen || []), ...(copy.seen || [])]);
      target.seen = [...merged].slice(-800);
      target.lastCheck = copy.lastCheck;
      target.lastError = '';
      target.itemCount = copy.itemCount;
    });
    res.json({ added });
  } catch (err) {
    await rss.update((latest) => {
      const target = (latest.subs || []).find((s) => s.id === req.params.id);
      if (target) target.lastError = err.message;
    });
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
