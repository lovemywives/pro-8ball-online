# Pro 8-Ball · 微信好友联机版部署指南

本工程采用最优推荐方案：**Cloudflare Pages（前端静态托管） + Railway（WebSocket 房间服务）**，也可直接用 **Railway 单服务一体化部署**（服务端已内置静态托管 `frontend/index.html`）。

## 目录结构

```text
pro-8ball-online/
├── frontend/
│   └── index.html       # 完整手机端 2.5D 黑八台球（含联机大厅、AI三档、全部精美UI与物理内核）
├── server/
│   ├── server.js        # Node.js WebSocket 房间中继服务（支持 /health、断线清理、观战）
│   └── package.json
└── README.md
```

## 方案 A（推荐最省心）：Railway 一体化部署（1 个网址同时跑前端 + 联机）

1. 将整个 `pro-8ball-online` 文件夹上传到你的 GitHub 仓库（如 `lovemywives/pro-8ball`）。
2. 打开 [Railway](https://railway.app) → **New Project** → **Deploy from GitHub repo**。
3. 在服务 **Settings** 中：
   - **Root Directory** 保持 `/`（默认）或设为 `server`（如果设为 `server`，建议同时使用下方方案 B 部署前端到 Cloudflare Pages）。
   - 若直接跑一体化：在 **Build Command** 填 `cd server && npm install`，**Start Command** 填 `cd server && npm start`。
4. 部署完成后在 **Networking → Generate Domain** 生成 HTTPS 公网域名，例如：
   `https://pro-8ball-xxxx.up.railway.app`
5. 手机打开该网址 → 点右上角 **「联机」** → **「创建好友房」** → 点 **「复制微信邀请链接」** 发给好友即可直接对战！（一体化模式下前端会自动连接同域名 `wss://`，无需手动填服务器地址。）

## 方案 B（极速 CDN）：Cloudflare Pages + Railway 分离部署

1. **后端 (Railway)**：Root Directory 设为 `server`，生成公网域名 `https://xxxx.up.railway.app`（对应 WebSocket 地址为 `wss://xxxx.up.railway.app`）。
2. **前端 (Cloudflare Pages)**：连接同一个 GitHub 仓库，**Output Directory** 设为 `frontend`，部署获得 `https://pro-8ball.pages.dev`。
3. 首次打开前端页面后，点右上角 **「联机」**，填入 `wss://xxxx.up.railway.app` 保存（会自动记忆在浏览器本地）；复制出的微信邀请链接会自带 `?room=XXXX&ws=wss://...` 参数，**好友点开即自动连上同一房间，无需做任何设置。**

## 本地验证命令

```bash
cd server
npm install
npm start
# 浏览器打开 http://localhost:8080 即可测试双窗口联机对战
```
