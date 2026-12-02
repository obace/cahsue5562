<div align="center">

<img src="public/img/logo.svg" width="96" height="96" alt="MagnetFlow logo">

# MagnetFlow

**自托管磁力下载 · 在线串流 · 封面预览 · 文件管理 · 云盘集成 一体平台**

![Node](https://img.shields.io/badge/Node-%E2%89%A518-3c873a?logo=node.js&logoColor=white)
![Platform](https://img.shields.io/badge/platform-Debian%20%7C%20Ubuntu-bf5af2)
![License](https://img.shields.io/badge/license-MIT-0ea5e9)

基于 Node.js + Express + aria2 / Transmission + rclone，重构 Studio Obsidian 深浅双主题玻璃界面，开箱即用。

</div>

---

## ✨ 核心特性与亮点

### 🎨 全新 UI 与交互体验
- **Studio Obsidian 深浅色双主题**：默认深邃极光玻璃工作台，支持侧边栏 / 移动端 / 登录页一键切换浅色模式并持久化保存。
- **宽屏居中自适应布局**：在 `≥1520px` 宽屏显示器下整体工作台自动居中对齐，移动端保持抽屉式导航与大触控热区。
- **统一矢量图标与等宽数字**：全站使用统一 SVG 线性图标，下载速度、进度百分比、容量与剩余时间（ETA）采用 `tabular-nums` 等宽排版。
- **下载工作台增强**：
  - 顶部新增**快速添加栏**（粘贴磁力链接 / HTTP(S) / InfoHash 回车即下）。
  - 新增**状态筛选标签**（全部 / 下载中 / 等待·暂停 / 已完成·出错）与「清理已完成记录」按钮（支持同时清理 aria2 与 Transmission 记录）。
  - 侧边栏实时显示 WebSocket 同步指示灯与存储空间占用条。
- **系统设置双栏对齐**：等高双栏卡片与自定义开关控件，配合统一底部右侧操作按钮。

### 🎬 播放、画中画、封面缩略图与下载增强
- **本地 & 网盘封面缩略图**（[lib/thumbs.js](lib/thumbs.js)）：
  - 本地文件管理与网盘空间（OneDrive / Google Drive 等）均支持图片与视频封面预览：网格视图升级为 **16:10 横版大封面卡片**，列表视图同步展示迷你封面。
  - 网盘缩略图基于 `rclone --rc-serve` 本地 HTTP Range + `ffmpeg` 抽帧，无需整文件下载；服务端限制最大 2 并发排队 + 原子写缓存，防止触发限流或内存打满。
- **画中画（PiP）与后台迷你控制条**：
  - 切换上下集时复用 `<video>` 节点，**已开启的画中画窗口可跨集无缝保持**。
  - 音视频自动互斥，避免同时出声；离开播放页后若处于后台听歌或视频画中画状态，底部自动显示悬浮**迷你控制条**（支持暂停/继续、快速返回播放页、停止关闭）。
- **真·浏览器下载 & 播放体验**：
  - 本地与网盘流媒体接口均支持 `?download=1`（返回标准 UTF-8 `Content-Disposition: attachment`），播放页顶部、文件管理行内及网盘菜单可直接触发下载保存。
  - 新增播放倍速切换（`0.75x`–`2x`）、键盘快捷键（`Space`/`K` 暂停、`←`/`→` 快退快进、`↑`/`↓` 音量、`F` 全屏、`P` 画中画）。
  - 修复 `Range` 后缀字节请求（`bytes=-N`）及连接断开时的流句柄/上游拉流清理，增加播放错误最多 2 次自动重试保护与不支持编码提示。

### 🔒 安全与运维加固
- **作用域令牌严格隔离**（[lib/auth.js](lib/auth.js)）：本地流（`stream`）、网盘流（`rstream`）、本地缩略图（`thumb`）和网盘缩略图（`rthumb`）令牌严格限定对应端点与单文件路径，普通 API 拒绝作用域令牌；会话 JWT 在所有流媒体接口同样校验 `tokenVersion`（改密立即失效）。
- **RSS SSRF 防护与写锁**（[lib/rss.js](lib/rss.js)）：订阅地址与解析出的 HTTP(S) 下载链接均经过 `validateDownloadUrl` 校验，拦截内网与云元数据地址；读写 `rss.json` 与 `settings.json` 增加互斥锁防止并发覆盖。
- **精准下载态追踪与备份**：改用完整相对路径精确标记「下载中」状态，阻止删除仍在下载的文件；WebSocket 广播改为全量比对不漏推；`disk-guard.py` 低磁盘时同时暂停 aria2 与 Transmission；`backup.sh` 纳入 `settings.json` 与 `rss.json` 备份。

---

## 🧩 核心功能一览

- **双引擎下载**：磁力链接 / `.torrent` 种子 / 纯 InfoHash / HTTP(S) 直链，支持 **aria2** 与 **Transmission** 双引擎切换、BT 多文件选下、删除未完成任务自动清理残留分片与空目录。
- **在线串流**：HTTP Range 拖动、HLS（`.m3u8`）播放、顺序/单片循环/列表循环、画中画、倍速与快捷键。
- **文件管理**：列表 / 16:10 封面网格双视图、目录搜索、新建文件夹、复制、移动/重命名、解压（`zip`/`rar`/`7z`/`tar` 等，带 zip-slip 校验）、删除。
- **网盘集成（rclone）**：支持 OneDrive / Google Drive 等网盘挂载浏览、封面预览、在线播放、云端直链复制、本地⇄云端双向传输。
- **自动化与通知**：每 15 分钟检查 RSS 关键词/正则订阅自动下载；支持 Telegram Bot / Bark 完成推送。

---

## 🚀 一键部署（Debian / Ubuntu）

在全新的 Debian / Ubuntu（`root`）服务器上运行，可通过 `DOWNLOAD_DIR` 指定独立大容量数据盘（如 `/data`）：

```bash
DOWNLOAD_DIR=/data bash <(curl -sL https://raw.githubusercontent.com/obace/cahsue5562/main/install.sh)
```

### 绑定域名 + 自动 HTTPS（Caddy）

先将域名 A 记录解析到服务器 IP，再携带 `DOMAIN` 变量执行安装：

```bash
DOMAIN=dl.example.com LE_EMAIL=you@example.com DOWNLOAD_DIR=/data bash <(curl -sL https://raw.githubusercontent.com/obace/cahsue5562/main/install.sh)
```

> 安装完成后会打印初始 `admin` 登录密码，请登录后立即在「系统设置」中修改。

### 一键升级

```bash
bash <(curl -sL https://raw.githubusercontent.com/obace/cahsue5562/main/update.sh)
```

---

## ☁️ 连接网盘（rclone）

无头服务器可通过 SSH 端口转发完成 OAuth 授权：

```bash
# 1. 本地终端建立隧道
ssh -L 53682:localhost:53682 root@<服务器IP>

# 2. 服务器运行 rclone 配置（OneDrive 选 onedrive / Google Drive 选 drive）
rclone config

# 3. 重启守护进程加载配置
systemctl restart rclone-rcd
```

---

## 🔧 环境变量（`.env`）

| 变量 | 说明 | 默认值 |
|---|---|---|
| `PORT` | HTTP 监听端口 | `3000` |
| `HOST` | 监听地址（反代时设 `127.0.0.1`） | `0.0.0.0` |
| `JWT_SECRET` | JWT 签名密钥（必填，≥16 位随机字符） | — |
| `DOWNLOAD_DIR` | 本地下载与文件管理根目录 | `<安装目录>/downloads` |
| `ARIA2_RPC_URL` / `ARIA2_SECRET` | aria2 RPC 地址与密钥 | `http://localhost:6800/jsonrpc` |
| `TRANSMISSION_RPC_URL` | Transmission RPC 地址 | `http://127.0.0.1:9091/transmission/rpc` |
| `RCLONE_RC_URL` | rclone rc 守护地址 | `http://127.0.0.1:5572` |
| `AUTO_CLEAR_COMPLETED` / `AUTO_CLEAR_DELAY_SEC` | 完成后自动清理记录 / 延迟秒数 | `true` / `15` |

---

## 📂 目录结构

```text
cahsue5562/
├── server.js            # Express + WebSocket 服务入口与轮询完成钩子
├── lib/                 # auth/config/engines/paths/thumbs/rss/settings/ssrf-guard/users-store 等
├── routes/              # auth/downloads/files/stream/remotes/rss/settings/system 路由
├── public/              # 原生 SPA 前端（index.html / css / js / svg 图标）
├── scripts/             # disk-guard.py / update-trackers.py / backup.sh
├── test/                # node:test 单元测试
├── install.sh           # 一键安装部署脚本
├── update.sh            # 一键升级脚本
└── .env.example         # 环境变量配置模板
```

---

## 🛠️ 本地开发与测试

```bash
git clone https://github.com/obace/cahsue5562.git
cd cahsue5562
npm install
cp .env.example .env
# 在 .env 中填入随机 JWT_SECRET 与本机 aria2 配置
npm start          # 启动服务（或 npm run dev）
npm test           # 运行 node:test 单元测试
```

## 📜 许可证

本项目基于 **MIT License** 开源，详见 [LICENSE](LICENSE)。
