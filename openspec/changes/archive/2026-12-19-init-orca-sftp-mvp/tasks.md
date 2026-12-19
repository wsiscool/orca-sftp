# Tasks

## 1. 工程初始化与构建基座

- [x] 1.1 初始化 `package.json`、`tsconfig.json`、`.gitignore`、`LICENSE`、`README.md` 及 `assets/icon.png`，配置 `preact`、`ssh2`、`esbuild`、`typescript` 依赖并验证 `npm install` 成功
- [x] 1.2 编写符合 Manifest v2 的 `orca-plugin.json` 与 `src/types/orca-ambient.d.ts` 兼容类型声明，声明面板、状态栏、4 项命令、5 项设置与最小权限集合，验证 JSON 结构完整有效
- [x] 1.3 实现 `scripts/build.mjs`（esbuild 打包 `dist/worker.mjs` 与 `panel/app.js`、stub 可选 native addon、输出零 `node_modules` 的 `./plugin` 清洁产物目录）并验证 `npm run build` 成功生成 `./plugin`

## 2. 共享类型、协议与基础工具

- [x] 2.1 创建 `src/shared/types.ts`、`src/shared/messages.ts`（简体中文集中文案）与 `src/protocol.ts`（强类型 Worker ↔ Panel RPC 声明），验证 `npm run typecheck` 通过
- [x] 2.2 实现 `src/shared/path-utils.ts`（POSIX/本地路径工具、下载路径穿越校验、不冲突文件名与 `.bak` 名称生成）与 `src/shared/file-utils.ts`（二进制内容检测、换行符检测与保持、权限格式化），补充 `tests/path-file-utils.test.ts` 并验证 `node --test` 通过

## 3. 主机发现、SSH 配置与安全连接层

- [x] 3.1 实现 `src/worker/ssh-config.ts`（解析 `~/.ssh/config` 与 `Include`）和 `src/worker/host-discovery.ts`（合并 Orca 主机、SSH 配置与手动主机），补充 `tests/ssh-config.test.ts` 并验证测试通过
- [x] 3.2 实现 `src/worker/known-hosts.ts`（支持标准与 hashed `known_hosts` 校验、未知指纹上报、指纹变更拦截与一键替换、单连接 `ignoreHostKeyMismatch` 现场换机豁免），补充 `tests/known-hosts.test.ts` 并验证测试通过
- [x] 3.3 实现 `src/worker/sftp-client.ts`（基于 `ssh2` 的连接池、单层 `ProxyJump`、列目录、新建/重命名防覆盖、删除、`chmod`、文本读写、流式读写及远程 `tail -f`），验证 `npm run typecheck` 通过

## 4. 本地文件系统、传输队列与日志追踪

- [x] 4.1 实现 `src/worker/local-fs.ts`（本地列目录、新建/重命名防覆盖、删除、文本读写、本地文件尾部增量追踪），补充 `tests/local-fs.test.ts` 并验证测试通过
- [x] 4.2 实现 `src/worker/transfer-manager.ts`（并发队列调度、暂停/恢复/取消、`.orca-sftp.part` 断点续传、冲突检测与 `.bak`/重命名/跳过策略、路径穿越防护），补充 `tests/transfer-manager.test.ts` 并验证测试通过
- [x] 4.3 实现 `src/worker/tail-sessions.ts` 与 `src/worker/index.ts`（`activate`/`deactivate`、全部 RPC 处理函数、命令与状态栏联动、`secrets:own` 凭据存储、书签与会话持久化、完成通知），验证 `npm run build` 与 `npm run typecheck` 通过

## 5. 原生简体中文 Preact 面板 UI

- [x] 5.1 实现 `src/panel/index.html`、`src/panel/styles.css`（适配 Orca 深/浅色与字体变量、响应式双栏/标签布局）与 `src/panel/main.tsx`（RPC 封装、状态管理、会话恢复与自适应切换）
- [x] 5.2 实现文件浏览与连接管理组件：`src/panel/components/FilePane.tsx`（目录列表、面包屑/路径栏、过滤、右键菜单、书签菜单、一键跳转当前工作区与失效目录自动回退主目录提示）、`HostManagerModal.tsx`（主机发现列表、手动连接增删改及“忽略主机指纹变更”开关）、`HostKeyModal.tsx`（未知指纹信任与指纹变更一键替换确认）及 `CommonModals.tsx`（新建/重命名/删除确认/`chmod`）
- [x] 5.3 实现传输队列与快捷工具组件：`src/panel/components/TransferPanel.tsx`（队列面板、分栏底部单行紧凑进度条及出错自动展开、暂停/恢复/取消控制）、`ConflictModal.tsx`（冲突策略选择）、`QuickEditorModal.tsx`（快速编辑与 `Ctrl/Cmd+S` 保存）及 `LogTailModal.tsx`（实时日志过滤与暂停滚动）

## 6. 全量构建与集成验证

- [x] 6.1 运行 `npm run typecheck`、`npm run build` 与全量单元测试 `node --test tests/*.test.ts`，确认零编译错误、零测试失败
- [x] 6.2 检查 `./plugin` 清洁产物目录完整性（无 `node_modules`、无外部网络资源、清单与打包文件齐全），并更新 `README.md` 补充本地加载与开发调试说明
