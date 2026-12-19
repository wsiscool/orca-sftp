# Design

## Context

本项目是在空仓库 `E:\私人\源码\私有\orca-sftp` 中从零构建一款面向 Orca IDE（`>=1.4.248`）的原生简体中文 SFTP 插件（详见 `proposal.md`）。

通过分析 Orca 插件机制及社区插件实践，关键环境约束如下：
- 需要访问本地文件系统、网络套接字与 SSH/SFTP 协议，因此必须采用 Manifest v2 的 `execution: "trusted-worker"`（Node.js 22 ESM）与 `ui: "html"`（独立 HTML 面板）模式。
- Orca 加载本地插件时会对目录计算内容哈希并拒绝 `node_modules/.bin` 中的符号链接，因此必须通过打包工具产出零 `node_modules` 的清洁目录 `./plugin`。
- Windows / macOS / Linux 跨平台运行要求 SSH 客户端不强依赖本地编译的 C++ native addon。

## Goals / Non-Goals

**Goals:**
- 建立清晰、低耦合的三层目录架构：`src/shared/`（纯类型与纯函数工具）、`src/worker/`（Node.js 宿主逻辑与 SFTP 引擎）、`src/panel/`（Preact 简体中文 UI）。
- 实现强类型 Worker ↔ Panel RPC 协议（`src/protocol.ts` 扩展 `declare module 'orca'`）。
- 保证安全底线：先验 `known_hosts` 再发凭据、密码/口令仅存 `secrets:own`、临时文件 `.orca-sftp.part` 写入与覆盖冲突拦截、下载路径穿越校验。
- 全量核心逻辑（SSH 配置解析、`known_hosts` 校验、路径安全、队列状态机）具备无外部服务器依赖的单元测试。

**Non-Goals:**
- 本期不实现 Remote ⇄ Remote 服务器间直传、文件夹差异同步、远程压缩/解压、Agent 控制 Socket 与多语言切换框架（预留文案集中管理文件 `src/shared/messages.ts` 即可）。
- 不引入重型前端 UI 组件库或外部 CDN 字体/图标，保持零外部网络依赖、打包体积小且离线可用。

## Decisions

### 1. 构建与打包方案：esbuild 双入口 + 纯 JS `ssh2` + `./plugin` 清洁产物
- **选择**：使用 `scripts/build.mjs` 驱动 esbuild 同时构建：
  1. `src/worker/index.ts` → `dist/worker.mjs`（`platform: 'node'`, `target: 'node22'`, `format: 'esm'`），注入 `createRequire` 兼容 `ssh2` 内部 CJS，并通过插件 stub 掉可选 native addon（`cpu-features`、`sshcrypto.node`）。
  2. `src/panel/main.tsx` → `panel/app.js`（`platform: 'browser'`, `target: 'es2022'`, `jsxImportSource: 'preact'`）。
  3. 拷贝 `orca-plugin.json`、`dist/worker.mjs`、`panel/*`、`assets/*`、`README.md`、`LICENSE` 至 `./plugin`。
- **备选方案**：使用 Vite / Webpack 或直接分发 `node_modules`。前者配置偏重；后者会被 Orca 拒绝符号链接且在不同平台存在 native addon 兼容问题。

### 2. 前端框架：Preact + 原生 CSS 变量适配 Orca 主题
- **选择**：使用轻量级 Preact（~4KB）+ 语义化 CSS 变量，响应 Orca 传入的字体与深/浅色主题变量，内置轻量 SVG 图标组件。
- **备选方案**：React（体积较大）或纯 Vanilla DOM（状态同步与双栏交互维护成本高）。

### 3. 主机发现策略：多源合并 + 去重标识
- **选择**：`src/worker/host-discovery.ts` 按顺序采集：
  1. Orca CLI / 工作区上下文发现的 SSH 主机（`orca host list --json`，不可用时静默降级）。
  2. 解析 `~/.ssh/config`（支持 `Include`、`HostName`、`User`、`Port`、`IdentityFile`、`ProxyJump`、`StrictHostKeyChecking`、`UserKnownHostsFile`）。
  3. 插件 `storage:own` 中用户手动保存的主机配置。
  每类主机使用稳定前缀 ID（`orca:`、`ssh:`、`manual:`），手动凭据仅按 `host-secret:<hostId>` 存入 `orca.secrets`。

### 4. 主机指纹校验与现场同 IP 换机模式：默认安全 + 单连接可豁免
- **选择**：在 `ssh2` 的 `hostVerifier` 回调中解析 `known_hosts`（含标准与 hashed 主机名格式）：
  - 若当前手动连接显式启用了 `ignoreHostKeyMismatch: true`（“现场同 IP 换机模式”）：跳过 `known_hosts` 冲突拦截直接放行，且不写入 `known_hosts`，界面以醒目标签提示“已跳过指纹校验”；
  - 默认模式：匹配 → 直接放行；未知主机 → 中止本次连接并返回待确认指纹 payload，前端弹窗信任后追加写入 `known_hosts` 并重连；指纹变更 → 中止发送凭据，弹窗展示新旧指纹差异，允许用户明确点击“确认已更换设备：替换指纹并重连”以自动移除旧记录、写入新指纹并重连。
- **原因**：既防止公网/生产主机在未确认前泄露凭据，又解决工业现场多台同 IP、同账密设备频繁插拔切换时被 `known_hosts` 反复拦截的痛点。

### 5. 传输队列架构：事件驱动状态机 + `.orca-sftp.part` 断点续传
- **选择**：`src/worker/transfer-manager.ts` 管理任务队列（状态：`queued` / `active` / `paused` / `completed` / `error` / `cancelled`），按 `maxConcurrentTransfers` 调度：
  - 写入统一先落盘到 `<target>.orca-sftp.part`，支持读取已有 `.part` 大小作为续传偏移（`start` / `position`），完成后按用户冲突策略执行 `.bak` 备份并重命名为正式路径。
  - 每 250ms 节流向 Panel 推送一次快照并刷新 Orca 状态栏文本，避免高频 IPC 抖动。
  - 下载前使用 `path.resolve` + 边界前缀校验严格拦截路径穿越。

### 6. 实时日志追踪（`tail -f`）
- **选择**：
  - 远程日志通过已建立的 SSH 连接执行 `tail -n 200 -f -- <quotedPath>`，关闭会话或断开连接时主动销毁 SSH channel/发送信号防止远端进程残留。
  - 本地日志在 Node.js 中读取尾部 200 行并结合 `fs.watch` + 偏移增量读取，跨 Windows/macOS/Linux 无需依赖系统 `tail` 命令。

### 7. 核心模块划分
```text
orca-sftp/
├── orca-plugin.json          # Manifest v2 清单
├── package.json
├── tsconfig.json
├── scripts/build.mjs         # esbuild 打包 + stage ./plugin
├── assets/                   # 插件图标
├── src/
│   ├── protocol.ts           # Worker <-> Panel 强类型 RPC 协议声明
│   ├── shared/
│   │   ├── types.ts          # 共享数据结构
│   │   ├── path-utils.ts     # POSIX/本地路径拼接、安全穿越校验、重命名建议
│   │   ├── file-utils.ts     # 二进制检测、换行符保持、权限格式化
│   │   └── messages.ts       # 简体中文集中文案
│   ├── worker/
│   │   ├── index.ts          # activate / deactivate、RPC 注册、状态栏与命令
│   │   ├── ssh-config.ts     # ~/.ssh/config 解析
│   │   ├── known-hosts.ts    # known_hosts 解析、校验与写入
│   │   ├── host-discovery.ts # Orca / SSH / 手动主机合并
│   │   ├── sftp-client.ts    # ssh2 封装（连接池、列目录、文件操作、流读写）
│   │   ├── local-fs.ts       # 本地文件系统与本地 tail 封装
│   │   ├── transfer-manager.ts # 并发队列、冲突检测、.part 断点续传、.bak 备份
│   │   └── tail-sessions.ts  # 远程/本地 tail 会话生命周期管理
│   └── panel/
│       ├── index.html
│       ├── styles.css
│       ├── main.tsx          # 顶层状态、RPC 封装、自适应布局
│       └── components/
│           ├── FilePane.tsx          # 单栏文件列表、面包屑、过滤与右键菜单
│           ├── HostManagerModal.tsx  # 主机列表与新增/编辑连接弹窗
│           ├── HostKeyModal.tsx      # 未知主机指纹信任确认弹窗
│           ├── TransferPanel.tsx     # 传输队列面板与底部进度条
│           ├── ConflictModal.tsx     # 覆盖冲突策略选择弹窗
│           ├── QuickEditorModal.tsx  # 快速文本编辑器
│           ├── LogTailModal.tsx      # 实时日志查看器
│           └── CommonModals.tsx      # 新建/重命名/删除确认/chmod 弹窗
└── tests/                    # 单元测试（node --test）
```

## Risks / Trade-offs

- **[Risk] Windows 本地环境缺少 Orca CLI 类型包（`.orca/types`）导致 `tsc` 报错** → Mitigation：在 `src/types/orca-ambient.d.ts` 中提供最小兼容类型兜底（与 Orca `pluginApi: 1` 对齐），既支持无 `.orca/types` 环境独立 `typecheck`，也兼容正式 Orca 环境。
- **[Risk] `ssh2` 纯 JS 加密在大文件传输时吞吐略低于 native addon** → Mitigation：使用 64KB–128KB 流分块缓冲与合理并发数（默认 2，可调 1–6），满足日常开发与部署产物传输需求，换取 100% 跨平台免编译稳定性。
- **[Risk] 远程 `ProxyJump` 复杂多层跳板链路连接失败** → Mitigation：首版支持单层 `ProxyJump` 隧道转发，并对跳板连接失败给出明确中文诊断信息。
- **[Risk] 远程 `tail -f` 在网络闪断时可能残留远端 `tail` 进程** → Mitigation：关闭查看器、切换连接或插件 `deactivate` 时显式关闭 channel 并发送 `SIGINT`/`close`，释放会话资源。
