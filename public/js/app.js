/**
 * MagnetFlow — Main Application Logic
 * SPA with hash-based routing, WebSocket, download management,
 * file manager, video player, netdisk browser, and settings.
 */

(function () {
  'use strict';

  /* ══════════════════════════════════════════════════════
     Utility Functions
     ══════════════════════════════════════════════════════ */

  function formatBytes(bytes) {
    if (bytes == null || isNaN(bytes)) return '0 B';
    bytes = Number(bytes);
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return (bytes / Math.pow(k, i)).toFixed(i > 0 ? 2 : 0) + ' ' + sizes[i];
  }

  function formatSpeed(bps) {
    if (!bps || isNaN(bps)) return '0 B/s';
    bps = Number(bps);
    if (bps === 0) return '0 B/s';
    const k = 1024;
    const sizes = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
    const i = Math.floor(Math.log(bps) / Math.log(k));
    return (bps / Math.pow(k, i)).toFixed(i > 0 ? 2 : 0) + ' ' + sizes[i];
  }

  function formatEta(total, completed, speed) {
    if (!speed || speed <= 0 || !total || total <= completed) return '';
    const sec = Math.ceil((total - completed) / speed);
    if (!isFinite(sec) || sec <= 0) return '';
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m < 60) return `${m}m ${s}s`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ${m % 60}m`;
    const d = Math.floor(h / 24);
    return `${d}d ${h % 24}h`;
  }

  function formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '-';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getExtension(filename) {
    if (!filename) return '';
    const parts = filename.split('.');
    return parts.length > 1 ? parts.pop().toLowerCase() : '';
  }

  const VIDEO_EXTS = new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm3u8', 'ts', '3gp', 'm4v', 'rmvb', 'rm', 'asf', 'divx', 'mpg', 'mpeg', 'vob']);
  const AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'aac', 'ogg', 'wma', 'm4a']);
  const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico']);
  const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst']);
  const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'xlsx', 'pptx', 'csv']);

  function isVideoFile(name) { return VIDEO_EXTS.has(getExtension(name)); }
  function isArchiveFile(name) { return ARCHIVE_EXTS.has(getExtension(name)); }
  function isAudioFile(name) { return AUDIO_EXTS.has(getExtension(name)); }

  function extractFileName(dl) {
    if (dl.bittorrent && dl.bittorrent.info && dl.bittorrent.info.name) {
      return dl.bittorrent.info.name;
    }
    if (dl.files && dl.files.length > 0) {
      const p = dl.files[0].path || dl.files[0].uris?.[0]?.uri || '';
      const name = p.split('/').pop();
      if (name) return name;
    }
    if (dl.uris && dl.uris.length > 0) {
      try {
        const u = new URL(dl.uris[0].uri);
        const name = u.pathname.split('/').pop();
        if (name) return decodeURIComponent(name);
      } catch (e) { /* ignore */ }
    }
    return dl.gid || '未知文件';
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /* ══════════════════════════════════════════════════════
     SVG Icon System
     ══════════════════════════════════════════════════════ */

  const SVG = (paths) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  const ACTION_ICONS = {
    upload: SVG('<path d="M6.5 18.5A4.5 4.5 0 0 1 6 9.6a6 6 0 0 1 11.6-1.1A4 4 0 0 1 18 18.5"/><path d="M12 12.5V19"/><path d="m9 15 3-3 3 3"/>'),
    download: SVG('<path d="M12 3v12"/><path d="m7 11 5 4 5-4"/><path d="M5 20h14"/>'),
    extract: SVG('<path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M12 12v5"/><path d="M9.5 14.5 12 17l2.5-2.5"/>'),
    transcode: SVG('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16M17 4v16"/><path d="m10.5 9.5 4 2.5-4 2.5z"/>'),
    copy: SVG('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15h-.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>'),
    move: SVG('<path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    delete: SVG('<path d="M3 6h18"/><path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6"/><path d="M18.5 6 17.6 19a2 2 0 0 1-2 1.9H8.4a2 2 0 0 1-2-1.9L5.5 6"/><path d="M10 10.5v6M14 10.5v6"/>'),
    back: SVG('<path d="M15 18l-6-6 6-6"/>'),
    loop: SVG('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>'),
    loopSingle: SVG('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="m11 10 1-1v5"/>'),
    playModeSeq: SVG('<path d="M4 6h16M4 12h16M4 18h10M16 18l4-4-4-4"/>'),
    prev: SVG('<path d="M19 20L9 12l10-8v16zM5 19V5"/>'),
    next: SVG('<path d="M5 4l10 8-10 8V4zM19 5v14"/>'),
    refresh: SVG('<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>'),
    pause: SVG('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'),
    play: SVG('<path d="M7 4.5v15l12-7.5z"/>'),
    folder: SVG('<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h3.8a1.5 1.5 0 0 1 1.2.6L11 8.5h7.5A1.5 1.5 0 0 1 20 10v8a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3 18Z"/>'),
    folderPlus: SVG('<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h3.8a1.5 1.5 0 0 1 1.2.6L11 8.5h7.5A1.5 1.5 0 0 1 20 10v8a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3 18Z"/><path d="M11.5 12v4M9.5 14h4"/>'),
    clear: SVG('<path d="M3 6h12"/><path d="M3 12h9"/><path d="M3 18h7"/><path d="m15 15 6 6m0-6-6 6"/>'),
    file: SVG('<path d="M14 3v4.5a1 1 0 0 0 1 1H19"/><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/>'),
    add: SVG('<path d="M12 5v14M5 12h14"/>'),
    pip: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>'),
    link: SVG('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
    home: SVG('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>'),
    search: SVG('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
    sun: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),
    moon: SVG('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
    eye: SVG('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'),
    eyeOff: SVG('<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/>'),
    arrowDown: SVG('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>'),
    arrowUp: SVG('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>'),
    activity: SVG('<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>'),
    layers: SVG('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
    shield: SVG('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
    sliders: SVG('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>'),
    bell: SVG('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
    rss: SVG('<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>'),
    info: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
    cloud: SVG('<path d="M7 18.5A4.5 4.5 0 0 1 6.5 9.6a6 6 0 0 1 11.6-1.1A4 4 0 0 1 17.5 18.5Z"/>'),
    music: SVG('<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>'),
    box: SVG('<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>'),
    checkCircle: SVG('<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>'),
    xCircle: SVG('<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>'),
    alertTriangle: SVG('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  };

  /* ══════════════════════════════════════════════════════
     Theme Manager
     ══════════════════════════════════════════════════════ */

  function getTheme() {
    return localStorage.getItem('mf_theme') === 'light' ? 'light' : 'dark';
  }

  function syncThemeControls(theme) {
    const isLight = theme === 'light';
    const icon = isLight ? ACTION_ICONS.moon : ACTION_ICONS.sun;
    const tip = isLight ? '切换到深色模式' : '切换到浅色模式';

    const desktopBtn = document.getElementById('btn-theme');
    if (desktopBtn) { desktopBtn.innerHTML = icon; desktopBtn.title = tip; }

    const mobileBtn = document.getElementById('btn-theme-mobile');
    if (mobileBtn) { mobileBtn.innerHTML = icon; mobileBtn.title = tip; }

    const loginBtn = document.getElementById('btn-theme-login');
    if (loginBtn) {
      const iconSpan = loginBtn.querySelector('.theme-chip-icon');
      const labelSpan = loginBtn.querySelector('.theme-chip-label');
      if (iconSpan) iconSpan.innerHTML = icon;
      if (labelSpan) labelSpan.textContent = isLight ? '切换至深色模式' : '切换至浅色模式';
    }
  }

  function applyTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('mf_theme', t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f3f6fb' : '#090c14');
    syncThemeControls(t);
  }

  function toggleTheme() {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
  }

  /* ══════════════════════════════════════════════════════
     Toast System
     ══════════════════════════════════════════════════════ */

  const TOAST_ICONS = {
    success: ACTION_ICONS.checkCircle,
    error: ACTION_ICONS.xCircle,
    warning: ACTION_ICONS.alertTriangle,
    info: ACTION_ICONS.info,
  };

  let _hlsLoaded = false;
  let _lastNetdiskParam = null;
  let _lastNetdiskData = null;
  let _lastNetdiskRemotes = null;
  let _lastFileManagerPath = null;
  let _lastFileManagerItems = null;

  function loadHls() {
    if (_hlsLoaded || typeof Hls !== 'undefined') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/js/hls.min.js?v=1.5.17';
      s.onload = () => { _hlsLoaded = true; resolve(); };
      s.onerror = () => reject(new Error('Failed to load HLS.js'));
      document.head.appendChild(s);
    });
  }

  function showToast(message, type = 'info', duration = 3500) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
      <span class="toast-icon">${TOAST_ICONS[type] || TOAST_ICONS.info}</span>
      <span class="toast-message">${escapeHtml(message)}</span>
      <span class="toast-close" onclick="this.parentElement.remove()">✕</span>
    `;
    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('fade-out');
      setTimeout(() => toast.remove(), 400);
    }, duration);
  }

  /* ══════════════════════════════════════════════════════
     Modal System
     ══════════════════════════════════════════════════════ */

  let _modalKeyHandler = null;

  function showModal(title, bodyHtml, footerHtml) {
    const overlay = document.getElementById('modal-overlay');
    const header = document.getElementById('modal-header');
    const body = document.getElementById('modal-body');
    const footer = document.getElementById('modal-footer');

    header.innerHTML = `<h3>${escapeHtml(title)}</h3>`;
    body.innerHTML = bodyHtml;
    footer.innerHTML = footerHtml || '';
    overlay.classList.remove('hidden');

    overlay.onclick = (e) => {
      if (e.target === overlay) hideModal();
    };
    if (_modalKeyHandler) document.removeEventListener('keydown', _modalKeyHandler);
    _modalKeyHandler = (e) => { if (e.key === 'Escape') hideModal(); };
    document.addEventListener('keydown', _modalKeyHandler);
  }

  function hideModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
    if (_modalKeyHandler) {
      document.removeEventListener('keydown', _modalKeyHandler);
      _modalKeyHandler = null;
    }
  }

  /* ══════════════════════════════════════════════════════
     Specific Modals
     ══════════════════════════════════════════════════════ */

  function addDownloadModal() {
    const body = `
      <div class="form-group">
        <label class="form-label" for="download-url-input">磁力链接 / 下载链接</label>
        <input type="text" id="download-url-input" class="form-input"
               placeholder="magnet:? / http(s):// / 或 40位 BT Hash" autofocus>
        <p class="form-hint">支持磁力链接、HTTP/HTTPS 直链、纯 InfoHash 和种子链接</p>
      </div>
      <div class="form-group" id="engine-row" style="display:none">
        <label class="form-label" for="engine-select">下载引擎</label>
        <select id="engine-select" class="form-select">
          <option value="aria2">aria2（磁力 / 种子 / 直链）</option>
          <option value="transmission">Transmission（仅 BT）</option>
        </select>
        <p class="form-hint">磁力/种子可选引擎；HTTP/HTTPS 直链始终由 aria2 处理。</p>
      </div>
      <div class="form-group" style="margin-bottom:0">
        <label class="form-label">或 上传本地种子文件</label>
        <input type="file" id="torrent-file" accept=".torrent,application/x-bittorrent" style="display:none">
        <button type="button" class="btn-secondary" id="btn-pick-torrent" style="width:100%">${ACTION_ICONS.file} 选择 .torrent 文件</button>
        <p class="form-hint" id="torrent-hint">选择后将立即上传并开始下载</p>
      </div>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-primary" id="btn-confirm-download">开始下载</button>
    `;
    showModal('添加下载任务', body, footer);

    const currentEngine = () => {
      const el = document.getElementById('engine-select');
      return el ? el.value : 'aria2';
    };

    API.listEngines().then((r) => {
      if (r && r.engines && r.engines.includes('transmission')) {
        const row = document.getElementById('engine-row');
        if (row) row.style.display = '';
      }
    }).catch(() => {});

    const fileInput = document.getElementById('torrent-file');
    document.getElementById('btn-pick-torrent').onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const hint = document.getElementById('torrent-hint');
      hint.textContent = '正在上传 ' + file.name + ' …';
      try {
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1]);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        await API.addTorrent(b64, currentEngine());
        showToast('种子已添加', 'success');
        hideModal();
        if (currentPage === 'dashboard') refreshDownloads();
      } catch (err) {
        hint.textContent = '选择后将立即上传并开始下载';
        fileInput.value = '';
        showToast('种子添加失败: ' + err.message, 'error');
      }
    };

    document.getElementById('btn-confirm-download').onclick = async () => {
      const url = document.getElementById('download-url-input').value.trim();
      if (!url) { showToast('请输入下载链接', 'warning'); return; }
      try {
        await API.addDownload(url, currentEngine());
        showToast('下载任务已添加', 'success');
        hideModal();
        if (currentPage === 'dashboard') refreshDownloads();
      } catch (err) {
        showToast('添加失败: ' + err.message, 'error');
      }
    };

    document.getElementById('download-url-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('btn-confirm-download').click();
    });
  }

  function confirmDeleteModal(path, label, onDone) {
    const body = `
      <p style="color:var(--text-secondary);font-size:0.9rem;line-height:1.65">
        确定要删除 <strong style="color:var(--text-primary)">${escapeHtml(label)}</strong> 吗？<br>
        <span class="text-danger" style="font-size:0.82rem">此操作将从磁盘永久删除，不可撤销。</span>
      </p>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-danger" id="btn-confirm-delete">确认删除</button>
    `;
    showModal('确认删除', body, footer);

    document.getElementById('btn-confirm-delete').onclick = async () => {
      try {
        await API.deleteFile(path);
        showToast('已删除: ' + label, 'success');
        hideModal();
        if (onDone) onDone();
      } catch (err) {
        showToast('删除失败: ' + err.message, 'error');
      }
    };
  }

  function newFolderModal(currentPath) {
    const body = `
      <div class="form-group" style="margin-bottom:0">
        <label class="form-label" for="new-folder-input">文件夹名称</label>
        <input type="text" id="new-folder-input" class="form-input" placeholder="输入文件夹名称" autofocus>
      </div>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-primary" id="btn-confirm-mkdir">创建</button>
    `;
    showModal('新建文件夹', body, footer);

    document.getElementById('btn-confirm-mkdir').onclick = async () => {
      const name = document.getElementById('new-folder-input').value.trim();
      if (!name) { showToast('请输入文件夹名称', 'warning'); return; }
      const fullPath = currentPath ? currentPath + '/' + name : name;
      try {
        await API.createDir(fullPath);
        showToast('文件夹已创建', 'success');
        hideModal();
        renderFileManager(currentPath, true);
      } catch (err) {
        showToast('创建失败: ' + err.message, 'error');
      }
    };

    document.getElementById('new-folder-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('btn-confirm-mkdir').click();
    });
  }

  function copyFileModal(source, sourceName, onDone) {
    const body = `
      <div class="form-group" style="margin-bottom:0">
        <label class="form-label" for="copy-dest-input">目标路径</label>
        <input type="text" id="copy-dest-input" class="form-input" placeholder="输入目标路径" value="${escapeHtml(source)}" autofocus>
        <p class="form-hint">将 <strong>${escapeHtml(sourceName)}</strong> 复制到指定路径</p>
      </div>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-primary" id="btn-confirm-copy">复制</button>
    `;
    showModal('复制文件', body, footer);

    document.getElementById('btn-confirm-copy').onclick = async () => {
      const dest = document.getElementById('copy-dest-input').value.trim();
      if (!dest) { showToast('请输入目标路径', 'warning'); return; }
      try {
        await API.copyFile(source, dest);
        showToast('复制成功', 'success');
        hideModal();
        if (onDone) onDone();
      } catch (err) {
        showToast('复制失败: ' + err.message, 'error');
      }
    };
  }

  function focusRenameInput(input, isDir) {
    if (!input) return;
    input.focus();
    const val = input.value || '';
    const dot = !isDir ? val.lastIndexOf('.') : -1;
    if (dot > 0) input.setSelectionRange(0, dot);
    else input.select();
  }

  function moveFileModal(source, sourceName, onDone, isDir = false) {
    const parentDir = source.split('/').slice(0, -1).join('/');
    const body = `
      <div style="display:flex; flex-direction:column; gap:18px;">
        <div class="form-group" style="margin-bottom:0">
          <label class="form-label" for="rename-input">重命名</label>
          <div class="inline-input-row">
            <input type="text" id="rename-input" class="form-input" value="${escapeHtml(sourceName)}" autofocus>
            <button class="btn-primary" id="btn-confirm-rename">重命名</button>
          </div>
          <p class="form-hint">仅修改当前文件名，位置保持不变（按回车确认）</p>
        </div>

        <hr style="border:0; border-top:1px solid var(--border-subtle); margin:2px 0;">

        <div class="form-group" style="margin-bottom:0">
          <label class="form-label" for="move-dest-input">移动到新路径</label>
          <div class="inline-input-row">
            <input type="text" id="move-dest-input" class="form-input" placeholder="输入目标路径" value="${escapeHtml(source)}">
            <button class="btn-primary" id="btn-confirm-move">移动</button>
          </div>
          <p class="form-hint">将文件或文件夹移动到新的相对路径</p>
        </div>
      </div>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()" style="width:100%">关闭</button>
    `;
    showModal('重命名 / 移动', body, footer);

    const renameInput = document.getElementById('rename-input');
    const moveInput = document.getElementById('move-dest-input');
    focusRenameInput(renameInput, isDir);

    const submitRename = async () => {
      const newName = renameInput.value.trim();
      if (!newName) { showToast('请输入新名称', 'warning'); return; }
      if (newName === '.' || newName === '..' || /[\\/]/.test(newName)) {
        showToast('文件名不能包含 / 或 \\', 'warning');
        return;
      }
      if (newName === sourceName) { showToast('名称未发生改变', 'info'); return; }

      const dest = parentDir ? parentDir + '/' + newName : newName;
      try {
        await API.moveFile(source, dest);
        showToast('重命名成功', 'success');
        hideModal();
        if (onDone) onDone();
      } catch (err) {
        showToast('重命名失败: ' + err.message, 'error');
      }
    };

    const submitMove = async () => {
      const dest = moveInput.value.trim();
      if (!dest) { showToast('请输入目标路径', 'warning'); return; }
      if (dest === source) { showToast('目标路径未发生改变', 'info'); return; }
      try {
        await API.moveFile(source, dest);
        showToast('移动成功', 'success');
        hideModal();
        if (onDone) onDone();
      } catch (err) {
        showToast('移动失败: ' + err.message, 'error');
      }
    };

    document.getElementById('btn-confirm-rename').onclick = submitRename;
    document.getElementById('btn-confirm-move').onclick = submitMove;
    renameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitRename(); });
    moveInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitMove(); });
  }

  window._hideModal = hideModal;

  function triggerBrowserDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    if (filename) a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function fileActionsMenu(p, name, isArchive, isDir, run) {
    const items = [
      ...(!isDir ? [{ a: 'download', icon: ACTION_ICONS.download, t: '下载到设备' }] : []),
      { a: 'upload', icon: ACTION_ICONS.upload, t: '上传到网盘' },
      ...(isArchive ? [{ a: 'extract', icon: ACTION_ICONS.extract, t: '解压' }] : []),
      ...(!isDir && isVideoFile(name) ? [{ a: 'transcode', icon: ACTION_ICONS.transcode, t: '转码为 H.264 兼容版' }] : []),
      { a: 'copy', icon: ACTION_ICONS.copy, t: '复制' },
      { a: 'move', icon: ACTION_ICONS.move, t: '重命名 / 移动' },
      { a: 'delete', icon: ACTION_ICONS.delete, t: '删除', danger: true },
    ];
    const body = `<div class="action-menu">${items
      .map((i) => `<button class="action-menu-item${i.danger ? ' danger' : ''}" data-act="${i.a}">${i.icon}<span>${i.t}</span></button>`)
      .join('')}</div>`;
    showModal(name, body, '');
    document.querySelectorAll('.action-menu-item').forEach((b) => {
      b.onclick = () => { hideModal(); run(b.dataset.act, p, name, isDir); };
    });
  }

  /* ══════════════════════════════════════════════════════
     Cloud Upload (rclone)
     ══════════════════════════════════════════════════════ */

  async function uploadToRemoteModal(path, name) {
    let remotes = [];
    try {
      const r = await API.listRemotes();
      remotes = (r && r.remotes) || [];
    } catch (err) {
      showToast('获取网盘列表失败: ' + err.message, 'error');
      return;
    }

    if (!remotes.length) {
      showModal(
        '上传到网盘',
        `<p style="color:var(--text-secondary);font-size:0.9rem;line-height:1.7">
           尚未连接任何网盘。<br>请先在服务器上用 <strong>rclone</strong> 连接 OneDrive / Google Drive，
           连接后这里就会出现可选的网盘。
         </p>`,
        `<button class="btn-secondary" onclick="window._hideModal()">知道了</button>`
      );
      return;
    }

    let def = '';
    try { const c = await API.getSettings(); def = (c && c.defaultRemote) || ''; } catch (e) { /* ignore */ }
    const options = remotes.map((r) => `<option value="${escapeHtml(r)}"${r === def ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('');
    const body = `
      <div class="form-group">
        <label class="form-label" for="upload-remote">目标网盘</label>
        <select id="upload-remote" class="form-select">${options}</select>
      </div>
      <div class="form-group" style="margin-bottom:0">
        <label class="form-label" for="upload-dest">网盘内目标文件夹（留空＝根目录）</label>
        <input type="text" id="upload-dest" class="form-input" placeholder="例如 movies，或留空">
        <p class="form-hint">将 <strong>${escapeHtml(name)}</strong> 上传到所选网盘，本地文件会保留。</p>
      </div>
    `;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-primary" id="btn-confirm-upload">上传</button>
    `;
    showModal('上传到网盘', body, footer);

    document.getElementById('btn-confirm-upload').onclick = async () => {
      const remote = document.getElementById('upload-remote').value;
      const dest = document.getElementById('upload-dest').value.trim();
      try {
        const res = await API.uploadToRemote(path, remote, dest);
        hideModal();
        showToast(`已开始上传到 ${remote}`, 'success');
        trackUpload(res.jobid, name, remote);
      } catch (err) {
        showToast('上传失败: ' + err.message, 'error');
      }
    };
  }

  const _uploads = new Map();
  let _uploadTimer = null;

  function ensureUploadsPanel() {
    let panel = document.getElementById('uploads-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'uploads-panel';
      panel.className = 'uploads-panel';
      document.body.appendChild(panel);
    }
    return panel;
  }

  function trackUpload(jobid, name, remote, isDownload = false) {
    if (jobid == null) return;
    const panel = ensureUploadsPanel();
    const row = document.createElement('div');
    row.className = 'upload-item';
    const icon = isDownload ? ACTION_ICONS.download : ACTION_ICONS.upload;
    row.innerHTML = `
      <div class="upload-item-head">
        <span class="upload-item-name" title="${escapeHtml(name)}"><span class="ftype ftype-cloud">${icon}</span><span>${escapeHtml(name)}</span></span>
        <span class="upload-item-status">排队中…</span>
      </div>
      <div class="progress-bar"><div class="progress-fill" style="width:0%"></div></div>
      <div class="upload-item-meta"><span>${escapeHtml(remote)}</span><span class="upload-item-pct">0%</span></div>
    `;
    panel.appendChild(row);
    _uploads.set(jobid, { name, remote, el: row, isDownload });
    if (!_uploadTimer) _uploadTimer = setInterval(pollUploads, 1500);
  }

  async function pollUploads() {
    if (_uploads.size === 0) {
      clearInterval(_uploadTimer);
      _uploadTimer = null;
      return;
    }
    for (const [jobid, info] of [..._uploads]) {
      let st;
      try {
        st = await API.getUploadJob(jobid);
      } catch {
        continue;
      }
      if (!st) continue;

      const fill = info.el.querySelector('.progress-fill');
      const statusEl = info.el.querySelector('.upload-item-status');
      const pctEl = info.el.querySelector('.upload-item-pct');

      if (st.finished) {
        _uploads.delete(jobid);
        const el = info.el;
        if (st.gone) {
          statusEl.textContent = '已结束';
          statusEl.className = 'upload-item-status text-muted';
          setTimeout(() => el.remove(), 4000);
        } else if (st.success) {
          fill.style.width = '100%';
          fill.classList.remove('active');
          statusEl.textContent = '已完成';
          statusEl.className = 'upload-item-status text-success';
          pctEl.textContent = '100%';
          const actionText = info.isDownload ? '下载到本地' : '上传到网盘';
          showToast(`「${info.name}」已${actionText}`, 'success');
          if (info.isDownload) {
            _lastFileManagerItems = null;
            if (currentPage === 'files') renderFileManager(_lastFileManagerPath || '', true);
          }
          setTimeout(() => el.remove(), 6000);
        } else {
          fill.classList.remove('active');
          statusEl.textContent = '失败';
          statusEl.className = 'upload-item-status text-danger';
          const actionText = info.isDownload ? '下载' : '上传';
          showToast(`${actionText}失败「${info.name}」: ${st.error || '未知错误'}`, 'error', 6000);
          setTimeout(() => el.remove(), 10000);
        }
      } else {
        fill.classList.add('active');
        fill.style.width = st.percentage + '%';
        pctEl.textContent = st.percentage + '%';
        const defaultText = info.isDownload ? '下载中…' : '上传中…';
        statusEl.textContent = st.speed ? formatSpeed(st.speed) : defaultText;
      }
    }
  }

  const _transcodes = new Map();
  let _transcodeTimer = null;

  function trackTranscode(job) {
    if (!job || !job.jobid) return;
    if (_transcodes.has(job.jobid)) return;
    const panel = ensureUploadsPanel();
    const row = document.createElement('div');
    row.className = 'upload-item';
    row.innerHTML = `
      <div class="upload-item-head">
        <span class="upload-item-name" title="${escapeHtml(job.outputName || job.name)}"><span class="ftype ftype-video">${ACTION_ICONS.transcode}</span><span>${escapeHtml(job.outputName || job.name)}</span></span>
        <span class="upload-item-status">排队中…</span>
      </div>
      <div class="progress-bar"><div class="progress-fill" style="width:${job.percentage || 0}%"></div></div>
      <div class="upload-item-meta">
        <span class="upload-item-source">${escapeHtml(job.sourceLabel || 'H.264 转码')}</span>
        <span class="upload-item-actions">
          <span class="upload-item-pct">${job.percentage || 0}%</span>
          <button type="button" class="upload-item-link danger tc-cancel">取消</button>
        </span>
      </div>
    `;
    panel.appendChild(row);
    row.querySelector('.tc-cancel').onclick = async () => {
      try { await API.stopTranscodeJob(job.jobid); } catch {}
    };
    _transcodes.set(job.jobid, { name: job.name, outputName: job.outputName, el: row });
    if (!_transcodeTimer) _transcodeTimer = setInterval(pollTranscodes, 1500);
  }

  async function pollTranscodes() {
    if (_transcodes.size === 0) {
      clearInterval(_transcodeTimer);
      _transcodeTimer = null;
      return;
    }
    for (const [jobid, info] of [..._transcodes]) {
      let st;
      try { st = await API.getTranscodeJob(jobid); } catch { continue; }
      if (!st) continue;

      const fill = info.el.querySelector('.progress-fill');
      const statusEl = info.el.querySelector('.upload-item-status');
      const pctEl = info.el.querySelector('.upload-item-pct');
      const actionsEl = info.el.querySelector('.upload-item-actions');

      if (st.finished) {
        _transcodes.delete(jobid);
        fill.classList.remove('active');
        const el = info.el;
        if (st.gone) {
          statusEl.textContent = '已结束';
          statusEl.className = 'upload-item-status text-muted';
          setTimeout(() => el.remove(), 4000);
        } else if (st.success) {
          fill.style.width = '100%';
          statusEl.textContent = '已完成';
          statusEl.className = 'upload-item-status text-success';
          actionsEl.innerHTML = `<button type="button" class="upload-item-link tc-play">立即播放</button>`;
          actionsEl.querySelector('.tc-play').onclick = () => {
            el.remove();
            window.location.hash = '#player/' + encodeURIComponent(st.outputRelPath || st.outputName);
          };
          showToast(`「${st.outputName || info.name}」H.264 转码完成，可点击右下角「立即播放」`, 'success', 7000);
          _lastFileManagerItems = null;
          if (currentPage === 'files') renderFileManager(_lastFileManagerPath || '', true);
          setTimeout(() => { if (document.body.contains(el)) el.remove(); }, 20000);
        } else {
          statusEl.textContent = st.status === 'cancelled' ? '已取消' : '失败';
          statusEl.className = 'upload-item-status text-danger';
          actionsEl.innerHTML = `<span class="upload-item-pct">${st.percentage || 0}%</span>`;
          if (st.status !== 'cancelled') {
            showToast(`转码失败「${info.name}」: ${st.error || '未知错误'}`, 'error', 7000);
          }
          setTimeout(() => el.remove(), 8000);
        }
      } else if (st.status === 'running') {
        fill.classList.add('active');
        fill.style.width = st.percentage + '%';
        pctEl.textContent = st.percentage + '%';
        statusEl.textContent = st.speed ? `转码中 ${st.speed}` : '转码中…';
      } else {
        statusEl.textContent = '排队中…';
      }
    }
  }

  async function startVideoTranscode({ isRemote, remoteName = '', filePath, name }) {
    try {
      const job = isRemote
        ? await API.transcodeRemote(remoteName, filePath)
        : await API.transcodeLocal(filePath);
      showToast(`已加入 H.264 转码队列，生成「${job.outputName}」（存入本地 /data）`, 'info', 5000);
      trackTranscode(job);
      return job;
    } catch (err) {
      showToast('启动转码失败: ' + err.message, 'error');
      return null;
    }
  }

  /* ══════════════════════════════════════════════════════
     App State
     ══════════════════════════════════════════════════════ */

  let currentPage = 'dashboard';
  let downloads = [];
  let dlFilter = 'all';
  let wsConnection = null;
  let wsReconnectTimer = null;
  let wsReconnectDelay = 1000;
  let hlsInstance = null;
  let downloadRefreshTimer = null;
  let renderFrameId = null;

  let _currentPlayingPath = null;
  let _currentPlayingMeta = null; // { hash, name, isAudio }

  function isVideoInPip(videoEl) {
    if (!videoEl) return false;
    return document.pictureInPictureElement === videoEl ||
      videoEl.webkitPresentationMode === 'picture-in-picture';
  }

  function stopPlayerElement(el) {
    if (!el) return;
    if (el.tagName && el.tagName.toLowerCase() === 'video' && document.pictureInPictureElement === el) {
      document.exitPictureInPicture().catch(() => {});
    }
    try { el.pause(); } catch {}
    try { el.removeAttribute('src'); el.load(); } catch {}
    el.remove();
  }

  function stopOtherMedia(keepIsAudio) {
    const otherId = keepIsAudio ? 'persistent-video' : 'persistent-audio';
    const other = document.getElementById(otherId);
    if (other) stopPlayerElement(other);
    if (keepIsAudio && hlsInstance) {
      try { hlsInstance.destroy(); } catch {}
      hlsInstance = null;
    }
  }

  function destroyAllPlayers() {
    if (hlsInstance) {
      try { hlsInstance.destroy(); } catch {}
      hlsInstance = null;
    }
    ['persistent-video', 'persistent-audio', 'video-player', 'net-media'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) stopPlayerElement(el);
    });
    _currentPlayingPath = null;
    _currentPlayingMeta = null;
    updateMiniPlayer();
  }

  function getOrCreatePlayer(isAudio) {
    const globalContainer = document.getElementById('global-player-container');
    if (!globalContainer) return null;

    stopOtherMedia(isAudio);

    const id = isAudio ? 'persistent-audio' : 'persistent-video';
    let player = document.getElementById(id);
    if (!player) {
      if (isAudio) {
        player = document.createElement('audio');
        player.id = id;
        player.controls = true;
        player.autoplay = true;
        player.preload = 'auto';
        player.style.width = '100%';
      } else {
        player = document.createElement('video');
        player.id = id;
        player.controls = true;
        player.preload = 'auto';
        player.style.width = '100%';
        player.crossOrigin = 'anonymous';
        player.setAttribute('playsinline', '');
        player.setAttribute('webkit-playsinline', '');
        player.setAttribute('x5-playsinline', '');
        player.setAttribute('x5-video-player-type', 'h5-page');
        player.innerHTML = '您的浏览器不支持 Video 标签。';
      }
      globalContainer.appendChild(player);
    }
    return player;
  }

  function recreatePlayer(isAudio) {
    const globalContainer = document.getElementById('global-player-container');
    if (!globalContainer) return null;

    stopOtherMedia(isAudio);
    if (hlsInstance) {
      try { hlsInstance.destroy(); } catch {}
      hlsInstance = null;
    }

    const id = isAudio ? 'persistent-audio' : 'persistent-video';
    const existing = document.getElementById(id);
    // Reuse <video> element across episodes so an active PiP window stays open seamlessly.
    if (existing && !isAudio) {
      existing._retryCount = 0;
      return existing;
    }
    if (existing) stopPlayerElement(existing);
    return getOrCreatePlayer(isAudio);
  }

  function preservePersistentPlayer() {
    const globalContainer = document.getElementById('global-player-container');
    if (!globalContainer) return;
    const main = document.getElementById('main-content');
    if (!main) return;

    const mediaEl = main.querySelector('video, audio');
    if (mediaEl) {
      const isAudio = (mediaEl.tagName.toLowerCase() === 'audio');
      mediaEl.id = isAudio ? 'persistent-audio' : 'persistent-video';
      // Pause video on leaving player page unless PiP is active, avoiding phantom background audio.
      if (!isAudio && !isVideoInPip(mediaEl) && !mediaEl.paused) {
        try { mediaEl.pause(); } catch {}
      }
      globalContainer.appendChild(mediaEl);
    }
  }

  function updateMiniPlayer() {
    const existing = document.getElementById('mini-player');
    const inPlayerPage = currentPage === 'player' || currentPage === 'netplay';
    const globalContainer = document.getElementById('global-player-container');
    const mediaEl = globalContainer ? globalContainer.querySelector('video, audio') : null;

    if (inPlayerPage || !mediaEl || !_currentPlayingMeta) {
      if (existing) existing.remove();
      return;
    }

    let box = existing;
    if (!box) {
      box = document.createElement('div');
      box.id = 'mini-player';
      box.className = 'mini-player';
      document.body.appendChild(box);
    }

    const isAudio = _currentPlayingMeta.isAudio;
    const inPip = !isAudio && isVideoInPip(mediaEl);
    const statusText = inPip ? '画中画播放中' : (mediaEl.paused ? '已暂停' : '后台播放中');

    box.innerHTML = `
      <div class="mini-player-icon">${isAudio ? ACTION_ICONS.music : ACTION_ICONS.pip}</div>
      <div class="mini-player-meta">
        <div class="mini-player-title" title="${escapeHtml(_currentPlayingMeta.name)}">${escapeHtml(_currentPlayingMeta.name)}</div>
        <div class="mini-player-sub">${statusText}</div>
      </div>
      <div class="mini-player-actions">
        <button class="btn-icon mp-toggle" title="${mediaEl.paused ? '继续播放' : '暂停'}">${mediaEl.paused ? ACTION_ICONS.play : ACTION_ICONS.pause}</button>
        <button class="btn-icon mp-open" title="返回播放页">${ACTION_ICONS.back}</button>
        <button class="btn-icon danger mp-close" title="停止并关闭">✕</button>
      </div>
    `;

    box.querySelector('.mp-toggle').onclick = () => {
      if (mediaEl.paused) mediaEl.play().catch(() => {});
      else mediaEl.pause();
    };
    box.querySelector('.mp-open').onclick = () => {
      window.location.hash = _currentPlayingMeta.hash;
    };
    box.querySelector('.mp-close').onclick = () => {
      destroyAllPlayers();
    };

    if (!mediaEl._miniWired) {
      mediaEl._miniWired = true;
      const sync = () => updateMiniPlayer();
      mediaEl.addEventListener('play', sync);
      mediaEl.addEventListener('pause', sync);
      mediaEl.addEventListener('enterpictureinpicture', sync);
      mediaEl.addEventListener('leavepictureinpicture', sync);
    }
  }

  /* ══════════════════════════════════════════════════════
     Authentication
     ══════════════════════════════════════════════════════ */

  async function checkAuth() {
    if (!API.token) {
      showLogin();
      return;
    }
    try {
      const res = await API.checkAuth();
      if (res && res.user) {
        document.getElementById('current-user').textContent = (res.user && res.user.username) || res.user || 'admin';
      }
      showApp();
    } catch (err) {
      showLogin();
    }
  }

  function showLogin() {
    document.getElementById('login-page').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
    bindLoginForm();
    syncThemeControls(getTheme());
  }

  function showApp() {
    document.getElementById('login-page').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    syncThemeControls(getTheme());
    navigate(window.location.hash || '#dashboard');
    connectWebSocket();
    loadDiskUsage();
    if (!diskTimer) diskTimer = setInterval(loadDiskUsage, 60000);
  }

  let diskTimer = null;
  async function loadDiskUsage() {
    const el = document.getElementById('disk-widget');
    if (!el) return;
    try {
      const d = await API.getDiskUsage();
      if (!d || !d.total) { el.innerHTML = ''; return; }
      const pct = Math.min(100, Math.round((d.used / d.total) * 100));
      el.innerHTML = `
        <div class="disk-head"><span>存储空间</span><span>${pct}%</span></div>
        <div class="disk-bar"><div class="disk-fill${pct >= 90 ? ' warn' : ''}" style="width:${pct}%"></div></div>
        <div class="disk-text"><span>已用 ${formatBytes(d.used)}</span><span>剩 ${formatBytes(d.free)}</span></div>`;
      el.title = `已用 ${formatBytes(d.used)} / 共 ${formatBytes(d.total)}，剩余 ${formatBytes(d.free)}`;
    } catch { /* ignore */ }
  }

  function bindLoginForm() {
    const form = document.getElementById('login-form');
    const newForm = form.cloneNode(true);
    form.parentNode.replaceChild(newForm, form);

    const togglePwdBtn = document.getElementById('toggle-login-pwd');
    const pwdInput = document.getElementById('login-password');
    if (togglePwdBtn && pwdInput) {
      togglePwdBtn.onclick = () => {
        const show = pwdInput.type === 'password';
        pwdInput.type = show ? 'text' : 'password';
        togglePwdBtn.innerHTML = show ? ACTION_ICONS.eyeOff : ACTION_ICONS.eye;
      };
    }

    newForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('login-username').value.trim();
      const password = document.getElementById('login-password').value;
      const errorEl = document.getElementById('login-error');
      const btnLogin = document.getElementById('btn-login');
      const btnText = btnLogin.querySelector('.btn-text');
      const btnSpinner = btnLogin.querySelector('.btn-spinner');

      if (!username || !password) {
        errorEl.textContent = '请输入用户名和密码';
        errorEl.classList.remove('hidden');
        return;
      }

      btnLogin.disabled = true;
      btnText.classList.add('hidden');
      btnSpinner.classList.remove('hidden');
      errorEl.classList.add('hidden');

      try {
        const res = await API.login(username, password);
        if (res && res.token) {
          API.setToken(res.token);
          if (res.user) {
            document.getElementById('current-user').textContent = (res.user && res.user.username) || res.user || 'admin';
          }
          showApp();
        } else {
          throw new Error('登录响应异常');
        }
      } catch (err) {
        errorEl.textContent = err.message || '登录失败，请重试';
        errorEl.classList.remove('hidden');
      } finally {
        btnLogin.disabled = false;
        btnText.classList.remove('hidden');
        btnSpinner.classList.add('hidden');
      }
    });
  }

  /* ══════════════════════════════════════════════════════
     Routing
     ══════════════════════════════════════════════════════ */

  function navigate(hash) {
    preservePersistentPlayer();
    cleanup();

    if (!hash || hash === '#' || hash === '#login') {
      hash = '#dashboard';
    }

    const parts = hash.replace(/^#/, '').split('/');
    const page = parts[0];
    const param = parts.slice(1).join('/');

    currentPage = page;
    updateNavActive(page);

    switch (page) {
      case 'dashboard':
        renderDashboard();
        break;
      case 'files':
        renderFileManager(decodeURIComponent(param || ''));
        break;
      case 'netdisk':
        renderNetdisk(param || '');
        break;
      case 'rss':
        renderSettings();
        break;
      case 'netplay':
        renderNetMediaPlayer(param || '');
        break;
      case 'player':
        renderPlayer(decodeURIComponent(param || ''));
        break;
      case 'settings':
        renderSettings();
        break;
      case 'about':
        renderAbout();
        break;
      default:
        renderDashboard();
    }

    closeMobileSidebar();
    updateMiniPlayer();
  }

  function cleanup() {
    const main = document.getElementById('main-content');
    const players = main ? main.querySelectorAll('video, audio') : [];

    if (players.length > 0) {
      if (hlsInstance) {
        try { hlsInstance.destroy(); } catch (e) {}
        hlsInstance = null;
      }
      players.forEach(p => {
        try {
          p.pause();
          p.src = '';
          p.load();
        } catch (e) {}
      });
    }
    if (downloadRefreshTimer) {
      clearInterval(downloadRefreshTimer);
      downloadRefreshTimer = null;
    }
  }

  function updateNavActive(page) {
    const navLinks = document.querySelectorAll('.nav-link');
    navLinks.forEach(link => {
      const p = link.getAttribute('data-page');
      if (p === page || (page === 'player' && p === 'files') || (page === 'netplay' && p === 'netdisk')) {
        link.classList.add('active');
      } else {
        link.classList.remove('active');
      }
    });
  }

  /* ══════════════════════════════════════════════════════
     Dashboard Page
     ══════════════════════════════════════════════════════ */

  async function renderDashboard() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-wrap">
          <div class="page-title-icon">${ACTION_ICONS.download}</div>
          <div>
            <h1 class="page-title">下载管理</h1>
            <p class="page-subtitle">支持磁力链接、BT 种子、InfoHash 与 HTTP/HTTPS 高速下载</p>
          </div>
        </div>
        <div class="page-actions">
          <button class="btn-secondary btn-sm" id="btn-add-download">${ACTION_ICONS.file} 上传种子 / 高级</button>
        </div>
      </div>

      <div class="quick-add-bar">
        <div class="quick-add-input-wrap">
          ${ACTION_ICONS.link}
          <input type="text" id="quick-add-input" class="quick-add-input" placeholder="粘贴 magnet:? / http(s):// / 40位 InfoHash，回车即可开始下载…">
        </div>
        <select id="quick-add-engine" class="form-select quick-add-engine" style="display:none">
          <option value="aria2">aria2</option>
          <option value="transmission">Transmission</option>
        </select>
        <button class="btn-primary" id="btn-quick-add">${ACTION_ICONS.add} 立即下载</button>
      </div>

      <div class="stats-grid" id="stats-grid">
        <div class="stat-card tone-down">
          <div class="stat-icon-box">${ACTION_ICONS.arrowDown}</div>
          <div class="stat-body">
            <div class="stat-value" id="stat-download-speed">0 B/s</div>
            <div class="stat-label">实时下载速度</div>
          </div>
        </div>
        <div class="stat-card tone-up">
          <div class="stat-icon-box">${ACTION_ICONS.arrowUp}</div>
          <div class="stat-body">
            <div class="stat-value" id="stat-upload-speed">0 B/s</div>
            <div class="stat-label">实时上传速度</div>
          </div>
        </div>
        <div class="stat-card tone-active">
          <div class="stat-icon-box">${ACTION_ICONS.activity}</div>
          <div class="stat-body">
            <div class="stat-value" id="stat-active-count">0</div>
            <div class="stat-label">活跃下载任务</div>
          </div>
        </div>
        <div class="stat-card tone-total">
          <div class="stat-icon-box">${ACTION_ICONS.layers}</div>
          <div class="stat-body">
            <div class="stat-value" id="stat-total-count">0</div>
            <div class="stat-label">全部任务数</div>
          </div>
        </div>
      </div>

      <div class="dl-toolbar">
        <div class="filter-tabs" id="dl-filter-tabs">
          <button class="filter-tab ${dlFilter === 'all' ? 'active' : ''}" data-filter="all">全部 <span class="filter-count" id="cnt-all">0</span></button>
          <button class="filter-tab ${dlFilter === 'active' ? 'active' : ''}" data-filter="active">下载中 <span class="filter-count" id="cnt-active">0</span></button>
          <button class="filter-tab ${dlFilter === 'queued' ? 'active' : ''}" data-filter="queued">等待/暂停 <span class="filter-count" id="cnt-queued">0</span></button>
          <button class="filter-tab ${dlFilter === 'done' ? 'active' : ''}" data-filter="done">已完成/出错 <span class="filter-count" id="cnt-done">0</span></button>
        </div>
        <button class="btn-secondary btn-sm hidden" id="btn-purge-downloads">${ACTION_ICONS.clear} 清理已完成记录</button>
      </div>

      <div class="download-list" id="download-list">
        <div class="empty-state" id="download-empty">
          <div class="empty-state-icon">${ACTION_ICONS.box}</div>
          <div class="empty-state-title">暂无下载任务</div>
          <div class="empty-state-desc">在上方输入框粘贴磁力链接或直链，或点击「上传种子 / 高级」开始下载</div>
        </div>
      </div>
    `;

    document.getElementById('btn-add-download').onclick = addDownloadModal;

    // Quick add handlers
    const quickInput = document.getElementById('quick-add-input');
    const quickEngine = document.getElementById('quick-add-engine');
    const quickBtn = document.getElementById('btn-quick-add');

    API.listEngines().then((r) => {
      if (r && r.engines && r.engines.includes('transmission') && quickEngine) {
        quickEngine.style.display = '';
      }
    }).catch(() => {});

    const submitQuickAdd = async () => {
      const url = quickInput.value.trim();
      if (!url) { showToast('请先输入磁力链接或下载地址', 'warning'); quickInput.focus(); return; }
      quickBtn.disabled = true;
      try {
        const eng = (quickEngine && quickEngine.style.display !== 'none') ? quickEngine.value : 'aria2';
        await API.addDownload(url, eng);
        quickInput.value = '';
        showToast('下载任务已添加', 'success');
        refreshDownloads();
      } catch (err) {
        showToast('添加失败: ' + err.message, 'error');
      } finally {
        quickBtn.disabled = false;
      }
    };
    quickBtn.onclick = submitQuickAdd;
    quickInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitQuickAdd();
    });

    // Filter tabs
    document.querySelectorAll('#dl-filter-tabs .filter-tab').forEach((tab) => {
      tab.onclick = () => {
        dlFilter = tab.dataset.filter;
        document.querySelectorAll('#dl-filter-tabs .filter-tab').forEach((t) => t.classList.toggle('active', t === tab));
        renderDownloadList();
      };
    });

    // Purge completed records
    const purgeBtn = document.getElementById('btn-purge-downloads');
    purgeBtn.onclick = async () => {
      try {
        await API.purgeDownloads();
        showToast('已清理已完成记录', 'success');
        refreshDownloads();
      } catch (err) {
        showToast('清理失败: ' + err.message, 'error');
      }
    };

    await refreshDownloads();

    downloadRefreshTimer = setInterval(() => {
      if (wsConnection && wsConnection.readyState === 1) return;
      refreshDownloads();
    }, 3000);
  }

  async function refreshDownloads() {
    try {
      const res = await API.listDownloads();
      if (res) {
        downloads = [
          ...(res.active || []),
          ...(res.waiting || []),
          ...(res.stopped || [])
        ];
        renderDownloadList();
        updateStats();
      }
    } catch (err) {
      // Silently fail on refresh
    }
  }

  function updateStats() {
    let totalDown = 0, totalUp = 0, activeCount = 0, queuedCount = 0, doneCount = 0;
    downloads.forEach(dl => {
      if (dl.status === 'active') {
        totalDown += Number(dl.downloadSpeed || 0);
        totalUp += Number(dl.uploadSpeed || 0);
        activeCount++;
      } else if (dl.status === 'waiting' || dl.status === 'paused') {
        queuedCount++;
      } else {
        doneCount++;
      }
    });

    const el = (id) => document.getElementById(id);
    if (el('stat-download-speed')) el('stat-download-speed').textContent = formatSpeed(totalDown);
    if (el('stat-upload-speed')) el('stat-upload-speed').textContent = formatSpeed(totalUp);
    if (el('stat-active-count')) el('stat-active-count').textContent = activeCount;
    if (el('stat-total-count')) el('stat-total-count').textContent = downloads.length;

    if (el('cnt-all')) el('cnt-all').textContent = downloads.length;
    if (el('cnt-active')) el('cnt-active').textContent = activeCount;
    if (el('cnt-queued')) el('cnt-queued').textContent = queuedCount;
    if (el('cnt-done')) el('cnt-done').textContent = doneCount;

    const purgeBtn = el('btn-purge-downloads');
    if (purgeBtn) purgeBtn.classList.toggle('hidden', doneCount === 0);
  }

  function ensureDownloadDelegation(container) {
    if (container._mfBound) return;
    container._mfBound = true;
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn || !container.contains(btn)) return;
      e.stopPropagation();
      handleDownloadAction(btn.dataset.action, btn.dataset.gid);
    });
  }

  function dlVars(dl) {
    const totalLength = Number(dl.totalLength || 0);
    const completedLength = Number(dl.completedLength || 0);
    const percent = totalLength > 0 ? Math.round((completedLength / totalLength) * 100) : 0;
    const status = dl.status || 'unknown';
    const isActive = status === 'active';
    const canToggle = isActive || status === 'paused' || status === 'waiting';
    const speed = Number(dl.downloadSpeed || 0);
    const eta = isActive ? formatEta(totalLength, completedLength, speed) : '';
    return { totalLength, completedLength, percent, status, isActive, canToggle, speed, eta };
  }

  function dlActionsHtml(dl, v) {
    return `${v.canToggle ? `<button class="btn-icon" data-action="${v.isActive ? 'pause' : 'resume'}" data-gid="${dl.gid}" title="${v.isActive ? '暂停' : '继续'}">${v.isActive ? ACTION_ICONS.pause : ACTION_ICONS.play}</button>` : ''}${(dl.bittorrent && v.status !== 'complete' && v.status !== 'error') ? `<button class="btn-icon" data-action="files" data-gid="${dl.gid}" title="选择文件">${ACTION_ICONS.folder}</button>` : ''}<button class="btn-icon danger" data-action="remove" data-gid="${dl.gid}" title="删除">${ACTION_ICONS.delete}</button>`;
  }

  function dlStatsHtml(dl, v) {
    return `<span class="download-stat"><span>大小</span> <strong>${formatBytes(v.completedLength)} / ${formatBytes(v.totalLength)}</strong></span>` +
      (v.isActive ? `<span class="download-stat"><span>速度</span> <strong>${formatSpeed(v.speed)}</strong></span>` : '') +
      (v.eta ? `<span class="download-stat"><span>剩余</span> <strong>${v.eta}</strong></span>` : '') +
      (v.isActive ? `<span class="download-stat"><span>连接</span> <strong>${Number(dl.connections) || 0}</strong></span>` : '') +
      ((v.isActive && dl.bittorrent) ? `<span class="download-stat"><span>做种</span> <strong class="${(Number(dl.numSeeders) || 0) > 0 ? 'text-success' : 'text-danger'}">${dl.numSeeders != null ? dl.numSeeders : '?'}</strong></span>` : '');
  }

  function dlMetaRightHtml(dl, v) {
    const eng = dl.engine === 'tr' ? 'TR' : 'aria2';
    return `<span class="engine-tag engine-${dl.engine === 'tr' ? 'tr' : 'aria2'}">${eng}</span><span class="download-percentage">${v.percent}%</span>${getStatusBadge(v.status)}`;
  }

  function renderDownloadCard(dl) {
    const v = dlVars(dl);
    return `
      <div class="download-card" data-gid="${dl.gid}">
        <div class="download-header">
          <div class="download-title-wrap">
            <span class="dl-status-dot ${escapeHtml(v.status)}"></span>
            <div class="download-name">${escapeHtml(extractFileName(dl))}</div>
          </div>
          <div class="download-actions">${dlActionsHtml(dl, v)}</div>
        </div>
        <div class="download-progress">
          <div class="progress-bar"><div class="progress-fill ${v.isActive ? 'active' : ''}" style="width:${v.percent}%"></div></div>
        </div>
        <div class="download-meta">
          <div class="download-stats">${dlStatsHtml(dl, v)}</div>
          <div class="download-meta-right flex items-center gap-8">${dlMetaRightHtml(dl, v)}</div>
        </div>
      </div>`;
  }

  function updateDownloadCard(card, dl) {
    const v = dlVars(dl);
    const dot = card.querySelector('.dl-status-dot');
    if (dot) dot.className = 'dl-status-dot ' + v.status;
    const fill = card.querySelector('.progress-fill');
    if (fill) { fill.style.width = v.percent + '%'; fill.classList.toggle('active', v.isActive); }
    const nameEl = card.querySelector('.download-name');
    const name = escapeHtml(extractFileName(dl));
    if (nameEl && nameEl.innerHTML !== name) nameEl.innerHTML = name;
    const statsEl = card.querySelector('.download-stats');
    if (statsEl) { const h = dlStatsHtml(dl, v); if (statsEl.innerHTML !== h) statsEl.innerHTML = h; }
    const metaR = card.querySelector('.download-meta-right');
    if (metaR) { const h = dlMetaRightHtml(dl, v); if (metaR.innerHTML !== h) metaR.innerHTML = h; }
    const actEl = card.querySelector('.download-actions');
    if (actEl) {
      const stateKey = (v.canToggle ? (v.isActive ? 'p' : 'r') : 'n') + (dl.bittorrent && v.status !== 'complete' && v.status !== 'error' ? 'f' : '');
      if (actEl.dataset.state !== stateKey) { actEl.innerHTML = dlActionsHtml(dl, v); actEl.dataset.state = stateKey; }
    }
  }

  function matchesFilter(dl) {
    if (dlFilter === 'all') return true;
    if (dlFilter === 'active') return dl.status === 'active';
    if (dlFilter === 'queued') return dl.status === 'waiting' || dl.status === 'paused';
    if (dlFilter === 'done') return dl.status === 'complete' || dl.status === 'error' || dl.status === 'removed';
    return true;
  }

  function renderDownloadList() {
    const container = document.getElementById('download-list');
    if (!container) return;
    ensureDownloadDelegation(container);

    const filtered = downloads.filter(matchesFilter);

    if (!filtered.length) {
      const emptyTitle = downloads.length ? '当前筛选下无任务' : '暂无下载任务';
      const emptyDesc = downloads.length
        ? '切换到其他状态标签查看全部任务'
        : '在上方输入框粘贴磁力链接或直链，或点击「上传种子 / 高级」开始下载';
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${ACTION_ICONS.box}</div>
          <div class="empty-state-title">${emptyTitle}</div>
          <div class="empty-state-desc">${emptyDesc}</div>
        </div>`;
      return;
    }
    const emptyEl = container.querySelector('.empty-state');
    if (emptyEl) emptyEl.remove();

    const order = { active: 0, waiting: 1, paused: 2, complete: 3, error: 4, removed: 5 };
    const sorted = [...filtered].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

    const seen = new Set();
    let anchor = null;
    sorted.forEach((dl) => {
      seen.add(dl.gid);
      let card = container.querySelector(`.download-card[data-gid="${CSS.escape(dl.gid)}"]`);
      if (!card) {
        const tmp = document.createElement('div');
        tmp.innerHTML = renderDownloadCard(dl).trim();
        card = tmp.firstElementChild;
      } else {
        updateDownloadCard(card, dl);
      }
      const ref = anchor ? anchor.nextElementSibling : container.firstElementChild;
      if (ref !== card) container.insertBefore(card, ref);
      anchor = card;
    });
    container.querySelectorAll('.download-card').forEach((card) => {
      if (!seen.has(card.dataset.gid)) card.remove();
    });
  }

  function getStatusBadge(status) {
    const map = {
      active: '<span class="badge badge-active">下载中</span>',
      waiting: '<span class="badge badge-waiting">等待中</span>',
      paused: '<span class="badge badge-paused">已暂停</span>',
      complete: '<span class="badge badge-complete">已完成</span>',
      error: '<span class="badge badge-error">出错</span>',
      removed: '<span class="badge badge-waiting">已移除</span>',
    };
    return map[status] || `<span class="badge badge-waiting">${escapeHtml(status)}</span>`;
  }

  async function handleDownloadAction(action, gid) {
    if (action === 'files') { selectFilesModal(gid); return; }
    try {
      switch (action) {
        case 'pause':
          await API.pauseDownload(gid);
          showToast('已暂停', 'info');
          break;
        case 'resume':
          await API.resumeDownload(gid);
          showToast('已继续', 'info');
          break;
        case 'remove':
          await API.removeDownload(gid);
          showToast('已删除任务', 'success');
          break;
      }
      refreshDownloads();
    } catch (err) {
      showToast('操作失败: ' + err.message, 'error');
    }
  }

  async function selectFilesModal(gid) {
    let st;
    try {
      st = await API.getDownloadFiles(gid);
    } catch (e) {
      showToast('获取文件列表失败: ' + e.message, 'error');
      return;
    }
    const files = (st && st.files) || [];
    if (!files.length) {
      showToast('该任务尚无文件信息（可能还在获取元数据）', 'warning');
      return;
    }
    const rows = files.map((f) => {
      const idx = f.index;
      const nm = (f.path || '').split('/').pop() || ('文件 ' + idx);
      const sz = formatBytes(Number(f.length || 0));
      const checked = f.selected === 'true' ? 'checked' : '';
      return `<label class="file-pick">
        <input type="checkbox" class="fp-cb" value="${idx}" ${checked}>
        <span class="fp-name">${escapeHtml(nm)}</span>
        <span class="fp-size">${sz}</span>
      </label>`;
    }).join('');
    const body = `
      <div class="flex gap-8" style="margin-bottom:8px">
        <button class="btn-secondary btn-sm" id="fp-all">全选</button>
        <button class="btn-secondary btn-sm" id="fp-none">全不选</button>
      </div>
      <div class="file-pick-list">${rows}</div>`;
    const footer = `
      <button class="btn-secondary" onclick="window._hideModal()">取消</button>
      <button class="btn-primary" id="fp-apply">应用</button>`;
    showModal('选择下载文件', body, footer);

    document.getElementById('fp-all').onclick = () => document.querySelectorAll('.fp-cb').forEach((c) => { c.checked = true; });
    document.getElementById('fp-none').onclick = () => document.querySelectorAll('.fp-cb').forEach((c) => { c.checked = false; });
    document.getElementById('fp-apply').onclick = async () => {
      const idx = Array.from(document.querySelectorAll('.fp-cb:checked')).map((c) => Number(c.value));
      if (!idx.length) { showToast('请至少选择一个文件', 'warning'); return; }
      try {
        await API.selectDownloadFiles(gid, idx);
        showToast('已更新下载文件选择', 'success');
        hideModal();
        refreshDownloads();
      } catch (e) {
        showToast('设置失败: ' + e.message, 'error');
      }
    };
  }

  /* ══════════════════════════════════════════════════════
     File Manager Page
     ══════════════════════════════════════════════════════ */

  async function renderFileManager(path, force = false) {
    path = path || '';
    const main = document.getElementById('main-content');
    const view = localStorage.getItem('mf_fileview') === 'grid' ? 'grid' : 'list';

    const toolbarHtml = `
      <div class="toolbar-group">
        <button class="btn-primary btn-sm" id="btn-new-folder">${ACTION_ICONS.folderPlus} 新建文件夹</button>
        <button class="btn-secondary btn-sm" id="btn-delete-selected" disabled>${ACTION_ICONS.delete} 删除选中</button>
        <button class="btn-icon" id="btn-refresh-files" title="刷新目录">${ACTION_ICONS.refresh}</button>
      </div>
      <div class="toolbar-right">
        <div class="file-search-wrap">
          ${ACTION_ICONS.search}
          <input type="search" id="file-search" class="form-input file-search" placeholder="搜索当前目录…">
        </div>
        <div class="view-toggle">
          <button class="vt-btn ${view === 'list' ? 'active' : ''}" data-view="list" title="列表视图">${FT_ICONS.list}</button>
          <button class="vt-btn ${view === 'grid' ? 'active' : ''}" data-view="grid" title="网格视图">${FT_ICONS.grid}</button>
        </div>
      </div>
    `;

    const needsFetch = force || path !== _lastFileManagerPath || !_lastFileManagerItems || !document.getElementById('file-content');
    if (needsFetch) {
      main.innerHTML = `
        <div class="page-header">
          <div class="page-title-wrap">
            <div class="page-title-icon">${ACTION_ICONS.folder}</div>
            <div>
              <h1 class="page-title">文件管理</h1>
              <p class="page-subtitle">浏览、在线播放、解压与管理本地存储目录</p>
            </div>
          </div>
        </div>

        <div class="breadcrumb" id="file-breadcrumb"></div>

        <div class="file-toolbar" id="file-toolbar">${toolbarHtml}</div>

        <div id="file-content">${netSkeleton()}</div>
      `;
    } else {
      const toolbar = document.getElementById('file-toolbar');
      if (toolbar) toolbar.innerHTML = toolbarHtml;
    }

    renderBreadcrumb(path);

    document.getElementById('btn-new-folder').onclick = () => newFolderModal(path);
    document.getElementById('btn-refresh-files').onclick = () => renderFileManager(path, true);

    const toggleBtns = document.querySelectorAll('#file-toolbar .vt-btn');
    toggleBtns.forEach(btn => {
      btn.onclick = () => {
        const v = btn.dataset.view;
        localStorage.setItem('mf_fileview', v);
        renderFileManager(path, false);
      };
    });

    let items = _lastFileManagerItems;
    if (needsFetch) {
      try {
        const res = await API.listFiles(path);
        items = (res && res.items) || null;
        _lastFileManagerPath = path;
        _lastFileManagerItems = items;
      } catch (err) {
        document.getElementById('file-content').innerHTML = netEmpty(ACTION_ICONS.xCircle, '加载失败', err.message);
        return;
      }
    }

    if (items && items.length) {
      renderFileTable(items, path);
    } else {
      document.getElementById('file-content').innerHTML = netEmpty(ACTION_ICONS.folder, '空文件夹', '此目录下暂无文件');
    }
  }

  function renderBreadcrumb(path) {
    const container = document.getElementById('file-breadcrumb');
    if (!container) return;

    let html = `<span class="breadcrumb-item" data-path="">${ACTION_ICONS.home}<span>根目录</span></span>`;

    if (path) {
      const segments = path.split('/').filter(Boolean);
      let accumulated = '';
      segments.forEach((seg, i) => {
        accumulated += (accumulated ? '/' : '') + seg;
        html += `<span class="breadcrumb-sep">/</span>`;
        if (i === segments.length - 1) {
          html += `<span class="breadcrumb-item current">${escapeHtml(seg)}</span>`;
        } else {
          html += `<span class="breadcrumb-item" data-path="${escapeHtml(accumulated)}">${escapeHtml(seg)}</span>`;
        }
      });
    }

    container.innerHTML = html;

    container.querySelectorAll('.breadcrumb-item:not(.current)').forEach(item => {
      item.onclick = () => {
        window.location.hash = '#files/' + encodeURIComponent(item.dataset.path || '');
      };
    });
  }

  function buildThumbUrl(isRemote, remote, f) {
    if (!f || f.isDir || !f.thumbToken) return '';
    if (!IMAGE_EXTS.has(getExtension(f.name)) && !VIDEO_EXTS.has(getExtension(f.name))) return '';
    if (isRemote) {
      const ver = `${f.modified || ''}:${f.size || 0}`;
      return `/api/remotes/thumbnail?remote=${encodeURIComponent(remote)}&path=${encodeURIComponent(f.path)}&v=${encodeURIComponent(ver)}&token=${encodeURIComponent(f.thumbToken)}`;
    }
    return `/api/files/thumbnail?path=${encodeURIComponent(f.relativePath)}&token=${encodeURIComponent(f.thumbToken)}`;
  }

  function renderCoverThumbHtml(thumbUrl, nameStr, iconHtml, isVid, compact = false) {
    if (!thumbUrl) {
      return compact ? iconHtml : `<div class="grid-icon">${iconHtml}</div>`;
    }
    const cls = compact ? 'list-thumb-wrap' : 'grid-thumb-wrap';
    const imgCls = compact ? 'list-img-thumb' : 'grid-img-thumb';
    const badge = (!compact && isVid) ? `<span class="thumb-video-badge" aria-hidden="true">${ACTION_ICONS.play}</span>` : '';
    const fallback = compact
      ? `<span class="list-thumb-fallback" style="display:none">${iconHtml}</span>`
      : `<div class="grid-icon" style="display:none">${iconHtml}</div>`;
    return `<span class="${cls}"><img class="${imgCls}" src="${thumbUrl}" alt="${nameStr}" loading="lazy" onerror="var p=this.parentElement;p.style.display='none';if(p.nextElementSibling)p.nextElementSibling.style.display='inline-flex';">${badge}</span>${fallback}`;
  }

  function renderFileTable(files, currentPath) {
    const content = document.getElementById('file-content');
    const view = localStorage.getItem('mf_fileview') === 'grid' ? 'grid' : 'list';

    const normalized = files.map(f => ({
      ...f,
      isDir: (typeof f.isDirectory === 'boolean' ? f.isDirectory : f.isDir) === true,
    }));

    const sorted = normalized.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return (a.name || '').localeCompare(b.name || '');
    });

    if (view === 'grid') {
      content.innerHTML = `
        <div class="grid-wrap">
          ${sorted.map(f => {
            const pathStr = escapeHtml(f.relativePath);
            const nameStr = escapeHtml(f.name);
            const iconHtml = ftIcon(f.name, f.isDir);
            const sizeStr = f.isDir ? '文件夹' : formatBytes(f.size);
            const dlBadge = f.isDownloading ? '<span class="badge badge-active" style="position: absolute; bottom: 8px; left: 8px; font-size: 0.68rem; padding: 2px 6px; z-index: 5;">下载中</span>' : '';
            const isVid = VIDEO_EXTS.has(getExtension(f.name));
            const thumbUrl = buildThumbUrl(false, '', f);
            const thumbnailHtml = renderCoverThumbHtml(thumbUrl, nameStr, iconHtml, isVid, false);

            return `
              <div class="grid-cell file-row" data-path="${pathStr}" data-name="${nameStr}" data-isdir="${f.isDir}">
                <div class="grid-checkbox" onclick="event.stopPropagation()">
                  <input type="checkbox" class="file-cb" value="${pathStr}">
                </div>
                <button class="btn-icon file-more grid-more-btn" title="操作" data-action="more" data-path="${pathStr}" data-name="${nameStr}" data-isdir="${f.isDir}" data-archive="${!f.isDir && isArchiveFile(f.name)}">⋯</button>
                <div class="grid-thumb-container">
                  ${thumbnailHtml}
                </div>
                <div class="grid-cell-name" title="${nameStr}">${nameStr}</div>
                <div class="grid-cell-size text-muted">${sizeStr}</div>
                ${dlBadge}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else {
      content.innerHTML = `
        <div class="table-wrap">
        <table class="file-table">
          <thead>
            <tr>
              <th width="42"><input type="checkbox" id="selectAll"></th>
              <th width="58"></th>
              <th>名称</th>
              <th width="110">大小</th>
              <th width="160" class="col-date">修改时间</th>
              <th width="190" class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody id="file-tbody">
            ${sorted.map(f => {
              const pathStr = escapeHtml(f.relativePath);
              const nameStr = escapeHtml(f.name);
              const iconHtml = ftIcon(f.name, f.isDir);
              const thumbUrl = buildThumbUrl(false, '', f);
              const coverCell = renderCoverThumbHtml(thumbUrl, nameStr, iconHtml, false, true);
              const sizeStr = f.isDir ? '--' : formatBytes(f.size);
              const dateStr = formatDate(f.modified);
              const dlBadge = f.isDownloading ? '<span class="badge badge-active" style="margin-left: 8px; font-size: 0.72rem; padding: 2px 7px; vertical-align: middle;">下载中</span>' : '';

              return `
                <tr class="file-row" data-path="${pathStr}" data-name="${nameStr}" data-isdir="${f.isDir}">
                  <td onclick="event.stopPropagation()"><input type="checkbox" class="file-cb" value="${pathStr}"></td>
                  <td class="text-center">${coverCell}</td>
                  <td class="file-name-cell" title="${nameStr}"><span class="fname" style="vertical-align: middle;">${nameStr}</span>${dlBadge}</td>
                  <td class="text-muted col-size">${sizeStr}</td>
                  <td class="text-muted col-date">${dateStr}</td>
                  <td onclick="event.stopPropagation()">
                    <div class="file-actions-inline">
                      <button class="btn-icon" title="下载到设备" data-action="download" data-path="${pathStr}" data-name="${nameStr}">${ACTION_ICONS.download}</button>
                      <button class="btn-icon" title="上传到网盘" data-action="upload" data-path="${pathStr}" data-name="${nameStr}">${ACTION_ICONS.upload}</button>
                      ${!f.isDir && isArchiveFile(f.name) ? `<button class="btn-icon" title="解压" data-action="extract" data-path="${pathStr}">${ACTION_ICONS.extract}</button>` : ''}
                      <button class="btn-icon" title="复制" data-action="copy" data-path="${pathStr}" data-name="${nameStr}">${ACTION_ICONS.copy}</button>
                      <button class="btn-icon" title="重命名 / 移动" data-action="move" data-path="${pathStr}" data-name="${nameStr}" data-isdir="${f.isDir}">${ACTION_ICONS.move}</button>
                      <button class="btn-icon danger" title="删除" data-action="delete" data-path="${pathStr}" data-name="${nameStr}">${ACTION_ICONS.delete}</button>
                    </div>
                    <button class="btn-icon file-more" title="操作" data-action="more" data-path="${pathStr}" data-name="${nameStr}" data-isdir="${f.isDir}" data-archive="${!f.isDir && isArchiveFile(f.name)}">⋯</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
        </div>
      `;
    }

    const refreshFM = () => renderFileManager(currentPath, true);
    async function handleFileAction(action, p, name, isDir = false) {
      if (action === 'download') {
        const url = await API.getStreamUrl(p, { download: true });
        triggerBrowserDownload(url, name);
      } else if (action === 'delete') {
        confirmDeleteModal(p, name, refreshFM);
      } else if (action === 'copy') {
        copyFileModal(p, name, refreshFM);
      } else if (action === 'move') {
        moveFileModal(p, name, refreshFM, isDir);
      } else if (action === 'upload') {
        uploadToRemoteModal(p, name);
      } else if (action === 'transcode') {
        startVideoTranscode({ isRemote: false, filePath: p, name });
      } else if (action === 'extract') {
        try {
          showToast('开始解压...', 'info');
          const res = await API.extractArchive(p);
          showToast('解压成功: ' + res.outputDir, 'success');
          refreshFM();
        } catch (err) {
          showToast('解压失败: ' + err.message, 'error');
        }
      }
    }

    const fileContent = document.getElementById('file-content');
    const btnDeleteSel = document.getElementById('btn-delete-selected');
    if (fileContent && !fileContent._mfDelegated) {
      fileContent._mfDelegated = true;
      fileContent.addEventListener('click', async (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn && fileContent.contains(actionBtn)) {
          e.stopPropagation();
          const action = actionBtn.dataset.action;
          const p = actionBtn.dataset.path;
          const name = actionBtn.dataset.name;
          const isDir = actionBtn.dataset.isdir === 'true';
          if (action === 'more') {
            fileActionsMenu(p, name, actionBtn.dataset.archive === 'true', isDir, handleFileAction);
          } else {
            handleFileAction(action, p, name, isDir);
          }
          return;
        }

        const row = e.target.closest('.file-row');
        if (row && fileContent.contains(row)) {
          if (e.target.closest('input[type="checkbox"]')) return;
          const p = row.dataset.path;
          const name = row.dataset.name || p.split('/').pop();
          const isDir = row.dataset.isdir === 'true';
          if (isDir) {
            window.location.hash = '#files/' + encodeURIComponent(p);
          } else if (isVideoFile(p) || isAudioFile(p)) {
            window.location.hash = '#player/' + encodeURIComponent(p);
          } else if (IMAGE_EXTS.has(getExtension(name))) {
            openLightbox(await API.getStreamUrl(p), name);
          } else {
            const w = window.open('', '_blank');
            const url = await API.getStreamUrl(p);
            if (w) w.location = url;
            else window.location = url;
          }
        }
      });

      fileContent.addEventListener('change', (e) => {
        if (e.target.classList.contains('file-cb') || e.target.id === 'selectAll') {
          if (e.target.id === 'selectAll') {
            fileContent.querySelectorAll('.file-cb').forEach(cb => cb.checked = e.target.checked);
          }
          const count = fileContent.querySelectorAll('.file-cb:checked').length;
          if (btnDeleteSel) {
            btnDeleteSel.disabled = count === 0;
            btnDeleteSel.innerHTML = count > 0
              ? `${ACTION_ICONS.delete} 删除选中 (${count})`
              : `${ACTION_ICONS.delete} 删除选中`;
          }
        }
      });
    }

    if (btnDeleteSel) {
      btnDeleteSel.onclick = async () => {
        const selected = Array.from(fileContent.querySelectorAll('.file-cb:checked')).map(cb => cb.value);
        if (!selected.length) return;
        confirmDeleteModal('已选中的 ' + selected.length + ' 个文件', '多文件', async () => {
          for (const p of selected) {
            try { await API.deleteFile(p); } catch (e) {}
          }
          renderFileManager(currentPath, true);
        });
      };
    }

    const searchEl = document.getElementById('file-search');
    if (searchEl) {
      searchEl.oninput = () => {
        const q = searchEl.value.trim().toLowerCase();
        fileContent.querySelectorAll('.file-row').forEach(r => {
          const n = (r.dataset.name || '').toLowerCase();
          r.style.display = (!q || n.includes(q)) ? '' : 'none';
        });
      };
    }
  }

  /* ══════════════════════════════════════════════════════
     Video & Audio Player Page
     ══════════════════════════════════════════════════════ */

  const PLAY_RATES = [1, 1.25, 1.5, 2, 0.75];

  function showPlayerError(msg, onTranscode = null) {
    const banner = document.getElementById('player-error-banner');
    if (!banner) return;
    banner.innerHTML = `<span>${escapeHtml(msg)}</span>${onTranscode ? '<div class="player-error-banner-actions"><button type="button" class="btn-primary btn-sm" id="btn-banner-transcode">转为 H.264 兼容版</button></div>' : ''}`;
    if (onTranscode) {
      const btn = document.getElementById('btn-banner-transcode');
      if (btn) btn.onclick = () => { btn.disabled = true; btn.textContent = '正在启动…'; onTranscode(); };
    }
    banner.classList.remove('hidden');
  }

  function hidePlayerError() {
    const banner = document.getElementById('player-error-banner');
    if (banner) banner.classList.add('hidden');
  }

  function wireSpeedButton(btnId, mediaEl) {
    const btn = document.getElementById(btnId);
    if (!btn || !mediaEl) return;
    const saved = parseFloat(localStorage.getItem('mf_playrate') || '1');
    const rate = PLAY_RATES.includes(saved) ? saved : 1;
    mediaEl.playbackRate = rate;
    btn.textContent = rate + 'x';
    btn.classList.toggle('active', rate !== 1);
    btn.onclick = () => {
      const idx = PLAY_RATES.indexOf(mediaEl.playbackRate);
      const next = PLAY_RATES[(idx + 1) % PLAY_RATES.length];
      mediaEl.playbackRate = next;
      localStorage.setItem('mf_playrate', String(next));
      btn.textContent = next + 'x';
      btn.classList.toggle('active', next !== 1);
    };
  }

  let _playerKeyHandler = null;
  function wirePlayerShortcuts(mediaEl, isAudio, pipBtnId) {
    if (_playerKeyHandler) document.removeEventListener('keydown', _playerKeyHandler);
    _playerKeyHandler = (e) => {
      if (currentPage !== 'player' && currentPage !== 'netplay') return;
      const tag = (e.target && e.target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!document.body.contains(mediaEl)) return;

      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        if (mediaEl.paused) mediaEl.play().catch(() => {});
        else mediaEl.pause();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        mediaEl.currentTime = Math.max(0, mediaEl.currentTime - 5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        mediaEl.currentTime = Math.min(mediaEl.duration || Infinity, mediaEl.currentTime + 5);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        mediaEl.volume = Math.min(1, Number((mediaEl.volume + 0.1).toFixed(2)));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        mediaEl.volume = Math.max(0, Number((mediaEl.volume - 0.1).toFixed(2)));
      } else if ((e.key === 'f' || e.key === 'F') && !isAudio) {
        e.preventDefault();
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (mediaEl.requestFullscreen) mediaEl.requestFullscreen().catch(() => {});
      } else if ((e.key === 'p' || e.key === 'P') && !isAudio) {
        const pipBtn = document.getElementById(pipBtnId);
        if (pipBtn && pipBtn.style.display !== 'none') {
          e.preventDefault();
          pipBtn.click();
        }
      }
    };
    document.addEventListener('keydown', _playerKeyHandler);
  }

  async function wirePlayControls({ mediaEl, isRemote, remoteName, filePath, btnPrevId, btnNextId, btnModeId, isHls = false }) {
    const btnPrev = document.getElementById(btnPrevId);
    const btnNext = document.getElementById(btnNextId);
    const btnMode = document.getElementById(btnModeId);
    if (!mediaEl) return;

    const getPlayMode = () => {
      const mode = localStorage.getItem('playerPlayMode');
      if (mode) return mode;
      return localStorage.getItem('playerLoop') === '1' ? 'loop-single' : 'sequence';
    };

    const setPlayMode = (mode) => {
      localStorage.setItem('playerPlayMode', mode);
      localStorage.setItem('playerLoop', mode === 'loop-single' ? '1' : '0');
    };

    const updateModeUI = () => {
      if (!btnMode) return;
      const mode = getPlayMode();
      // Keep native loop disabled so 'ended' always fires reliably (allowing 12h+ token refresh).
      mediaEl.loop = false;
      if (mode === 'sequence') {
        btnMode.innerHTML = ACTION_ICONS.playModeSeq;
        btnMode.classList.remove('active');
        btnMode.title = '播放模式：列表顺序';
      } else if (mode === 'loop-single') {
        btnMode.innerHTML = ACTION_ICONS.loopSingle;
        btnMode.classList.add('active');
        btnMode.title = '播放模式：单片循环';
      } else if (mode === 'loop-list') {
        btnMode.innerHTML = ACTION_ICONS.loop;
        btnMode.classList.add('active');
        btnMode.title = '播放模式：列表循环';
      }
    };

    if (btnMode) {
      btnMode.onclick = () => {
        const currentMode = getPlayMode();
        let nextMode = 'sequence';
        if (currentMode === 'sequence') nextMode = 'loop-single';
        else if (currentMode === 'loop-single') nextMode = 'loop-list';
        else if (currentMode === 'loop-list') nextMode = 'sequence';
        setPlayMode(nextMode);
        updateModeUI();
      };
    }

    updateModeUI();

    let mediaPaths = [];
    let currentIndex = -1;
    const parentDir = filePath.split('/').slice(0, -1).join('/');

    try {
      let items = [];
      if (isRemote) {
        const res = await API.browseRemote(remoteName, parentDir);
        items = (res && res.items) || [];
      } else {
        const res = await API.listFiles(parentDir);
        items = (res && res.items) || [];
      }

      mediaPaths = items
        .filter(f => {
          const isDir = (typeof f.isDirectory === 'boolean' ? f.isDirectory : f.isDir) === true;
          return !isDir && (isVideoFile(f.name) || isAudioFile(f.name));
        })
        .map(f => isRemote ? f.path : f.relativePath);

      currentIndex = mediaPaths.indexOf(filePath);
    } catch (err) {
      console.error('[MagnetFlow] Failed to load playlist:', err);
    }

    const updateNavButtons = () => {
      if (mediaPaths.length <= 1) {
        if (btnPrev) btnPrev.style.display = 'none';
        if (btnNext) btnNext.style.display = 'none';
        return;
      }
      if (btnPrev) btnPrev.style.display = '';
      if (btnNext) btnNext.style.display = '';
    };
    updateNavButtons();

    const navigateTo = (path) => {
      if (isRemote) {
        window.location.hash = '#netplay/' + encodeURIComponent(remoteName) + '/' + encodeURIComponent(path);
      } else {
        window.location.hash = '#player/' + encodeURIComponent(path);
      }
    };

    const playNext = () => {
      if (mediaPaths.length === 0) return;
      const mode = getPlayMode();
      if (currentIndex !== -1 && currentIndex < mediaPaths.length - 1) {
        navigateTo(mediaPaths[currentIndex + 1]);
      } else if (mode === 'loop-list') {
        navigateTo(mediaPaths[0]);
      } else {
        showToast('已经是最后一个文件了', 'info');
      }
    };

    const playPrev = () => {
      if (mediaPaths.length === 0) return;
      const mode = getPlayMode();
      if (currentIndex > 0) {
        navigateTo(mediaPaths[currentIndex - 1]);
      } else if (mode === 'loop-list') {
        navigateTo(mediaPaths[mediaPaths.length - 1]);
      } else {
        showToast('已经是第一个文件了', 'info');
      }
    };

    if (btnPrev) btnPrev.onclick = playPrev;
    if (btnNext) btnNext.onclick = playNext;

    // Always store the latest context on the element so reused persistent players never hold stale closures.
    mediaEl._mfCtx = {
      isRemote,
      remoteName,
      filePath,
      isHls,
      getPlayMode,
      playNext,
      hasNext: () => currentIndex !== -1 && currentIndex < mediaPaths.length - 1,
    };

    if (mediaEl._playControlsWired) {
      return;
    }
    mediaEl._playControlsWired = true;

    const triggerTranscodeFromCtx = () => {
      const ctx = mediaEl._mfCtx;
      if (!ctx) return;
      const fname = ctx.filePath.split('/').pop() || ctx.filePath;
      startVideoTranscode({ isRemote: ctx.isRemote, remoteName: ctx.remoteName, filePath: ctx.filePath, name: fname });
    };

    const checkVideoDimensions = () => {
      if (!document.body.contains(mediaEl)) return;
      const ctx = mediaEl._mfCtx;
      if (mediaEl.tagName.toLowerCase() !== 'video') {
        hidePlayerError();
        return;
      }
      if (mediaEl.readyState >= 2 && mediaEl.videoWidth === 0 && mediaEl.videoHeight === 0) {
        mediaEl._unsupportedVideoTrack = true;
        showPlayerError(
          '当前视频画面编码不被浏览器支持（常见于 MPEG-4/mp4v、HEVC 或 10-bit），因此看不到画面。可点击右侧转成 H.264 兼容版，或下载后用本地播放器观看。',
          ctx && !ctx.isHls ? triggerTranscodeFromCtx : null
        );
      } else if (mediaEl.videoWidth > 0) {
        mediaEl._unsupportedVideoTrack = false;
        hidePlayerError();
      }
    };
    mediaEl._checkVideoDimensions = checkVideoDimensions;

    mediaEl.addEventListener('loadeddata', checkVideoDimensions);
    mediaEl.addEventListener('playing', () => {
      mediaEl._retryCount = 0;
      checkVideoDimensions();
    });
    mediaEl.addEventListener('canplay', () => {
      mediaEl._retryCount = 0;
      checkVideoDimensions();
    });

    mediaEl.addEventListener('ended', async () => {
      if (!document.body.contains(mediaEl)) return;
      const ctx = mediaEl._mfCtx;
      if (!ctx) return;
      const mode = ctx.getPlayMode();
      if (mode === 'loop-single') {
        const ageMs = Date.now() - (mediaEl._mfUrlAt || 0);
        // Refresh token if stream URL is older than 12h; otherwise seek cleanly to 0 without rebuffering.
        if (ageMs > 12 * 3600 * 1000) {
          try {
            const freshUrl = ctx.isRemote
              ? await API.getRemoteStreamUrl(ctx.remoteName, ctx.filePath)
              : await API.getStreamUrl(ctx.filePath);
            if (!document.body.contains(mediaEl)) return;
            mediaEl._mfUrlAt = Date.now();
            if (ctx.isHls && hlsInstance) {
              hlsInstance.loadSource(freshUrl);
            } else {
              mediaEl.src = freshUrl;
              mediaEl.load();
            }
            mediaEl.play().catch(() => {});
            return;
          } catch {}
        }
        mediaEl.currentTime = 0;
        mediaEl.play().catch(() => {});
      } else if (mode === 'sequence') {
        if (ctx.hasNext()) ctx.playNext();
      } else if (mode === 'loop-list') {
        ctx.playNext();
      }
    });

    mediaEl.addEventListener('error', async () => {
      if (!document.body.contains(mediaEl)) return;
      const ctx = mediaEl._mfCtx;
      if (!ctx) return;
      const err = mediaEl.error;
      if (!err || (err.code !== 2 && err.code !== 4)) return;

      mediaEl._retryCount = (mediaEl._retryCount || 0) + 1;
      if (mediaEl._retryCount > 2) {
        const msg = err.code === 4
          ? '浏览器无法解码当前视频/音频格式或文件不可达，可转为 H.264 兼容版或点击右上角「下载」到本地播放器观看。'
          : '媒体加载失败（网络中断或权限失效），请尝试刷新或下载后播放。';
        const canTranscode = err.code === 4 && mediaEl.tagName.toLowerCase() === 'video' && !ctx.isHls;
        showPlayerError(msg, canTranscode ? triggerTranscodeFromCtx : null);
        return;
      }

      const currentTime = mediaEl.currentTime;
      try {
        const freshUrl = ctx.isRemote
          ? await API.getRemoteStreamUrl(ctx.remoteName, ctx.filePath)
          : await API.getStreamUrl(ctx.filePath);

        if (!document.body.contains(mediaEl)) return;
        mediaEl._mfUrlAt = Date.now();
        if (ctx.isHls && hlsInstance) {
          hlsInstance.loadSource(freshUrl);
          return;
        }
        mediaEl.src = freshUrl;
        mediaEl.load();

        const onLoaded = () => {
          if (!document.body.contains(mediaEl)) {
            mediaEl.removeEventListener('loadedmetadata', onLoaded);
            return;
          }
          if (currentTime > 0) mediaEl.currentTime = currentTime;
          mediaEl.play().catch(() => {});
          mediaEl.removeEventListener('loadedmetadata', onLoaded);
        };
        mediaEl.addEventListener('loadedmetadata', onLoaded);
      } catch (e) {
        console.error('[MagnetFlow] Failed to auto-refresh stream token:', e);
      }
    });

    const onVis = () => {
      if (!document.body.contains(mediaEl)) {
        document.removeEventListener('visibilitychange', onVis);
        return;
      }
      const ctx = mediaEl._mfCtx;
      if (!document.hidden && ctx && ctx.getPlayMode() === 'loop-single' && mediaEl.paused && !mediaEl.ended) {
        mediaEl.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVis);
  }

  function wirePipButton(btnId, videoEl) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const standard = videoEl && document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === 'function';
    const webkit = videoEl && typeof videoEl.webkitSetPresentationMode === 'function';
    if (!standard && !webkit) { btn.style.display = 'none'; return; }

    videoEl._pipBtnId = btnId;
    btn.classList.toggle('active', isVideoInPip(videoEl));

    btn.onclick = async () => {
      if (videoEl.readyState === 0) {
        showToast('视频尚在加载，请稍候再开启画中画', 'info');
        return;
      }
      try {
        if (standard) {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await videoEl.requestPictureInPicture();
        } else {
          const inPip = videoEl.webkitPresentationMode === 'picture-in-picture';
          videoEl.webkitSetPresentationMode(inPip ? 'inline' : 'picture-in-picture');
        }
      } catch (e) { showToast('画中画不可用: ' + e.message, 'warning'); }
    };

    if (videoEl._pipWired) return;
    videoEl._pipWired = true;

    const syncPipBtn = () => {
      const activeBtn = document.getElementById(videoEl._pipBtnId);
      if (activeBtn) activeBtn.classList.toggle('active', isVideoInPip(videoEl));
    };

    if (standard) {
      videoEl.addEventListener('enterpictureinpicture', syncPipBtn);
      videoEl.addEventListener('leavepictureinpicture', syncPipBtn);
    } else {
      videoEl.addEventListener('webkitpresentationmodechanged', syncPipBtn);
    }
  }

  async function renderPlayerView({ isRemote, remoteName = '', filePath, targetPlayPath, backHash, infoRowsHtml }) {
    const main = document.getElementById('main-content');
    const name = filePath.split('/').pop() || filePath;
    const isAudio = isAudioFile(name);
    const isHls = !isAudio && filePath.toLowerCase().endsWith('.m3u8');

    const playerHtml = isAudio
      ? `<div class="audio-player">
           <div class="audio-art">${ACTION_ICONS.music}</div>
           <div class="audio-name">${escapeHtml(name)}</div>
           <div id="media-placeholder"></div>
         </div>`
      : `<div class="player-container">
           <div id="media-placeholder"></div>
         </div>`;

    main.innerHTML = `
      <div class="page-header flex gap-12 items-center">
        <button class="btn-icon" id="btn-player-back" title="返回">${ACTION_ICONS.back}</button>
        <h1 class="page-title" style="margin:0;font-size:1.06rem;word-break:break-word;flex:1;min-width:0">${escapeHtml(name)}</h1>
        <div class="player-actions">
          <button class="btn-icon" id="btn-player-prev" title="上一个">${ACTION_ICONS.prev}</button>
          <button class="btn-icon" id="btn-player-next" title="下一个">${ACTION_ICONS.next}</button>
          <button class="btn-icon btn-speed" id="btn-player-speed" title="倍速播放">1x</button>
          <button class="btn-icon" id="btn-player-pip" title="画中画（后台悬浮播放，快捷键 P）">${ACTION_ICONS.pip}</button>
          <button class="btn-icon" id="btn-player-loop" title="播放模式">${ACTION_ICONS.loop}</button>
          ${!isAudio && !isHls ? `<button class="btn-icon" id="btn-player-transcode" title="转码为 H.264 兼容版（存到本地 /data）">${ACTION_ICONS.transcode}</button>` : ''}
          <button class="btn-icon" id="btn-player-download" title="下载到设备">${ACTION_ICONS.download}</button>
        </div>
      </div>

      <div id="player-error-banner" class="player-error-banner hidden"></div>

      ${playerHtml}

      <div class="settings-card" style="margin-top:20px">
        ${infoRowsHtml}
      </div>
    `;

    document.getElementById('btn-player-back').onclick = () => {
      window.location.hash = backHash;
    };
    document.getElementById('btn-player-download').onclick = async () => {
      const dlUrl = isRemote
        ? await API.getRemoteStreamUrl(remoteName, filePath, { download: true })
        : await API.getStreamUrl(filePath, { download: true });
      triggerBrowserDownload(dlUrl, name);
    };
    const tcBtn = document.getElementById('btn-player-transcode');
    if (tcBtn) {
      tcBtn.onclick = () => startVideoTranscode({ isRemote, remoteName, filePath, name });
    }

    const isSameFile = (_currentPlayingPath === targetPlayPath);
    const mediaEl = isSameFile ? getOrCreatePlayer(isAudio) : recreatePlayer(isAudio);
    mediaEl.id = isRemote ? 'net-media' : 'video-player';

    const placeholder = document.getElementById('media-placeholder');
    if (placeholder) placeholder.appendChild(mediaEl);

    _currentPlayingMeta = {
      hash: isRemote
        ? '#netplay/' + encodeURIComponent(remoteName) + '/' + encodeURIComponent(filePath)
        : '#player/' + encodeURIComponent(filePath),
      name,
      isAudio,
    };

    wireSpeedButton('btn-player-speed', mediaEl);
    wirePipButton('btn-player-pip', isAudio ? null : mediaEl);
    wirePlayerShortcuts(mediaEl, isAudio, 'btn-player-pip');
    wirePlayControls({
      mediaEl,
      isRemote,
      remoteName,
      filePath,
      btnPrevId: 'btn-player-prev',
      btnNextId: 'btn-player-next',
      btnModeId: 'btn-player-loop',
      isHls,
    });

    if (isSameFile) {
      if (mediaEl._checkVideoDimensions) mediaEl._checkVideoDimensions();
      updateMiniPlayer();
      return;
    }

    _currentPlayingPath = targetPlayPath;
    mediaEl._retryCount = 0;
    mediaEl._unsupportedVideoTrack = false;
    hidePlayerError();

    const streamUrl = isRemote
      ? await API.getRemoteStreamUrl(remoteName, filePath)
      : await API.getStreamUrl(filePath);
    mediaEl._mfUrlAt = Date.now();

    if (isHls) {
      await loadHls();
      if (typeof Hls !== 'undefined' && Hls.isSupported()) {
        hlsInstance = new Hls({
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          maxBufferSize: 30 * 1000 * 1000,
          maxBufferHole: 0.5,
          startFragPrefetch: true,
        });
        hlsInstance.loadSource(streamUrl);
        hlsInstance.attachMedia(mediaEl);
        hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
          mediaEl.play().catch(() => {});
        });
      } else if (mediaEl.canPlayType('application/vnd.apple.mpegurl')) {
        mediaEl.src = streamUrl;
      }
    } else {
      mediaEl.src = streamUrl;
      mediaEl.play().catch(() => {});
    }
    updateMiniPlayer();
  }

  function renderPlayer(filePath) {
    const parentDir = filePath.split('/').slice(0, -1).join('/');
    return renderPlayerView({
      isRemote: false,
      filePath,
      targetPlayPath: filePath,
      backHash: '#files/' + encodeURIComponent(parentDir),
      infoRowsHtml: `<div class="settings-row"><span class="settings-label">文件路径</span><span class="settings-value">${escapeHtml(filePath)}</span></div>`,
    });
  }

  /* ══════════════════════════════════════════════════════
     Netdisk (cloud browser)
     ══════════════════════════════════════════════════════ */

  function netEmpty(iconHtml, title, desc) {
    return `<div class="empty-state"><div class="empty-state-icon">${iconHtml}</div>
      <div class="empty-state-title">${escapeHtml(title)}</div>
      ${desc ? `<div class="empty-state-desc">${escapeHtml(desc)}</div>` : ''}</div>`;
  }

  function netSkeleton() {
    return `<div class="skeleton-list">${Array.from({ length: 6 }).map(() => '<div class="skeleton-row"></div>').join('')}</div>`;
  }

  const FT_ICONS = {
    folder: SVG('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    video: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>'),
    audio: SVG('<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>'),
    image: SVG('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
    archive: SVG('<path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M10 12h4"/>'),
    doc: SVG('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/>'),
    file: SVG('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>'),
    cloud: SVG('<path d="M17.5 19a4.5 4.5 0 0 0 .5-8.96A6 6 0 0 0 6.4 9 4.5 4.5 0 0 0 7 18h10.5Z"/>'),
    list: SVG('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
    grid: SVG('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  };

  function ftType(name, isDir) {
    if (isDir) return 'folder';
    const e = getExtension(name);
    if (VIDEO_EXTS.has(e)) return 'video';
    if (AUDIO_EXTS.has(e)) return 'audio';
    if (IMAGE_EXTS.has(e)) return 'image';
    if (ARCHIVE_EXTS.has(e)) return 'archive';
    if (DOC_EXTS.has(e)) return 'doc';
    return 'file';
  }

  function ftIcon(name, isDir) {
    const t = ftType(name, isDir);
    return `<span class="ftype ftype-${t}">${FT_ICONS[t]}</span>`;
  }

  function providerLabel(t) {
    return ({ onedrive: 'OneDrive', drive: 'Google Drive', dropbox: 'Dropbox', s3: 'S3', b2: 'Backblaze', webdav: 'WebDAV', ftp: 'FTP', sftp: 'SFTP', mega: 'MEGA' })[t] || (t || '');
  }

  function remoteCardHtml(info) {
    let cap = '';
    if (info.total) {
      const pct = Math.min(100, Math.round((Number(info.used || 0) / Number(info.total)) * 100));
      cap = `<div class="remote-cap"><div class="remote-cap-bar"><div class="remote-cap-fill" style="width:${pct}%"></div></div>
        <div class="remote-cap-text">${formatBytes(info.used)} / ${formatBytes(info.total)}</div></div>`;
    }
    const label = providerLabel(info.type);
    return `<button class="remote-card" data-remote="${escapeHtml(info.name)}">
      <span class="remote-card-icon ftype-cloud">${FT_ICONS.cloud}</span>
      <span class="remote-card-name">${escapeHtml(info.name)}</span>
      ${label ? `<span class="remote-card-type">${escapeHtml(label)}</span>` : ''}
      ${cap}
    </button>`;
  }

  function netList(items, remote) {
    const rows = items.map((f) => {
      const nameStr = escapeHtml(f.name);
      const pathStr = escapeHtml(f.path);
      const thumbUrl = buildThumbUrl(true, remote, f);
      const coverCell = renderCoverThumbHtml(thumbUrl, nameStr, ftIcon(f.name, f.isDir), false, true);
      return `
      <tr class="file-row" data-nd-open data-path="${pathStr}" data-isdir="${f.isDir}" data-name="${nameStr}">
        <td class="text-center">${coverCell}</td>
        <td class="file-name-cell" title="${nameStr}"><span class="fname">${nameStr}</span></td>
        <td class="text-muted col-size">${f.isDir ? '--' : formatBytes(f.size)}</td>
        <td class="text-muted col-date">${f.modified ? formatDate(f.modified) : '--'}</td>
        <td onclick="event.stopPropagation()">
          <div class="file-actions-inline">
            ${!f.isDir ? `<button class="btn-icon" title="下载到设备" data-nd-dl data-path="${pathStr}" data-name="${nameStr}">${ACTION_ICONS.download}</button>` : ''}
            <button class="btn-icon" title="重命名" data-nd-rename data-path="${pathStr}" data-isdir="${f.isDir}" data-name="${nameStr}">${ACTION_ICONS.move}</button>
            <button class="btn-icon" title="更多操作" data-nd-more data-path="${pathStr}" data-isdir="${f.isDir}" data-name="${nameStr}">⋯</button>
          </div>
          <button class="btn-icon file-more" title="操作" data-nd-more data-path="${pathStr}" data-isdir="${f.isDir}" data-name="${nameStr}">⋯</button>
        </td>
      </tr>`;
    }).join('');
    return `<div class="table-wrap"><table class="file-table">
      <thead><tr><th width="58"></th><th>名称</th><th width="110">大小</th><th width="160" class="col-date">修改时间</th><th width="124" class="col-actions">操作</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function netGrid(items, remote) {
    return `<div class="net-grid">${items.map((f) => {
      const nameStr = escapeHtml(f.name);
      const isVid = VIDEO_EXTS.has(getExtension(f.name));
      const thumbUrl = buildThumbUrl(true, remote, f);
      const cover = renderCoverThumbHtml(thumbUrl, nameStr, ftIcon(f.name, f.isDir), isVid, false);
      return `
      <div class="net-cell" data-nd-open data-path="${escapeHtml(f.path)}" data-isdir="${f.isDir}" data-name="${nameStr}">
        <button class="net-cell-more" data-nd-more data-path="${escapeHtml(f.path)}" data-isdir="${f.isDir}" data-name="${nameStr}">⋯</button>
        <div class="grid-thumb-container net-thumb-container">${cover}</div>
        <div class="net-cell-name" title="${nameStr}">${nameStr}</div>
        <div class="net-cell-size">${f.isDir ? '文件夹' : formatBytes(f.size)}</div>
      </div>`;
    }).join('')}</div>`;
  }

  function openLightbox(url, name) {
    let lb = document.getElementById('lightbox');
    if (!lb) { lb = document.createElement('div'); lb.id = 'lightbox'; lb.className = 'lightbox'; document.body.appendChild(lb); }
    lb.innerHTML = `<div class="lightbox-bar"><span class="truncate">${escapeHtml(name)}</span><button class="lightbox-close">✕</button></div><img class="lightbox-img" src="${url}" alt="">`;
    lb.classList.add('show');
    const close = () => lb.classList.remove('show');
    lb.querySelector('.lightbox-close').onclick = close;
    lb.onclick = (e) => { if (e.target === lb) close(); };
  }

  function netMkdirModal(remote, relPath, refresh) {
    showModal('新建文件夹',
      `<div class="form-group" style="margin-bottom:0"><label class="form-label">文件夹名称</label>
        <input type="text" id="nd-folder" class="form-input" placeholder="输入文件夹名称" autofocus></div>`,
      `<button class="btn-secondary" onclick="window._hideModal()">取消</button><button class="btn-primary" id="nd-mk-ok">创建</button>`);
    const submitMkdir = async () => {
      const name = document.getElementById('nd-folder').value.trim();
      if (!name) { showToast('请输入名称', 'warning'); return; }
      try {
        await API.mkdirRemote(remote, relPath ? relPath + '/' + name : name);
        showToast('文件夹已创建', 'success');
        hideModal();
        refresh && refresh();
      } catch (e) { showToast('创建失败: ' + e.message, 'error'); }
    };
    document.getElementById('nd-mk-ok').onclick = submitMkdir;
    document.getElementById('nd-folder').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitMkdir();
    });
  }

  function netRenameModal(remote, f, refresh) {
    const label = f.isDir ? '重命名云端文件夹' : '重命名云端文件';
    showModal(label,
      `<div class="form-group" style="margin-bottom:0">
        <label class="form-label" for="nd-rename-input">新名称</label>
        <input type="text" id="nd-rename-input" class="form-input" value="${escapeHtml(f.name)}" autofocus>
        <p class="form-hint">将在 ${escapeHtml(remote)} 云端直接重命名，无需重新上传（按回车确认）</p>
      </div>`,
      `<button class="btn-secondary" onclick="window._hideModal()">取消</button><button class="btn-primary" id="nd-rename-ok">确认修改</button>`);
    const input = document.getElementById('nd-rename-input');
    const okBtn = document.getElementById('nd-rename-ok');
    focusRenameInput(input, f.isDir);
    const submitRename = async () => {
      const newName = input.value.trim();
      if (!newName) { showToast('请输入新名称', 'warning'); return; }
      if (newName === '.' || newName === '..' || /[\\/]/.test(newName)) {
        showToast('名称不能包含 / 或 \\', 'warning');
        return;
      }
      if (newName === f.name) { showToast('名称未发生改变', 'info'); return; }
      okBtn.disabled = true;
      okBtn.textContent = '修改中...';
      try {
        await API.renameRemote(remote, f.path, newName, f.isDir);
        showToast('重命名成功', 'success');
        hideModal();
        refresh && refresh();
      } catch (e) {
        okBtn.disabled = false;
        okBtn.textContent = '确认修改';
        showToast('重命名失败: ' + e.message, 'error');
      }
    };
    okBtn.onclick = submitRename;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitRename();
    });
  }

  function cloudActionsMenu(remote, f, refresh) {
    const items = [
      { a: 'download-local', icon: ACTION_ICONS.download, t: '下载到服务器 (/data)' },
      ...(f.isDir ? [] : [{ a: 'download', icon: ACTION_ICONS.arrowDown, t: '下载到浏览器' }, { a: 'link', icon: ACTION_ICONS.link, t: '复制直链' }]),
      ...(!f.isDir && isVideoFile(f.name) ? [{ a: 'transcode', icon: ACTION_ICONS.transcode, t: '转码为 H.264（存到本地 /data）' }] : []),
      { a: 'rename', icon: ACTION_ICONS.move, t: '重命名' },
      { a: 'delete', icon: ACTION_ICONS.delete, t: '删除云端文件', danger: true },
    ];
    showModal(f.name,
      `<div class="action-menu">${items.map((i) => `<button class="action-menu-item${i.danger ? ' danger' : ''}" data-act="${i.a}">${i.icon}<span>${i.t}</span></button>`).join('')}</div>`, '');
    document.querySelectorAll('.action-menu-item').forEach((b) => {
      b.onclick = async () => {
        const act = b.dataset.act;
        hideModal();
        if (act === 'download-local') {
          try {
            const res = await API.downloadFromRemote(remote, f.path);
            showToast(`已开始将「${f.name}」下载到本地服务器`, 'success');
            trackUpload(res.jobid, f.name, remote, true);
          } catch (e) {
            showToast('开始下载失败: ' + e.message, 'error');
          }
        } else if (act === 'download') {
          const url = await API.getRemoteStreamUrl(remote, f.path, { download: true });
          triggerBrowserDownload(url, f.name);
        } else if (act === 'link') {
          const abs = location.origin + (await API.getRemoteStreamUrl(remote, f.path));
          try { await navigator.clipboard.writeText(abs); showToast('直链已复制（24 小时内有效）', 'success'); }
          catch { showModal('直链', `<input class="form-input" value="${escapeHtml(abs)}" onclick="this.select()" readonly>`, `<button class="btn-secondary" onclick="window._hideModal()">关闭</button>`); }
        } else if (act === 'rename') {
          netRenameModal(remote, f, refresh);
        } else if (act === 'transcode') {
          startVideoTranscode({ isRemote: true, remoteName: remote, filePath: f.path, name: f.name });
        } else if (act === 'delete') {
          showModal('删除云端文件',
            `<p style="color:var(--text-secondary);font-size:0.9rem">确定从网盘删除 <strong style="color:var(--text-primary)">${escapeHtml(f.name)}</strong> 吗？<br><span class="text-danger text-xs">云端文件将被删除，不可恢复。</span></p>`,
            `<button class="btn-secondary" onclick="window._hideModal()">取消</button><button class="btn-danger" id="nd-del-ok">删除</button>`);
          document.getElementById('nd-del-ok').onclick = async () => {
            try { await API.deleteRemote(remote, f.path, f.isDir); hideModal(); showToast('已删除', 'success'); refresh && refresh(); }
            catch (e) { showToast('删除失败: ' + e.message, 'error'); }
          };
        }
      };
    });
  }

  async function renderNetdisk(param, force = false) {
    const main = document.getElementById('main-content');
    const slash = param.indexOf('/');
    const remote = slash === -1 ? param : param.slice(0, slash);
    const relPath = slash === -1 ? '' : decodeURIComponent(param.slice(slash + 1));

    const needsFetch = force || param !== _lastNetdiskParam || !_lastNetdiskData || !document.getElementById('netdisk-content');
    if (needsFetch) {
      main.innerHTML = `
        <div class="page-header">
          <div class="page-title-wrap">
            <div class="page-title-icon">${ACTION_ICONS.cloud}</div>
            <div>
              <h1 class="page-title">网盘空间</h1>
              <p class="page-subtitle">通过 rclone 连接并浏览 OneDrive / Google Drive 等云端存储</p>
            </div>
          </div>
        </div>
        <div id="netdisk-content">${netSkeleton()}</div>`;
    }
    const content = document.getElementById('netdisk-content');

    let names = _lastNetdiskRemotes;
    if (force || !names) {
      try {
        names = ((await API.listRemotes()).remotes) || [];
        _lastNetdiskRemotes = names;
      } catch (err) {
        content.innerHTML = netEmpty(ACTION_ICONS.xCircle, '加载失败', err.message);
        return;
      }
    }
    if (!names.length) {
      content.innerHTML = netEmpty(ACTION_ICONS.cloud, '尚未连接网盘', '请先在服务器运行 rclone config 连接 OneDrive / Google Drive，然后重启 rclone-rcd 服务');
      return;
    }

    if (!remote || !names.includes(remote)) {
      let infos = names.map((n) => ({ name: n, type: '', total: null, used: null }));
      try { const r = await API.remotesInfo(); if (r && r.remotes && r.remotes.length) infos = r.remotes; } catch {}
      content.innerHTML = `<div class="remote-grid">${infos.map(remoteCardHtml).join('')}</div>`;
      content.querySelectorAll('.remote-card').forEach((b) => {
        b.onclick = () => { window.location.hash = '#netdisk/' + encodeURIComponent(b.dataset.remote); };
      });
      return;
    }

    let data = _lastNetdiskData;
    if (needsFetch) {
      try {
        data = await API.browseRemote(remote, relPath);
        _lastNetdiskParam = param;
        _lastNetdiskData = data;
      } catch (err) {
        content.innerHTML = netEmpty(ACTION_ICONS.xCircle, '无法读取该网盘目录', err.message);
        return;
      }
    }

    const view = localStorage.getItem('mf_netview') === 'grid' ? 'grid' : 'list';
    const refresh = () => renderNetdisk(param, true);

    const segs = relPath ? relPath.split('/') : [];
    let acc = '';
    const crumbs = [`<span class="breadcrumb-item" data-go="">${ACTION_ICONS.cloud}<span>${escapeHtml(remote)}</span></span>`];
    segs.forEach((s, i) => {
      acc = acc ? acc + '/' + s : s;
      crumbs.push('<span class="breadcrumb-sep">/</span>');
      crumbs.push(i === segs.length - 1
        ? `<span class="breadcrumb-item current">${escapeHtml(s)}</span>`
        : `<span class="breadcrumb-item" data-go="${escapeHtml(acc)}">${escapeHtml(s)}</span>`);
    });

    content.innerHTML = `
      <div class="file-toolbar netdisk-toolbar">
        <div class="toolbar-group">
          <select id="netdisk-remote" class="form-select">${names.map((n) => `<option value="${escapeHtml(n)}"${n === remote ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select>
          <button class="btn-secondary btn-sm" id="nd-mkdir">${ACTION_ICONS.folderPlus} 新建文件夹</button>
          <button class="btn-icon" id="nd-refresh" title="刷新">${ACTION_ICONS.refresh}</button>
        </div>
        <div class="toolbar-right">
          <div class="view-toggle">
            <button class="vt-btn ${view === 'list' ? 'active' : ''}" data-view="list" title="列表视图">${FT_ICONS.list}</button>
            <button class="vt-btn ${view === 'grid' ? 'active' : ''}" data-view="grid" title="网格视图">${FT_ICONS.grid}</button>
          </div>
        </div>
      </div>
      <div class="breadcrumb" id="netdisk-breadcrumb">${crumbs.join('')}</div>
      ${data.items.length ? (view === 'grid' ? netGrid(data.items, remote) : netList(data.items, remote)) : netEmpty(ACTION_ICONS.folder, '空文件夹', '此目录下暂无文件')}`;

    document.getElementById('netdisk-remote').onchange = (e) => { window.location.hash = '#netdisk/' + encodeURIComponent(e.target.value); };
    document.getElementById('nd-mkdir').onclick = () => netMkdirModal(remote, relPath, refresh);
    document.getElementById('nd-refresh').onclick = refresh;
    content.querySelectorAll('.vt-btn').forEach((b) => { b.onclick = () => { localStorage.setItem('mf_netview', b.dataset.view); renderNetdisk(param); }; });
    content.querySelectorAll('#netdisk-breadcrumb .breadcrumb-item[data-go]').forEach((el) => {
      el.onclick = () => { const go = el.getAttribute('data-go'); window.location.hash = '#netdisk/' + encodeURIComponent(remote) + (go ? '/' + encodeURIComponent(go) : ''); };
    });

    const openItem = async (p, isDir, name) => {
      if (isDir) { window.location.hash = '#netdisk/' + encodeURIComponent(remote) + '/' + encodeURIComponent(p); return; }
      if (isVideoFile(name) || isAudioFile(name)) { window.location.hash = '#netplay/' + encodeURIComponent(remote) + '/' + encodeURIComponent(p); return; }
      if (IMAGE_EXTS.has(getExtension(name))) { openLightbox(await API.getRemoteStreamUrl(remote, p), name); return; }
      const w = window.open('', '_blank');
      const url = await API.getRemoteStreamUrl(remote, p);
      if (w) w.location = url; else window.location = url;
    };
    content.querySelectorAll('[data-nd-open]').forEach((el) => {
      el.onclick = () => openItem(el.dataset.path, el.dataset.isdir === 'true', el.dataset.name);
    });
    content.querySelectorAll('[data-nd-dl]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const url = await API.getRemoteStreamUrl(remote, btn.dataset.path, { download: true });
        triggerBrowserDownload(url, btn.dataset.name);
      };
    });
    content.querySelectorAll('[data-nd-rename]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        netRenameModal(remote, { path: btn.dataset.path, name: btn.dataset.name, isDir: btn.dataset.isdir === 'true' }, refresh);
      };
    });
    content.querySelectorAll('[data-nd-more]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        cloudActionsMenu(remote, { path: btn.dataset.path, name: btn.dataset.name, isDir: btn.dataset.isdir === 'true' }, refresh);
      };
    });
  }

  function renderNetMediaPlayer(param) {
    const slash = param.indexOf('/');
    const remote = slash === -1 ? param : param.slice(0, slash);
    const filePath = slash === -1 ? '' : decodeURIComponent(param.slice(slash + 1));
    const parent = filePath.split('/').slice(0, -1).join('/');
    return renderPlayerView({
      isRemote: true,
      remoteName: remote,
      filePath,
      targetPlayPath: 'netplay/' + param,
      backHash: '#netdisk/' + encodeURIComponent(remote) + (parent ? '/' + encodeURIComponent(parent) : ''),
      infoRowsHtml: `<div class="settings-row"><span class="settings-label">网盘</span><span class="settings-value">${escapeHtml(remote)}</span></div>
        <div class="settings-row"><span class="settings-label">路径</span><span class="settings-value">${escapeHtml(filePath)}</span></div>`,
    });
  }

  /* ══════════════════════════════════════════════════════
     RSS Subscriptions
     ══════════════════════════════════════════════════════ */

  async function refreshRss() {
    const box = document.getElementById('rss-list');
    if (!box) return;
    let subs = [];
    try {
      const r = await API.listRss();
      subs = (r && r.subs) || [];
    } catch (e) {
      box.innerHTML = netEmpty(ACTION_ICONS.xCircle, '加载失败', e.message);
      return;
    }
    if (!subs.length) {
      box.innerHTML = netEmpty(ACTION_ICONS.rss, '暂无订阅', '点击右上角「添加订阅」填入 RSS 链接');
      return;
    }
    box.innerHTML = subs.map((s) => `
      <div class="settings-card" style="margin-bottom:12px">
        <div class="flex flex-between items-center gap-12" style="flex-wrap:wrap">
          <div style="min-width:0;flex:1">
            <div class="font-semibold" style="word-break:break-all">${escapeHtml(s.name)} ${s.enabled ? '' : '<span class="badge badge-paused">已暂停</span>'}</div>
            <div class="text-muted text-xs" style="word-break:break-all;margin-top:4px">${escapeHtml(s.url)}</div>
            <div class="text-muted text-xs" style="margin-top:4px">
              过滤: ${s.filter ? escapeHtml(s.filter) : '全部'} ·
              ${s.lastCheck ? '上次检查: ' + formatDate(s.lastCheck) : '未检查'}
              ${s.lastError ? ' · <span class="text-danger">' + escapeHtml(s.lastError) + '</span>' : ''}
            </div>
          </div>
          <div class="flex gap-6" style="flex-shrink:0">
            <button class="btn-icon" title="立即检查" data-rss="check" data-id="${s.id}">${ACTION_ICONS.refresh}</button>
            <button class="btn-icon" title="${s.enabled ? '暂停' : '启用'}" data-rss="toggle" data-id="${s.id}">${s.enabled ? ACTION_ICONS.pause : ACTION_ICONS.play}</button>
            <button class="btn-icon danger" title="删除" data-rss="delete" data-id="${s.id}" data-name="${escapeHtml(s.name)}">${ACTION_ICONS.delete}</button>
          </div>
        </div>
      </div>`).join('');

    box.querySelectorAll('[data-rss]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const act = btn.dataset.rss;
        try {
          if (act === 'check') {
            showToast('检查中…', 'info');
            const r = await API.checkRss(id);
            showToast(r.added ? `新增 ${r.added} 个下载` : '没有新内容', 'success');
          } else if (act === 'toggle') {
            await API.toggleRss(id);
          } else if (act === 'delete') {
            const nm = btn.dataset.name || '该订阅';
            showModal('删除订阅',
              `<p style="color:var(--text-secondary);font-size:0.9rem">确定删除订阅 <strong style="color:var(--text-primary)">${escapeHtml(nm)}</strong> 吗？</p>`,
              `<button class="btn-secondary" onclick="window._hideModal()">取消</button><button class="btn-danger" id="rss-del-ok">删除</button>`);
            document.getElementById('rss-del-ok').onclick = async () => {
              try { await API.deleteRss(id); hideModal(); showToast('已删除', 'success'); refreshRss(); }
              catch (e) { showToast('删除失败: ' + e.message, 'error'); }
            };
            return;
          }
          refreshRss();
        } catch (e) {
          showToast('操作失败: ' + e.message, 'error');
        }
      };
    });
  }

  function rssAddModal() {
    const body = `
      <div class="form-group"><label class="form-label">名称</label>
        <input type="text" id="rss-name" class="form-input" placeholder="例如 某追番源"></div>
      <div class="form-group"><label class="form-label">RSS 链接</label>
        <input type="text" id="rss-url" class="form-input" placeholder="https://..."></div>
      <div class="form-group" style="margin-bottom:0"><label class="form-label">过滤词（可选，关键词或正则）</label>
        <input type="text" id="rss-filter" class="form-input" placeholder="留空=全部，如 1080p 或 第.*集">
        <p class="form-hint">仅标题匹配的新条目会自动下载。添加时以当前内容为基线，只对之后的新条目生效。</p></div>`;
    const footer = `<button class="btn-secondary" onclick="window._hideModal()">取消</button><button class="btn-primary" id="rss-save">添加</button>`;
    showModal('添加 RSS 订阅', body, footer);
    document.getElementById('rss-save').onclick = async () => {
      const url = document.getElementById('rss-url').value.trim();
      if (!url) { showToast('请填写 RSS 链接', 'warning'); return; }
      try {
        await API.addRss(document.getElementById('rss-name').value.trim(), url, document.getElementById('rss-filter').value.trim());
        showToast('订阅已添加', 'success');
        hideModal();
        refreshRss();
      } catch (e) {
        showToast('添加失败: ' + e.message, 'error');
      }
    };
  }

  /* ══════════════════════════════════════════════════════
     About & Settings Pages
     ══════════════════════════════════════════════════════ */

  function renderAbout() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-wrap">
          <div class="page-title-icon">${ACTION_ICONS.info}</div>
          <div>
            <h1 class="page-title">关于平台</h1>
            <p class="page-subtitle">系统运行状态、核心引擎与平台简介</p>
          </div>
        </div>
      </div>

      <div class="settings-grid">
        <div class="settings-section">
          <h2 class="settings-section-title">${ACTION_ICONS.activity}<span>系统运行信息</span></h2>
          <div class="settings-card" id="system-info">
            <div class="settings-row"><span class="settings-label">运行平台</span><span class="settings-value" id="info-platform">加载中…</span></div>
            <div class="settings-row"><span class="settings-label">Node 环境</span><span class="settings-value" id="info-node">加载中…</span></div>
            <div class="settings-row"><span class="settings-label">aria2 引擎</span><span class="settings-value" id="info-aria2">加载中…</span></div>
            <div class="settings-row"><span class="settings-label">服务状态</span><span class="settings-value text-success" id="info-status">运行中</span></div>
            <div class="settings-row"><span class="settings-label">运行时长</span><span class="settings-value" id="info-uptime">加载中…</span></div>
            <div class="settings-row"><span class="settings-label">当前版本</span><span class="settings-value" id="info-version">加载中…</span></div>
          </div>
        </div>

        <div class="settings-section">
          <h2 class="settings-section-title">${ACTION_ICONS.info}<span>MagnetFlow Studio</span></h2>
          <div class="settings-card about-card">
            <div class="about-head">
              <img class="about-logo" src="/img/logo.svg?v=2.0" alt="MagnetFlow">
              <div class="about-titles">
                <div class="about-name">MagnetFlow</div>
                <div class="about-tagline">自托管磁力下载 · 在线串流 · 文件管理</div>
              </div>
              <span class="about-version" id="about-version">v3.0.0</span>
            </div>
            <p class="about-desc">轻量、高性能的自托管媒体与下载控制台：支持 aria2 / Transmission 双引擎、在线 HLS/Range 视频串流、本地与 rclone 云盘文件管理，以及 RSS 自动追新与完成通知。</p>
            <div class="about-features">
              <span class="about-chip">${ACTION_ICONS.download} 磁力 / 种子</span>
              <span class="about-chip">${ACTION_ICONS.play} 在线串流</span>
              <span class="about-chip">${ACTION_ICONS.folder} 文件管理</span>
              <span class="about-chip">${ACTION_ICONS.cloud} 网盘同步</span>
              <span class="about-chip">${ACTION_ICONS.rss} RSS 订阅</span>
              <span class="about-chip">${ACTION_ICONS.clear} 自动清理</span>
            </div>
            <div class="about-footer">
              <span>Powered by Node.js · Express · aria2 · Transmission · rclone</span>
              <span>© 2026 MagnetFlow · MIT License</span>
            </div>
          </div>
        </div>
      </div>
    `;
    loadSystemInfo();
  }

  async function renderSettings() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-wrap">
          <div class="page-title-icon">${ACTION_ICONS.sliders}</div>
          <div>
            <h1 class="page-title">系统设置</h1>
            <p class="page-subtitle">安全凭据、传输限速、自动云端同步与通知规则</p>
          </div>
        </div>
      </div>

      <div class="settings-grid">
        <div class="settings-section">
          <h2 class="settings-section-title">${ACTION_ICONS.shield}<span>安全设置</span></h2>
          <div class="settings-card">
            <form id="password-form">
              <div class="form-group">
                <label class="form-label" for="current-password">当前密码</label>
                <input type="password" id="current-password" class="form-input" placeholder="请输入当前密码" autocomplete="current-password" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="new-password">新密码</label>
                <input type="password" id="new-password" class="form-input" placeholder="至少 6 位字符" autocomplete="new-password" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="confirm-password">确认新密码</label>
                <input type="password" id="confirm-password" class="form-input" placeholder="请再次输入新密码" autocomplete="new-password" required>
              </div>
              <div class="form-actions">
                <button type="submit" class="btn-primary">保存修改</button>
              </div>
            </form>
          </div>
        </div>

        <div class="settings-section">
          <h2 class="settings-section-title">${ACTION_ICONS.bell}<span>完成通知</span></h2>
          <div class="settings-card">
            <form id="notify-form">
              <div class="form-group"><label class="form-label">Telegram Bot Token</label>
                <input type="text" id="nf-tg-token" class="form-input" placeholder="如 123456:ABC-DEF…"></div>
              <div class="form-group"><label class="form-label">Telegram Chat ID</label>
                <input type="text" id="nf-tg-chat" class="form-input" placeholder="你的 chat id"></div>
              <div class="form-group"><label class="form-label">Bark 推送地址</label>
                <input type="text" id="nf-bark" class="form-input" placeholder="https://api.day.app/yourkey"></div>
              <p class="form-hint">下载完成后自动推送消息；全部留空则关闭通知。</p>
              <div class="form-actions">
                <button type="submit" class="btn-primary">保存设置</button>
              </div>
            </form>
          </div>
        </div>

        <div class="settings-section">
          <h2 class="settings-section-title">${ACTION_ICONS.upload}<span>下载完成后自动上传到网盘</span></h2>
          <div class="settings-card">
            <form id="autoupload-form">
              <label class="settings-toggle"><input type="checkbox" id="au-enabled"><span>启用：下载完成后自动上传（本地文件保留）</span></label>
              <div class="form-group">
                <label class="form-label" for="au-remote">目标网盘</label>
                <select id="au-remote" class="form-select"></select>
              </div>
              <div class="form-group">
                <label class="form-label" for="au-dest">目标文件夹（留空＝根目录）</label>
                <input type="text" id="au-dest" class="form-input" placeholder="例如 downloads">
              </div>
              <div class="form-actions">
                <button type="submit" class="btn-primary">保存设置</button>
              </div>
            </form>
          </div>
        </div>

        <div class="settings-col">
          <div class="settings-section">
            <h2 class="settings-section-title">${ACTION_ICONS.sliders}<span>传输限速</span></h2>
            <div class="settings-card">
              <form id="aria2-form">
                <div class="form-group">
                  <label class="form-label" for="ul-limit">全局上传速度限制</label>
                  <input type="text" id="ul-limit" class="form-input" placeholder="留空或 0 = 不限；例如 1M、500K">
                  <p class="form-hint">限制对外上传带宽。建议保留少量上传（如 1M），避免 BT 协议下被对端节点限速。</p>
                </div>
                <div class="form-actions">
                  <button type="submit" class="btn-primary">保存设置</button>
                </div>
              </form>
            </div>
          </div>

          <div class="settings-section">
            <h2 class="settings-section-title">${ACTION_ICONS.cloud}<span>手动上传默认网盘</span></h2>
            <div class="settings-card">
              <form id="defremote-form">
                <div class="form-group">
                  <label class="form-label" for="def-remote">默认网盘</label>
                  <select id="def-remote" class="form-select"></select>
                  <p class="form-hint">「文件管理 → 上传到网盘」弹窗将自动预选此网盘（仍可临时更换）。</p>
                </div>
                <div class="form-actions">
                  <button type="submit" class="btn-primary">保存设置</button>
                </div>
              </form>
            </div>
          </div>
        </div>

        <div class="settings-section settings-section-full">
          <h2 class="settings-section-title" style="justify-content:space-between">
            <span class="flex items-center gap-8">${ACTION_ICONS.rss}<span>RSS 自动追新订阅</span></span>
            <button class="btn-primary btn-sm" id="rss-add-btn">${ACTION_ICONS.add} 添加订阅</button>
          </h2>
          <p class="text-muted text-xs" style="margin:-2px 0 12px">每 15 分钟自动检查；标题匹配「过滤词」（关键词或正则，留空＝全部）的新条目自动加入下载。</p>
          <div id="rss-list">${netSkeleton()}</div>
        </div>
      </div>
    `;

    document.getElementById('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPwd = document.getElementById('current-password').value;
      const newPwd = document.getElementById('new-password').value;
      const confirmPwd = document.getElementById('confirm-password').value;

      if (!currentPwd || !newPwd || !confirmPwd) {
        showToast('请填写所有字段', 'warning');
        return;
      }
      if (newPwd !== confirmPwd) {
        showToast('两次输入的新密码不一致', 'warning');
        return;
      }
      if (newPwd.length < 6) {
        showToast('新密码长度至少 6 位', 'warning');
        return;
      }

      try {
        await API.changePassword(currentPwd, newPwd);
        document.getElementById('password-form').reset();
        showToast('密码修改成功，请用新密码重新登录', 'success');
        setTimeout(() => API.logout(), 1500);
      } catch (err) {
        showToast('密码修改失败: ' + err.message, 'error');
      }
    });

    let cfg = {};
    try { cfg = await API.getSettings(); } catch (e) {}
    let remotes = [];
    try { const r = await API.listRemotes(); remotes = (r && r.remotes) || []; } catch (e) {}

    const au = (cfg && cfg.autoUpload) || {};
    const auRemote = document.getElementById('au-remote');
    auRemote.innerHTML = '<option value="">（选择网盘）</option>' +
      remotes.map((r) => `<option value="${escapeHtml(r)}"${r === au.remote ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('');
    document.getElementById('au-enabled').checked = !!au.enabled;
    document.getElementById('au-dest').value = au.dest || '';

    document.getElementById('autoupload-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const enabled = document.getElementById('au-enabled').checked;
      const remote = auRemote.value;
      const dest = document.getElementById('au-dest').value.trim();
      if (enabled && !remote) { showToast('请选择目标网盘', 'warning'); return; }
      try {
        await API.saveSettings({ autoUpload: { enabled, remote, dest } });
        showToast('自动上传设置已保存', 'success');
      } catch (err) { showToast('保存失败: ' + err.message, 'error'); }
    });

    const defRemote = document.getElementById('def-remote');
    defRemote.innerHTML = '<option value="">（不预选）</option>' +
      remotes.map((r) => `<option value="${escapeHtml(r)}"${r === cfg.defaultRemote ? ' selected' : ''}>${escapeHtml(r)}</option>`).join('');
    document.getElementById('defremote-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await API.saveSettings({ defaultRemote: defRemote.value });
        showToast('默认网盘已保存', 'success');
      } catch (err) { showToast('保存失败: ' + err.message, 'error'); }
    });

    const nf = (cfg && cfg.notify) || {};
    document.getElementById('nf-tg-token').value = nf.telegramToken || '';
    document.getElementById('nf-tg-chat').value = nf.telegramChat || '';
    document.getElementById('nf-bark').value = nf.barkUrl || '';
    document.getElementById('notify-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await API.saveSettings({ notify: {
          telegramToken: document.getElementById('nf-tg-token').value.trim(),
          telegramChat: document.getElementById('nf-tg-chat').value.trim(),
          barkUrl: document.getElementById('nf-bark').value.trim(),
        } });
        showToast('通知设置已保存', 'success');
      } catch (err) { showToast('保存失败: ' + err.message, 'error'); }
    });

    document.getElementById('rss-add-btn').onclick = rssAddModal;
    refreshRss();

    document.getElementById('ul-limit').value = (cfg.aria2 && cfg.aria2.maxUploadLimit) || '';
    document.getElementById('aria2-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = document.getElementById('ul-limit').value.trim();
      try { await API.saveSettings({ aria2: { maxUploadLimit: v } }); showToast('上传限速已保存', 'success'); }
      catch (err) { showToast('保存失败: ' + err.message, 'error'); }
    });
  }

  function formatUptime(sec) {
    sec = Number(sec) || 0;
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const parts = [];
    if (d) parts.push(d + ' 天');
    if (h) parts.push(h + ' 小时');
    if (m) parts.push(m + ' 分');
    if (!d && !h) parts.push(s + ' 秒');
    return parts.join(' ');
  }

  async function loadSystemInfo() {
    const el = (id) => document.getElementById(id);
    const set = (id, val) => { const e = el(id); if (e) e.textContent = val; };
    try {
      const res = await API.getSystemInfo();
      if (!res) return;
      set('info-platform', res.platform || '未知');
      set('info-node', res.node ? 'Node ' + res.node : '未知');
      set('info-uptime', formatUptime(res.uptime));
      set('info-version', 'v' + (res.version || '?'));
      set('about-version', 'v' + (res.version || '?'));

      const aria2El = el('info-aria2');
      if (aria2El) {
        if (res.aria2) {
          aria2El.textContent = 'v' + res.aria2;
          aria2El.className = 'settings-value text-success';
        } else {
          aria2El.textContent = '未连接';
          aria2El.className = 'settings-value text-danger';
        }
      }
    } catch (e) {
      set('info-platform', '加载失败');
    }
  }

  /* ══════════════════════════════════════════════════════
     WebSocket
     ══════════════════════════════════════════════════════ */

  function setWsStatus(state) {
    const box = document.getElementById('ws-status');
    if (!box) return;
    box.classList.remove('connected', 'offline');
    const label = box.querySelector('.ws-label');
    if (state === 'connected') {
      box.classList.add('connected');
      if (label) label.textContent = '实时同步已连接';
    } else if (state === 'offline') {
      box.classList.add('offline');
      if (label) label.textContent = '连接断开，重连中…';
    } else {
      if (label) label.textContent = '正在连接实时通道…';
    }
  }

  function connectWebSocket() {
    if (wsConnection && wsConnection.readyState <= 1) return;

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${location.host}/ws`;
    setWsStatus('connecting');

    try {
      wsConnection = new WebSocket(wsUrl);
    } catch (e) {
      setWsStatus('offline');
      scheduleWsReconnect();
      return;
    }

    wsConnection.onopen = () => {
      wsReconnectDelay = 1000;
      setWsStatus('connected');
      if (API.token) {
        wsConnection.send(JSON.stringify({ type: 'auth', token: API.token }));
      }
    };

    wsConnection.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleWsMessage(data);
      } catch (e) {}
    };

    wsConnection.onclose = () => {
      setWsStatus('offline');
      scheduleWsReconnect();
    };

    wsConnection.onerror = () => {};
  }

  function handleWsMessage(msg) {
    if (msg.type === 'downloads') {
      let active = [], waiting = [], stopped = [];
      if (msg.data) {
        if (Array.isArray(msg.data)) {
          active = msg.data;
        } else {
          active = msg.data.active || [];
          waiting = msg.data.waiting || [];
          stopped = msg.data.stopped || [];
        }
      } else if (msg.downloads && Array.isArray(msg.downloads)) {
        active = msg.downloads;
      }

      downloads = [...active, ...waiting, ...stopped];

      if (currentPage === 'dashboard') {
        if (!renderFrameId) {
          renderFrameId = requestAnimationFrame(() => {
            renderFrameId = null;
            if (currentPage === 'dashboard') {
              renderDownloadList();
              updateStats();
            }
          });
        }
      }
    }
  }

  function scheduleWsReconnect() {
    if (wsReconnectTimer) return;
    wsReconnectTimer = setTimeout(() => {
      wsReconnectTimer = null;
      wsReconnectDelay = Math.min(wsReconnectDelay * 1.5, 30000);
      connectWebSocket();
    }, wsReconnectDelay);
  }

  /* ══════════════════════════════════════════════════════
     Mobile Sidebar
     ══════════════════════════════════════════════════════ */

  function setupMobileSidebar() {
    const hamburger = document.getElementById('btn-hamburger');
    const overlay = document.getElementById('sidebar-overlay');

    if (hamburger) {
      hamburger.onclick = () => toggleMobileSidebar();
    }
    if (overlay) {
      overlay.onclick = () => closeMobileSidebar();
    }
  }

  function toggleMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    sidebar.classList.toggle('open');
    overlay.classList.toggle('show');
    overlay.classList.toggle('hidden');
  }

  function closeMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    sidebar.classList.remove('open');
    overlay.classList.remove('show');
    if (!overlay.classList.contains('hidden')) {
      overlay.classList.add('hidden');
    }
  }

  /* ══════════════════════════════════════════════════════
     Initialization
     ══════════════════════════════════════════════════════ */

  function init() {
    applyTheme(getTheme());

    ['btn-theme', 'btn-theme-mobile', 'btn-theme-login'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', toggleTheme);
    });

    window.addEventListener('hashchange', () => {
      navigate(window.location.hash);
    });

    document.getElementById('btn-logout').addEventListener('click', () => {
      destroyAllPlayers();
      API.logout();
    });

    setupMobileSidebar();
    checkAuth();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
