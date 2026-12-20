[English](./README.md) | **简体中文**

# Orca SFTP

轻量、安全、开箱即用的 Orca IDE SFTP 文件管理插件，内置 **简体中文 / English** 双语界面。

![Orca SFTP 双栏主界面](assets/screenshot-zh.png)

## 核心特性

- **中英文双语界面**：默认自动跟随 Orca 宿主语言（`language: "auto"`），支持点击顶部工具栏 **`EN / 中文`** 按钮即时切换，也可在插件设置中固定语言。
- **纯主面板双栏体验**：不占用右侧边栏，点击 Orca 底部状态栏 `SFTP`、执行命令 `Orca SFTP: Open Main Panel` 或新建 `.orcasftp` 文件即可在主编辑区全宽打开；宽屏（`>= 640px`）默认左右分栏，窗口较窄（`< 640px`）自动切换标签页（本地 / 远程 / 传输）。
- **主机自动发现与连接管理**：自动合并 Orca SSH Hosts、`~/.ssh/config`（含 `Include`）与手动保存连接；密码与私钥口令仅存入系统加密凭据库（`secrets:own`），绝不落明文。
- **安全指纹校验 + 现场同 IP 换机模式**：默认在发送任何凭据前先校验 `known_hosts`，指纹变更支持一键替换重连；针对现场同 IP 多台设备频繁切换，提供单连接级“忽略主机指纹变更”开关。
- **可控传输队列与冲突保护**：并发上传/下载、暂停/恢复/取消、`.orca-sftp.part` 断点续传与流式完整性校验、覆盖前支持 `.bak` 备份/重命名/跳过、下载路径穿越防护，分栏底部单行紧凑进度条。
- **高频快捷工具**：受体积上限、二进制拒绝与外部并发修改检测保护的快速文本编辑器（`Ctrl/Cmd+S` 保存）与实时日志追踪（`tail -f`）。

## 安装与使用

### 从 Orca 插件市场或 GitHub 安装

1. 在 Orca 中打开 **Settings → Plugins → Community**，搜索 `Orca SFTP`（`wsiscool.sftp-manager`）并安装；
2. 或直接通过 Orca CLI 安装：

```bash
orca plugin install wsiscool/orca-sftp
# 按命令行输出确认权限并带上 --approve <fingerprint> 重新执行
```

### 打开方式

- 点击 Orca 底部状态栏的 **`SFTP`** 图标；
- 在命令面板执行 **`Orca SFTP: Open Main Panel`**；
- 在任意工作区新建或打开 `*.orcasftp` 文件。

## 权限说明

插件按最小权限原则仅声明以下必要能力：

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取当前聚焦工作区路径，支持一键跳转当前工作区目录 |
| `workspace:write` | 在当前本地工作区中调用 `editor.open` 打开 SFTP 主面板标签页（入口文件存于 `.orca/sftp.orcasftp`，自动写入 `.orca/.gitignore` 不污染 Git） |
| `storage:own` | 保存手动主机元数据（不含密码）、目录书签与布局会话偏好 |
| `secrets:own` | 在系统加密凭据库中保存密码与私钥口令 |
| `settings:own` | 读取并响应插件用户设置（并发数、显示隐藏文件、编辑器体积上限等） |
| `notifications:show` | 传输队列完成或状态摘要时发送桌面通知 |

## 开发、构建与发布自检

```bash
npm install
npm run typecheck
npm run test
npm run build
npm run release:check
```

构建产物位于仓库根目录 `dist/`、`panel/`（随仓库提交供市场直接安装）以及清洁本地开发目录 `./plugin`（无 `node_modules` 符号链接）：

```bash
# 本地开发模式加载（配合 npm run watch 自动热重载）
orca plugin dev load ./plugin

# 发版提交后校验 Git HEAD 是否可直接被插件市场收录
orca plugin release-entry .
```

## 许可证

[MIT](./LICENSE)
