# Orca SFTP

原生简体中文 Orca IDE SFTP 文件管理插件，轻量、安全、开箱即用。

## 核心特性

- **双栏 / 标签自适应布局**：宽屏（`>= 640px`）支持左右分栏，窄侧边栏（`< 640px`）自动切换标签页（本地 / 远程 / 传输）。
- **主机自动发现与连接管理**：自动合并 Orca SSH Hosts、`~/.ssh/config` 与手动保存连接；密码与私钥口令仅存入系统加密凭据库（`secrets:own`）。
- **安全指纹校验 + 现场同 IP 换机模式**：默认先验 `known_hosts` 再发凭据，指纹变更支持一键替换重连；针对现场同 IP 多台设备频繁切换，提供单连接级“忽略主机指纹变更”开关。
- **可控传输队列与冲突保护**：并发上传/下载、暂停/恢复/取消、`.orca-sftp.part` 断点续传、覆盖前支持 `.bak` 备份/重命名/跳过、下载路径穿越防护，分栏底部单行紧凑进度条。
- **高频快捷工具**：受体积上限与二进制校验保护的快速文本编辑器（`Ctrl/Cmd+S` 保存）与实时日志追踪（`tail -f`）。

## 开发与构建

```bash
npm install
npm run typecheck
npm run test
npm run build
```

构建完成后，清洁插件产物位于 `./plugin` 目录（无 `node_modules` 符号链接），可直接用于 Orca 本地插件加载与校验：

```bash
orca plugin validate ./plugin --json
orca plugin dev load ./plugin
```
