# host-connection Specification

## Purpose

提供统一的 SSH/SFTP 主机发现、手动连接管理、加密凭据存储与主机指纹安全校验能力，使用户无需重复配置即可安全连接到 Orca 主机、`~/.ssh/config` 主机及自定义服务器。

## Requirements

### Requirement: 自动发现 Orca 与 OpenSSH 主机
系统 SHALL 自动合并发现以下三类主机：Orca 已配置的 SSH 主机、本地 `~/.ssh/config` 中定义的非通配符主机，以及用户在插件内手动保存的连接配置，并标明来源与在线状态。

#### Scenario: 启动或刷新主机列表
- **WHEN** 面板初始化完成或用户点击刷新主机列表
- **THEN** 返回去重合并后的主机列表，包含主机名称、地址、端口、用户名、认证方式与来源标识

### Requirement: 手动连接增删改与凭据安全存储
系统 SHALL 支持用户在面板内新增、编辑、删除自定义 SSH/SFTP 连接配置，且密码与私钥口令 MUST 通过 Orca `secrets:own` 写入系统加密凭据库，禁止以明文写入插件存储或日志。

#### Scenario: 保存带密码的手动连接
- **WHEN** 用户填写主机地址、端口、用户名与密码并保存连接
- **THEN** 连接元数据保存至 `storage:own`，密码单独保存至 `secrets:own`，删除连接时同步清除对应密钥条目

### Requirement: 连接建立前校验 SSH 主机指纹
在向远程主机发送任何密码或凭据之前，系统 MUST 依据本地 `known_hosts`（尊重 `UserKnownHostsFile` 与 `StrictHostKeyChecking`）校验远程主机公钥指纹，除非该连接显式开启了单连接级的“忽略主机指纹变更”模式。

#### Scenario: 首次连接未知主机指纹
- **WHEN** 目标主机公钥未出现在 `known_hosts` 中
- **THEN** 系统中止静默放行并向用户展示主机地址、算法与指纹摘要，仅在用户明确信任后写入 `known_hosts` 并继续连接

#### Scenario: 检测到主机指纹变更并支持一键更新
- **WHEN** 目标主机公钥与 `known_hosts` 中已有记录不匹配
- **THEN** 系统 MUST 先中止发送凭据并展示新旧指纹差异与安全警告，提供“取消”与“确认已更换设备：替换指纹并重连”操作；用户确认后自动替换对应 `known_hosts` 记录并重新连接

### Requirement: 现场同 IP 换机模式（单连接级跳过指纹校验）
系统 SHALL 在手动连接配置中提供默认关闭的“忽略主机指纹变更（适用于同 IP 切换多台现场设备）”选项，仅对当前连接生效，不影响其他主机的默认安全校验。

#### Scenario: 开启现场换机模式连接不同设备
- **WHEN** 用户对某手动连接开启“忽略主机指纹变更”后，依次连接使用相同 IP、账号密码但不同主机公钥的设备
- **THEN** 系统跳过 `known_hosts` 冲突拦截直接建立连接、不污染本地 `known_hosts` 文件，并在面板连接状态处给出“已跳过指纹校验”的醒目标识

### Requirement: 连接状态管理与资源释放
系统 SHALL 为每个已连接主机维护独立的 SFTP 会话状态（已连接/连接中/已断开），支持手动断开并在插件停用（`deactivate`）时关闭所有活动连接。

#### Scenario: 手动断开或插件停用
- **WHEN** 用户点击断开主机连接或 Orca 停用插件
- **THEN** 对应 SFTP/SSH 连接被立即关闭，会话状态更新为已断开，无残留句柄
