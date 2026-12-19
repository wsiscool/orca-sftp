# plugin-runtime Specification

## Purpose

定义 Orca SFTP 插件的运行时清单、宿主集成接口（面板、状态栏、命令、设置）、Worker 与 Panel 通信契约及清洁构建产物要求，确保插件可被 Orca 桌面端安全加载与校验。

## Requirements

### Requirement: Manifest v2 与最小权限声明
插件 MUST 提供符合 Orca Manifest v2 规范的 `orca-plugin.json`，声明 `execution: "trusted-worker"`、`pluginApi: 1` 及最小必要权限集合（`workspace:read`、`workspace:write`、`storage:own`、`secrets:own`、`settings:own`、`notifications:show`）。

#### Scenario: 插件清单通过 Orca 校验
- **WHEN** 在清洁产物目录执行 Orca 插件校验
- **THEN** 清单解析成功，自定义编辑器入口（`SFTP 主界面`）、Worker 入口、状态栏项、命令与用户设置项均被正确识别

### Requirement: 宿主命令与状态栏集成
插件 SHALL 注册命令面板操作（在主面板打开、查看队列状态、暂停全部传输、恢复全部传输、刷新主机列表）与新建 `.orcasftp` 入口，并在 Orca 状态栏展示 `SFTP` 实时连接与传输状态摘要；点击状态栏 `SFTP` 项直接在主编辑区打开 SFTP 主界面。

#### Scenario: 点击状态栏项打开主面板
- **WHEN** 用户点击状态栏 `SFTP` 项或触发 `sftp.openMain` 命令
- **THEN** 插件在 Orca 主编辑区全宽打开 `SFTP 主界面` 标签页

### Requirement: 用户设置持久化与生效
插件 SHALL 在清单中声明可配置项（默认布局模式、最大并发传输数、是否显示隐藏文件、队列完成通知、编辑器文件大小上限），并在 Worker 与 Panel 启动或设置变更时同步生效。

#### Scenario: 修改并发传输上限后立即生效
- **WHEN** 用户在 Orca 设置中将最大并发传输数修改为合法范围内的值（1-6）
- **THEN** 传输队列调度器采用新并发数限制，无需重启 Orca

### Requirement: 清洁产物目录输出
构建流程 MUST 生成无 `node_modules` 符号链接的独立插件产物目录（`./plugin`），包含清单、打包后的 Worker 与 Panel 静态文件，且不依赖外部网络资源。

#### Scenario: 本地开发加载清洁产物目录
- **WHEN** 开发者执行构建命令并在 Orca 中加载 `./plugin` 目录
- **THEN** 目录内仅包含运行必需文件且内容哈希校验通过，面板离线可正常渲染
