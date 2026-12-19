# Proposal

## Why

在 Orca IDE 中使用多个 SSH 主机与远程工作区开发时，日常高频需要浏览远程文件、上传下载产物、快速修改配置和实时查看日志。现有社区插件（`sftp-bridge`、`sftp-commander`）功能偏重且缺少原生简体中文体验，不利于按自身工作流持续维护与定制。因此需要从零自研一款精简、安全、原生简体中文的 Orca SFTP 插件（`orca-sftp`），先落地高频核心能力，后续按需演进。

## What Changes

- 初始化 `orca-sftp` Orca 插件工程（Manifest v2、`execution: "trusted-worker"`、`pluginApi: 1`），采用 TypeScript + esbuild + Preact + `ssh2` 技术栈，提供可被 Orca 直接加载验证的清洁产物目录 `./plugin`。
- 实现统一主机发现与连接管理：自动读取 Orca SSH Hosts 与 `~/.ssh/config`，支持手动新增/编辑/删除连接，使用 Orca `secrets:own` 安全保存密码/私钥口令，并在认证前校验 `known_hosts` 主机指纹。
- 实现原生简体中文双栏/标签自适应 SFTP 文件浏览面板：支持本地与远程目录浏览、面包屑导航、搜索过滤、隐藏文件开关、新建/重命名/删除/权限修改（`chmod`）以及按主机保存目录书签。
- 实现可控的传输队列与冲突保护：支持并发上传/下载、暂停/恢复/取消、`.orca-sftp.part` 临时文件写入防损坏、覆盖前冲突提示（支持 `.bak` 备份覆盖、自动重命名或跳过），并同步 Orca 状态栏进度与完成通知。
- 内置两项高频轻量工具：受大小上限保护的快速文本编辑器（`Ctrl/Cmd+S` 保存）与实时日志查看器（`tail -f`、关键字过滤与暂停滚动）。
- 明确不在本期 MVP 范围内（留待后续迭代）：远程到远程（Remote ⇄ Remote）直传、目录差异同步、压缩/解压任务、Agent 本地控制 Socket 与多语言切换。

## Capabilities

### New Capabilities
- `plugin-runtime`: Orca Manifest v2 插件清单、Worker/Panel RPC 通信、状态栏/命令/用户设置注册及清洁产物构建流程。
- `host-connection`: Orca SSH 主机与 `~/.ssh/config` 自动发现、手动连接管理、加密凭据存储及 `known_hosts` 主机密钥校验。
- `file-browser`: 原生简体中文双栏/标签自适应本地与远程文件浏览、基础文件操作（新建/重命名/删除/chmod）及目录书签。
- `transfer-queue`: 支持并发、暂停/恢复/取消、覆盖冲突保护（`.bak` 备份/重命名/跳过）与状态栏联动的 SFTP 传输队列。
- `file-tools`: 本地与远程文件的快速文本编辑（带体积上限与保存保护）及实时日志追踪（`tail -f`）。

### Modified Capabilities

（无，本项目为全新初始化插件。）

## Impact

- **目标代码库**：`E:\私人\源码\私有\orca-sftp`，新增 `orca-plugin.json`、`package.json`、`tsconfig.json`、`scripts/build.mjs`、`src/shared/*`、`src/worker/*`、`src/panel/*`、`assets/*` 及单元测试 `tests/*`。
- **外部依赖**：运行时仅依赖 `preact` 与纯 JS 模式打包的 `ssh2`（打包阶段排除可选 native addon），开发期依赖 `esbuild`、`typescript`、`@types/node`、`@types/ssh2`。
- **Orca 权限声明**：按最小权限原则仅申请 `workspace:read`、`storage:own`、`secrets:own`、`settings:own`、`notifications:show`。
