import type { LanguageSetting, ResolvedLocale } from './types.ts'

export interface Messages {
  appTitle: string
  statusBarIdle: string
  common: {
    confirm: string
    cancel: string
    close: string
    closeEsc: string
    processing: string
    saving: string
    deleting: string
    show: string
    hide: string
    local: string
    remote: string
    unknown: string
  }
  language: {
    switchTooltip: (nextLocale: ResolvedLocale) => string
    shortLabel: string
  }
  tabs: {
    local: string
    remote: string
    transfers: string
  }
  layout: {
    tabs: string
    split: string
    narrowAutoTabs: (breakpoint: number) => string
    switchToTabs: string
    switchToSplit: string
    dragResizeTooltip: string
  }
  host: {
    localLabel: string
    selectHost: string
    manageHosts: string
    refreshHosts: string
    connect: string
    disconnect: string
    connected: string
    connecting: string
    disconnected: string
    skippedFingerprintBadge: string
    skippedFingerprintShort: string
    sourceOrca: string
    sourceSshConfig: string
    sourceManual: string
    addHost: string
    editHost: string
    deleteHost: string
    ignoreHostKeyLabel: string
    ignoreHostKeyHint: string
    noHosts: string
    noHostsHint: string
    readOnlyHint: string
    cloneToManual: string
    customSuffix: string
    confirmDeleteInline: string
    fieldSource: string
    fieldAddress: string
    fieldAuthType: string
    fieldIdentityFile: string
    fieldProxyJump: string
    fieldDefaultRemotePath: string
    labelName: string
    placeholderName: string
    labelHostname: string
    labelPort: string
    labelUsername: string
    labelAuthType: string
    authAgent: string
    authKey: string
    authPassword: string
    labelIdentityFile: string
    placeholderIdentityFile: string
    labelPassphrase: (hasSecret: boolean) => string
    placeholderPassphraseSaved: string
    placeholderPassphraseEmpty: string
    labelPassword: (hasSecret: boolean) => string
    placeholderPasswordSaved: string
    placeholderPasswordEmpty: string
    clearSavedSecret: string
    labelProxyJump: string
    labelDefaultRemotePath: string
    saveChanges: string
    submitAddHost: string
    errNameRequired: string
    errHostnameRequired: string
    errUsernameRequired: string
    errInvalidPort: string
  }
  hostKey: {
    unknownTitle: string
    mismatchTitle: string
    unknownDesc: string
    mismatchDesc: string
    trustAndConnect: string
    replaceAndReconnect: string
    cancel: string
    targetHostLabel: string
    previousFingerprintLabel: string
    newFingerprintLabel: string
    remoteFingerprintLabel: string
    knownHostsInfo: (knownHostsPath: string, hostKeyTarget: string) => string
  }
  browser: {
    up: string
    home: string
    workspace: string
    workspaceJumpTooltip: (workspaceLabel: string | undefined, workspacePath: string) => string
    workspaceUnavailableTooltip: string
    refresh: string
    bookmarks: string
    addBookmark: string
    removeBookmark: string
    noBookmarks: string
    filterPlaceholder: string
    clearFilter: string
    showHidden: string
    emptyDir: string
    noFilterMatch: string
    loadingDir: string
    notConnectedHint: string
    hostNotConnectedBanner: (hostName: string) => string
    nameCol: string
    sizeCol: string
    mtimeCol: string
    modeCol: string
    uploadSelected: string
    downloadSelected: string
    selectedCount: (count: number) => string
    clearSelection: string
    openFolder: string
    newFolder: string
    newFile: string
    rename: string
    chmod: string
    copyPath: string
    quickEdit: string
    tailLog: string
    delete: string
    localPathPlaceholder: string
    remotePathPlaceholder: string
    go: string
    editPath: string
    editPathTooltip: string
    breadcrumbTooltip: string
    folderNameLabel: string
    fileNameLabel: string
    newNameLabel: string
    fallbackNotice: (path: string) => string
  }
  modals: {
    promptEmptyName: string
    promptInvalidName: string
    deleteTitle: (sideLabel: string) => string
    deleteWarning: (count: number, hasDir: boolean) => string
    deleteMoreItems: (remaining: number) => string
    deleteFailed: (error: string) => string
    closeWindow: string
    confirmDelete: string
    chmodTitle: string
    chmodModeLabel: string
    chmodPreview: (preview: string | null) => string
    chmodApplying: string
    chmodApply: string
    passwordPromptTitle: string
    passwordPromptConnecting: (hostName: string, targetLabel: string) => string
    passwordLabel: string
    passwordPlaceholder: string
    showPassword: string
    hidePassword: string
    rememberPassword: string
    confirmAndConnect: string
  }
  transfer: {
    title: string
    empty: string
    pauseAll: string
    resumeAll: string
    clearCompleted: string
    pause: string
    resume: string
    cancel: string
    retry: string
    filterAll: (count: number) => string
    filterActive: (count: number) => string
    filterError: (count: number) => string
    filterCompleted: (count: number) => string
    dirUpload: string
    dirDownload: string
    statusVerifying: string
    statusQueued: string
    statusActive: string
    statusPaused: string
    statusCompleted: string
    statusSkipped: string
    statusError: string
    statusCancelled: string
    verifiedProgress: (hostName: string, done: string, total: string) => string
    integrityCheckTag: string
    collapseDrawerTooltip: string
    expandDrawerTooltip: string
    collapse: string
    expand: string
    stripActive: (active: number) => string
    stripVerifyingAll: (count: number) => string
    stripVerifyingPartial: (count: number, percent: number) => string
    stripQueued: (count: number) => string
    stripPaused: (count: number) => string
    stripError: (count: number) => string
    stripCompleted: (count: number) => string
    stripSkipped: (count: number) => string
    conflictTitle: string
    conflictRemoteTarget: (hostName: string) => string
    conflictLocalTarget: string
    conflictDesc: (targetSide: string, count: number) => string
    conflictSizes: (sourceSize: string, targetSize: string, mtime: string) => string
    conflictRenameHint: string
    conflictCancelAction: string
    conflictBackupOverwrite: string
    conflictOverwrite: string
    conflictRename: string
    conflictSkip: string
    queueCompleteTitle: string
    queueCompleteBody: (ok: number, err: number, skipped?: number) => string
  }
  editor: {
    title: string
    save: string
    saving: string
    saved: string
    unsaved: string
    reloaded: string
    lineEndingTooltip: string
    closeConfirm: string
    continueEditing: string
    discardAndClose: string
    conflictDeleted: string
    conflictTooLarge: string
    conflictModified: string
    tryReload: string
    reloadLatest: string
    recreateFile: string
    overwriteAnyway: string
    sessionClosed: string
    tooLarge: (sizeKB: number, maxKB: number) => string
    binaryRejected: string
  }
  tail: {
    title: string
    filterPlaceholder: string
    pauseScroll: string
    resumeScroll: string
    wrapLines: string
    clear: string
    stop: string
    running: string
    stopped: string
    closeAndStop: string
    lineCount: (filtered: number, total: number) => string
    noMatchingLines: string
  }
  toasts: {
    bootstrapFailed: (err: string) => string
    connectedTo: (hostName: string) => string
    connectFailed: (err: string) => string
    trustedAndConnected: (hostName: string) => string
    hostKeyConnectFailed: (err: string) => string
    disconnected: string
    disconnectFailed: (err: string) => string
    hostsRefreshed: string
    hostsRefreshFailed: (err: string) => string
    hostSaved: (name: string) => string
    hostDeleted: string
    bookmarkAdded: (label: string) => string
    bookmarkAddFailed: (err: string) => string
    bookmarkRemoveFailed: (err: string) => string
    targetDirNotReady: string
    enqueuedTransfer: (direction: 'upload' | 'download', count: number) => string
    enqueueTransferFailed: (err: string) => string
    transferSubmitted: string
    transferSubmitFailed: (err: string) => string
    queueActionFailed: (err: string) => string
    folderCreated: (name: string) => string
    fileCreated: (name: string) => string
    renamedTo: (name: string) => string
    deletedItems: (count: number) => string
    deleteFailed: (err: string) => string
    chmodUpdated: (mode: string) => string
    chmodFailed: (err: string) => string
    tailStartFailed: (err: string) => string
    pathCopied: string
    pathFallback: (targetPath: string) => string
    languageSwitchFailed: (err: string) => string
  }
  statusBar: {
    activeText: (activeCount: number, pct: number) => string
    activeTooltip: (connected: number, active: number, queued: number, speed: string) => string
    errorText: (errorCount: number) => string
    errorTooltip: (connected: number, errorCount: number) => string
    connectedTooltip: (connected: number) => string
    idleTooltip: string
    statusSummaryTitle: string
    statusSummaryBody: (connected: number, active: number, queued: number, paused: number, errors: number) => string
    refreshedHostsBody: (count: number) => string
  }
  errors: {
    alreadyExists: (name: string) => string
    pathTraversal: (name: string) => string
    invalidWindowsName: (seg: string) => string
    hostNotConnected: string
    hostNotFound: string
    invalidMode: string
    noLocalWorkspace: string
    remotePathMissing: (remotePath: string) => string
    emptyLocalDeletePath: string
    deleteLocalRootForbidden: (resolved: string) => string
    emptyRemoteDeletePath: string
    deleteRemoteRootForbidden: (normPath: string) => string
    fileNotFound: (normPath: string) => string
    authPasswordDisabled: (methods: string[], username: string) => string
    authPasswordRejected: (username: string, methods: string[]) => string
    sshConnectionClosed: (hostName: string) => string
    remoteReadInterrupted: string
    remoteStatTypeFailed: (inputPath: string, reason: string) => string
    remoteSymlinkResolveFailed: (inputPath: string) => string
    remoteVerifyInterrupted: string
    remoteWriteTempInterrupted: string
    remoteVerifyTempStatFailed: (reason: string) => string
    remoteTempIncomplete: (expected: number, actual: number) => string
    remoteVerifyTempReadFailed: (reason: string) => string
    remoteVerifyTempReadClosed: string
    remoteTempHashMismatch: string
    remoteChownFailed: (origUid: number, origGid: number, curUid: string, curGid: string, reason: string) => string
    remoteChmodFailed: (reason: string) => string
    remoteSaveCommitRollbackFailed: (prevPath: string, reason: string) => string
    remoteSaveCommitRestored: (reason: string) => string
    remoteTailEarlyExit: string
    remoteTailExitCode: (code: number) => string
    jumpHostClosed: (jumpName: string) => string
    jumpHostForwardFailed: (jumpName: string, reason: string) => string
    sftpInitClosed: string
    localFileDeletedOrMoved: string
    editorConflictDeleted: (isRemote: boolean, stage: 'editing' | 'saving') => string
    editorConflictTooLarge: (isRemote: boolean) => string
    editorConflictModified: (isRemote: boolean, stage: 'editing' | 'saving') => string
    editorConflictRecreated: (isRemote: boolean) => string
    transferResumeVerifyReadFailed: (reason: string) => string
    transferPartSizeMismatch: (expected: number, actual: number) => string
    transferSourceChanged: string
    transferSourceContentChanged: string
    transferVerifyReadFailed: (reason: string) => string
    transferEmptyWriteClosed: string
    transferReadStreamClosed: string
    transferWriteStreamClosed: string
    transferCommitRollbackFailed: (bakPath: string, reason: string) => string
    transferCommitRestored: (reason: string) => string
    transferOverwriteRollbackFailed: (prevBackupPath: string, reason: string) => string
    transferOverwriteRestored: (reason: string) => string
    transferShortRead: (remaining: number) => string
    transferVerifyStreamClosed: string
    transferReadSourceFailed: string
    transferReadPartFailed: string
  }
}

export const ZH_CN_MESSAGES: Messages = {
  appTitle: 'Orca SFTP',
  statusBarIdle: 'SFTP',
  common: {
    confirm: '确定',
    cancel: '取消',
    close: '关闭',
    closeEsc: '关闭 (ESC)',
    processing: '处理中...',
    saving: '保存中...',
    deleting: '删除中...',
    show: '显示',
    hide: '隐藏',
    local: '本地',
    remote: '远程',
    unknown: '未知'
  },
  language: {
    switchTooltip: (nextLocale) => (nextLocale === 'en' ? 'Switch language to English' : '切换语言为简体中文'),
    shortLabel: 'EN'
  },
  tabs: {
    local: '本地',
    remote: '远程',
    transfers: '传输'
  },
  layout: {
    tabs: '标签视图',
    split: '分栏视图',
    narrowAutoTabs: (bp) => `面板宽度小于 ${bp}px，已自动切换为标签视图`,
    switchToTabs: '切换为标签视图',
    switchToSplit: '切换为分栏视图',
    dragResizeTooltip: '拖拽调整左右分栏宽度'
  },
  host: {
    localLabel: '本地电脑',
    selectHost: '选择远程主机...',
    manageHosts: '管理主机',
    refreshHosts: '刷新主机列表',
    connect: '连接',
    disconnect: '断开',
    connected: '已连接',
    connecting: '连接中...',
    disconnected: '未连接',
    skippedFingerprintBadge: '已跳过指纹校验',
    skippedFingerprintShort: '跳过指纹',
    sourceOrca: 'Orca 主机',
    sourceSshConfig: 'SSH 配置',
    sourceManual: '手动配置',
    addHost: '新增连接',
    editHost: '编辑连接',
    deleteHost: '删除连接',
    ignoreHostKeyLabel: '忽略主机指纹变更（适用于同 IP 切换多台现场设备）',
    ignoreHostKeyHint: '仅对当前连接生效，开启后换机直连不拦截且不写入本地 known_hosts。',
    noHosts: '暂无可用主机',
    noHostsHint: '点击上方「新增连接」手动添加连接',
    readOnlyHint: '此主机由外部来源自动发现，为只读配置。如需自定义指纹策略、独立端口或认证凭据，可新增一条手动配置。',
    cloneToManual: '基于此主机新建手动配置',
    customSuffix: '(自定义)',
    confirmDeleteInline: '确认删除？',
    fieldSource: '来源',
    fieldAddress: '地址',
    fieldAuthType: '认证方式',
    fieldIdentityFile: '私钥路径',
    fieldProxyJump: '跳板机 (ProxyJump)',
    fieldDefaultRemotePath: '默认目录',
    labelName: '连接名称 *',
    placeholderName: '例如：现场工控机-01',
    labelHostname: '主机地址 (IP / 域名) *',
    labelPort: '端口 *',
    labelUsername: '用户名 *',
    labelAuthType: '认证方式',
    authAgent: 'SSH Agent / 默认密钥',
    authKey: '指定私钥文件',
    authPassword: '密码认证',
    labelIdentityFile: '私钥文件路径',
    placeholderIdentityFile: '例如：~/.ssh/id_ed25519',
    labelPassphrase: (hasSecret) => `私钥口令（可选${hasSecret ? '，留空则保留已保存凭据' : ''}）`,
    placeholderPassphraseSaved: '••••••••（已安全保存）',
    placeholderPassphraseEmpty: '若私钥无口令可留空',
    labelPassword: (hasSecret) => `登录密码${hasSecret ? '（留空则保留已保存凭据）' : ''}`,
    placeholderPasswordSaved: '••••••••（已安全保存）',
    placeholderPasswordEmpty: '请输入密码',
    clearSavedSecret: '清除已保存的密码/口令',
    labelProxyJump: '跳板机 (ProxyJump，可选)',
    labelDefaultRemotePath: '默认远程目录（可选）',
    saveChanges: '保存修改',
    submitAddHost: '添加主机',
    errNameRequired: '请填写连接名称',
    errHostnameRequired: '请填写主机地址（IP 或域名）',
    errUsernameRequired: '请填写登录用户名',
    errInvalidPort: '端口号必须为 1-65535 之间的整数'
  },
  hostKey: {
    unknownTitle: '首次连接：确认远程主机指纹',
    mismatchTitle: '警告：远程主机指纹已变更',
    unknownDesc: '该主机尚未记录在本地 known_hosts 中。请在核对指纹后再决定是否信任并继续连接。',
    mismatchDesc: '目标主机的公钥指纹与本地 known_hosts 中的记录不一致！若你正在现场更换同 IP 设备，可点击下方按钮替换指纹并重连；否则请立即取消以防中间人攻击。',
    trustAndConnect: '信任并连接',
    replaceAndReconnect: '确认已更换设备：替换指纹并重连',
    cancel: '取消连接',
    targetHostLabel: '目标主机',
    previousFingerprintLabel: '本地 known_hosts 原有指纹',
    newFingerprintLabel: '当前设备返回的新指纹',
    remoteFingerprintLabel: '远程主机公钥指纹',
    knownHostsInfo: (knownHostsPath, hostKeyTarget) => `known_hosts 文件：${knownHostsPath}（记录键：${hostKeyTarget}）`
  },
  browser: {
    up: '上级目录',
    home: '主目录',
    workspace: '当前工作区',
    workspaceJumpTooltip: (label, wp) => `跳转到${label ? `「${label}」` : '当前工作区'}：${wp}`,
    workspaceUnavailableTooltip: '当前端暂无关联工作区路径',
    refresh: '刷新',
    bookmarks: '书签',
    addBookmark: '收藏当前目录',
    removeBookmark: '删除书签',
    noBookmarks: '暂无目录书签',
    filterPlaceholder: '筛选当前目录...',
    clearFilter: '清空筛选',
    showHidden: '显示隐藏文件',
    emptyDir: '当前目录为空',
    noFilterMatch: '无匹配当前筛选条件的文件',
    loadingDir: '正在加载目录...',
    notConnectedHint: '请先选择并连接一台远程主机',
    hostNotConnectedBanner: (hostName) => `尚未连接到「${hostName}」，请点击上方「连接」`,
    nameCol: '名称',
    sizeCol: '大小',
    mtimeCol: '修改时间',
    modeCol: '权限',
    uploadSelected: '上传选中项',
    downloadSelected: '下载选中项',
    selectedCount: (count) => `已选中 ${count} 项`,
    clearSelection: '取消选择',
    openFolder: '打开文件夹',
    newFolder: '新建文件夹',
    newFile: '新建文件',
    rename: '重命名',
    chmod: '修改权限 (chmod)',
    copyPath: '复制路径',
    quickEdit: '快速编辑',
    tailLog: '实时追踪日志 (tail -f)',
    delete: '删除',
    localPathPlaceholder: '输入本地路径...',
    remotePathPlaceholder: '输入远程路径...',
    go: '跳转',
    editPath: '编辑',
    editPathTooltip: '编辑路径 (Ctrl+L)',
    breadcrumbTooltip: '点击目录段直接跳转，点击空白处编辑路径 (Ctrl+L)',
    folderNameLabel: '文件夹名称',
    fileNameLabel: '文件名称',
    newNameLabel: '新名称',
    fallbackNotice: (path) => `目录不存在：${path}，已返回主目录`
  },
  modals: {
    promptEmptyName: '名称不能为空',
    promptInvalidName: '名称不能包含路径分隔符或相对路径符号',
    deleteTitle: (sideLabel) => `确认删除（${sideLabel}）`,
    deleteWarning: (count, hasDir) =>
      `即将永久删除以下 ${count} 个项目，此操作不可撤销：${hasDir ? '（包含文件夹，将递归删除其全部子内容）' : ''}`,
    deleteMoreItems: (remaining) => `...以及其余 ${remaining} 项`,
    deleteFailed: (error) => `删除失败：${error}`,
    closeWindow: '关闭窗口',
    confirmDelete: '确认删除',
    chmodTitle: '修改权限 (chmod)',
    chmodModeLabel: '八进制权限模式（如 644、755、0600）',
    chmodPreview: (preview) => `权限预览：${preview ?? '格式无效'}`,
    chmodApplying: '应用中...',
    chmodApply: '应用权限',
    passwordPromptTitle: '输入 SSH 登录密码',
    passwordPromptConnecting: (hostName, targetLabel) => `正在连接 ${hostName}（${targetLabel}）`,
    passwordLabel: '密码',
    passwordPlaceholder: '请输入 SSH 密码',
    showPassword: '显示密码',
    hidePassword: '隐藏密码',
    rememberPassword: '安全记住密码（保存到系统加密凭据库）',
    confirmAndConnect: '确定并连接'
  },
  transfer: {
    title: '传输队列',
    empty: '暂无传输任务',
    pauseAll: '全部暂停',
    resumeAll: '全部恢复',
    clearCompleted: '清理已完成',
    pause: '暂停',
    resume: '恢复',
    cancel: '取消',
    retry: '重试',
    filterAll: (count) => `全部 (${count})`,
    filterActive: (count) => `进行中 (${count})`,
    filterError: (count) => `失败 (${count})`,
    filterCompleted: (count) => `已结束 (${count})`,
    dirUpload: '↑ 上传',
    dirDownload: '↓ 下载',
    statusVerifying: '正在校验完整性',
    statusQueued: '排队中',
    statusActive: '传输中',
    statusPaused: '已暂停',
    statusCompleted: '已完成',
    statusSkipped: '已跳过',
    statusError: '失败',
    statusCancelled: '已取消',
    verifiedProgress: (hostName, done, total) => `${hostName} · 已校验 ${done} / ${total}`,
    integrityCheckTag: ' · 完整性校验',
    collapseDrawerTooltip: '点击折叠传输队列',
    expandDrawerTooltip: '点击展开传输队列',
    collapse: '折叠',
    expand: '展开',
    stripActive: (active) => `活动 ${active}`,
    stripVerifyingAll: (count) => `（校验中 ${count}）`,
    stripVerifyingPartial: (count, pct) => `（校验中 ${count} · ${pct}%）`,
    stripQueued: (count) => ` / 排队 ${count}`,
    stripPaused: (count) => ` / 暂停 ${count}`,
    stripError: (count) => `失败 ${count}`,
    stripCompleted: (count) => `成功 ${count}`,
    stripSkipped: (count) => `跳过 ${count}`,
    conflictTitle: '检测到目标文件已存在',
    conflictRemoteTarget: (hostName) => `远程主机「${hostName}」`,
    conflictLocalTarget: '本地电脑',
    conflictDesc: (targetSide, count) => `在 ${targetSide} 检测到 ${count} 个同名目标文件。请选择处理策略：`,
    conflictSizes: (src, tgt, mtime) => `源文件：${src} → 目标现有：${tgt}（修改于 ${mtime}）`,
    conflictRenameHint: '若选择自动重命名，将保存为：',
    conflictCancelAction: '取消操作',
    conflictBackupOverwrite: '先备份 .bak 再覆盖',
    conflictOverwrite: '直接覆盖',
    conflictRename: '自动重命名保留两者',
    conflictSkip: '跳过冲突文件',
    queueCompleteTitle: 'Orca SFTP 传输完成',
    queueCompleteBody: (ok, err, skipped = 0) => {
      const parts = [`成功 ${ok} 项`]
      if (skipped > 0) parts.push(`跳过 ${skipped} 项`)
      if (err > 0) parts.push(`失败 ${err} 项`)
      return `传输队列已结束：${parts.join('，')}`
    }
  },
  editor: {
    title: '快速编辑',
    save: '保存 (Ctrl+S)',
    saving: '保存中...',
    saved: '已保存',
    unsaved: '有未保存更改',
    reloaded: '已重新加载最新内容',
    lineEndingTooltip: '换行符',
    closeConfirm: '当前文件有未保存的修改，确定放弃并关闭吗？',
    continueEditing: '继续编辑',
    discardAndClose: '放弃并关闭',
    conflictDeleted: '目标文件在编辑期间已被删除或移动，是否按当前内容重新创建？',
    conflictTooLarge: '目标文件已发生变化且超过可校验大小上限，无法自动核对差异。',
    conflictModified: '目标文件在编辑期间已被其他程序修改，直接保存将覆盖他人更改。',
    tryReload: '尝试重新加载',
    reloadLatest: '重新加载最新内容',
    recreateFile: '重新创建文件',
    overwriteAnyway: '仍然覆盖保存',
    sessionClosed: '编辑器会话已关闭',
    tooLarge: (sizeKB, maxKB) => `文件过大（${sizeKB} KB），超过快速编辑器上限（${maxKB} KB）`,
    binaryRejected: '检测到二进制文件内容，无法在文本编辑器中打开'
  },
  tail: {
    title: '实时日志追踪',
    filterPlaceholder: '关键字过滤...',
    pauseScroll: '暂停滚动',
    resumeScroll: '继续滚动',
    wrapLines: '自动换行',
    clear: '清空视图',
    stop: '停止追踪',
    running: '追踪中',
    stopped: '已停止',
    closeAndStop: '关闭并停止追踪',
    lineCount: (filtered, total) => `共 ${filtered} / ${total} 行`,
    noMatchingLines: '暂无匹配日志输出...'
  },
  toasts: {
    bootstrapFailed: (err) => `初始化失败：${err}`,
    connectedTo: (hostName) => `已连接到 ${hostName}`,
    connectFailed: (err) => `连接失败：${err}`,
    trustedAndConnected: (hostName) => `已信任并连接到 ${hostName}`,
    hostKeyConnectFailed: (err) => `指纹确认连接失败：${err}`,
    disconnected: '已断开远程连接',
    disconnectFailed: (err) => `断开失败：${err}`,
    hostsRefreshed: '已刷新主机列表',
    hostsRefreshFailed: (err) => `刷新主机失败：${err}`,
    hostSaved: (name) => `已保存主机「${name}」`,
    hostDeleted: '已删除主机配置',
    bookmarkAdded: (label) => `已收藏目录：${label}`,
    bookmarkAddFailed: (err) => `收藏失败：${err}`,
    bookmarkRemoveFailed: (err) => `删除书签失败：${err}`,
    targetDirNotReady: '目标目录尚未就绪',
    enqueuedTransfer: (dir, count) => `已加入${dir === 'upload' ? '上传' : '下载'}队列（${count} 项）`,
    enqueueTransferFailed: (err) => `创建传输任务失败：${err}`,
    transferSubmitted: '已提交传输队列',
    transferSubmitFailed: (err) => `提交传输失败：${err}`,
    queueActionFailed: (err) => `队列操作失败：${err}`,
    folderCreated: (name) => `已新建文件夹「${name}」`,
    fileCreated: (name) => `已新建文件「${name}」`,
    renamedTo: (name) => `已重命名为「${name}」`,
    deletedItems: (count) => `已删除 ${count} 个项目`,
    deleteFailed: (err) => `删除失败：${err}`,
    chmodUpdated: (mode) => `已将权限更新为 ${mode}`,
    chmodFailed: (err) => `修改权限失败：${err}`,
    tailStartFailed: (err) => `启动日志追踪失败：${err}`,
    pathCopied: '已复制路径到剪贴板',
    pathFallback: (targetPath) => `路径：${targetPath}`,
    languageSwitchFailed: (err) => `切换语言失败：${err}`
  },
  statusBar: {
    activeText: (activeCount, pct) => `SFTP ${activeCount} 传输中 ${pct}%`,
    activeTooltip: (connected, active, queued, speed) =>
      `已连接 ${connected} 台主机 · 活动 ${active} · 排队 ${queued} · 速率 ${speed}/s · 点击打开 SFTP 主面板`,
    errorText: (errorCount) => `SFTP ${errorCount} 失败`,
    errorTooltip: (connected, errorCount) =>
      `已连接 ${connected} 台主机 · ${errorCount} 项传输失败 · 点击打开 SFTP 主面板`,
    connectedTooltip: (connected) => `已连接 ${connected} 台远程主机 · 点击打开 SFTP 主面板`,
    idleTooltip: 'Orca SFTP — 点击在主面板打开',
    statusSummaryTitle: 'Orca SFTP 状态摘要',
    statusSummaryBody: (connected, active, queued, paused, errors) =>
      `已连接主机：${connected} 台｜传输中：${active}｜排队：${queued}｜暂停：${paused}｜失败：${errors}`,
    refreshedHostsBody: (count) => `已刷新主机列表，共发现 ${count} 台主机`
  },
  errors: {
    alreadyExists: (name) => `目标已存在，禁止静默覆盖：${name}`,
    pathTraversal: (name) => `拒绝不安全的路径穿越文件名：${name}`,
    invalidWindowsName: (seg) => `文件名包含 Windows 不支持的字符或保留设备名：${seg}`,
    hostNotConnected: '远程主机尚未连接，请先建立连接',
    hostNotFound: '未找到指定的主机配置',
    invalidMode: '权限格式无效，请输入 3-4 位八进制数（例如 644 或 0755）',
    noLocalWorkspace: '未找到可用的本地 Orca 工作区，请先在 Orca 中打开一个本地项目或工作区',
    remotePathMissing: (remotePath) => `远程路径不存在：${remotePath}`,
    emptyLocalDeletePath: '拒绝删除空路径',
    deleteLocalRootForbidden: (resolved) => `禁止删除磁盘根目录：${resolved}`,
    emptyRemoteDeletePath: '拒绝删除空的远程路径',
    deleteRemoteRootForbidden: (normPath) => `禁止删除远程根目录：${normPath}`,
    fileNotFound: (normPath) => `文件不存在：${normPath}`,
    authPasswordDisabled: (methods, username) =>
      `认证失败：服务器仅允许 [${methods.join(', ')}]，未开启密码登录（当前账号：${username}）`,
    authPasswordRejected: (username, methods) =>
      `认证失败：账号 ${username} 密码被服务器拒绝（服务器支持：${methods.join(', ')}）`,
    sshConnectionClosed: (hostName) => `SSH 连接已关闭：${hostName}`,
    remoteReadInterrupted: '读取远程文件中断，连接已关闭',
    remoteStatTypeFailed: (inputPath, reason) => `无法检测目标文件类型（${inputPath}），为保护文件安全已中止保存：${reason}`,
    remoteSymlinkResolveFailed: (inputPath) => `无法解析符号链接真实目标路径（${inputPath}），为保护软链接已中止保存`,
    remoteVerifyInterrupted: '校验远程文件版本中断',
    remoteWriteTempInterrupted: '写入远程临时文件中断，连接已关闭',
    remoteVerifyTempStatFailed: (reason) => `无法校验临时文件状态：${reason}`,
    remoteTempIncomplete: (expected, actual) =>
      `临时文件写入不完整（期望 ${expected} 字节，实际 ${actual} 字节），已中止保存以防文件损坏`,
    remoteVerifyTempReadFailed: (reason) => `读取临时文件校验失败：${reason}`,
    remoteVerifyTempReadClosed: '校验临时文件读取流异常关闭',
    remoteTempHashMismatch: '临时文件写入内容校验不一致（SHA-256 不匹配），已中止保存以防文件损坏',
    remoteChownFailed: (origUid, origGid, curUid, curGid, reason) =>
      `恢复原文件所有者失败（原 ${origUid}:${origGid}，当前 ${curUid}:${curGid}），为防止改变文件归属已中止保存：${reason}`,
    remoteChmodFailed: (reason) => `恢复原文件权限失败：${reason}`,
    remoteSaveCommitRollbackFailed: (prevPath, reason) =>
      `保存替换失败且自动回滚失败，原文件已保留在：${prevPath}（原因：${reason}）`,
    remoteSaveCommitRestored: (reason) => `保存替换失败（已自动恢复原文件）：${reason}`,
    remoteTailEarlyExit: '远程 tail 进程异常提前退出',
    remoteTailExitCode: (code) => `tail 进程退出（代码 ${code}）`,
    jumpHostClosed: (jumpName) => `跳板机（${jumpName}）连接已关闭`,
    jumpHostForwardFailed: (jumpName, reason) => `跳板机（${jumpName}）转发连接失败：${reason}`,
    sftpInitClosed: '初始化 SFTP 子系统时 SSH 连接已关闭',
    localFileDeletedOrMoved: '文件已被删除或移动',
    editorConflictDeleted: (isRemote, stage) => {
      const stageLabel = stage === 'editing' ? '编辑期间' : '保存期间'
      return `EDITOR_CONFLICT:${isRemote ? '远程' : ''}文件在${stageLabel}已被删除或移动，请确认是否重新创建`
    },
    editorConflictTooLarge: (isRemote) =>
      `EDITOR_CONFLICT:${isRemote ? '远程' : ''}文件已发生变化且超过可校验大小上限，请重新加载或确认覆盖`,
    editorConflictModified: (isRemote, stage) => {
      const stageLabel = stage === 'editing' ? '编辑期间' : '保存期间'
      return `EDITOR_CONFLICT:${isRemote ? '远程' : ''}文件在${stageLabel}已被其他程序修改`
    },
    editorConflictRecreated: (isRemote) =>
      `EDITOR_CONFLICT:${isRemote ? '远程' : ''}目标文件已被其他程序重新创建，请重新加载或确认覆盖`,
    transferResumeVerifyReadFailed: (reason) =>
      `续传前无法读取文件进行完整性校验（${reason}），已保留已有进度，请重试`,
    transferPartSizeMismatch: (expected, actual) =>
      `临时文件完整性校验失败（期望 ${expected} 字节，实际 ${actual} 字节），已中止提交`,
    transferSourceChanged: '源文件在传输过程中发生了变化，已中止提交以防数据不一致，请重试',
    transferSourceContentChanged: '源文件在传输过程中内容已发生变化（完整性校验不一致），已中止提交以防文件损坏，请重试',
    transferVerifyReadFailed: (reason) => `无法读取文件进行完整性校验（${reason}），已中止提交`,
    transferEmptyWriteClosed: '写入空文件时连接异常关闭',
    transferReadStreamClosed: '读取流异常关闭，传输已中断',
    transferWriteStreamClosed: '写入流异常关闭，传输已中断',
    transferCommitRollbackFailed: (bakPath, reason) =>
      `提交新文件失败且自动回滚失败，原文件备份安全保留在：${bakPath}（原因：${reason}）`,
    transferCommitRestored: (reason) => `提交新文件失败（已自动恢复原文件）：${reason}`,
    transferOverwriteRollbackFailed: (prevBackupPath, reason) =>
      `覆盖提交失败且恢复原文件失败，原文件已保留在临时备份：${prevBackupPath}（原因：${reason}）`,
    transferOverwriteRestored: (reason) => `覆盖提交失败（已自动恢复原文件）：${reason}`,
    transferShortRead: (remaining) => `读取字节不足（尚缺 ${remaining} 字节）`,
    transferVerifyStreamClosed: '校验读取流异常关闭',
    transferReadSourceFailed: '读取源文件失败',
    transferReadPartFailed: '读取临时文件失败'
  }
}

export const EN_MESSAGES: Messages = {
  appTitle: 'Orca SFTP',
  statusBarIdle: 'SFTP',
  common: {
    confirm: 'Confirm',
    cancel: 'Cancel',
    close: 'Close',
    closeEsc: 'Close (ESC)',
    processing: 'Processing...',
    saving: 'Saving...',
    deleting: 'Deleting...',
    show: 'Show',
    hide: 'Hide',
    local: 'Local',
    remote: 'Remote',
    unknown: 'unknown'
  },
  language: {
    switchTooltip: (nextLocale) => (nextLocale === 'zh-CN' ? '切换语言为简体中文' : 'Switch language to English'),
    shortLabel: '中文'
  },
  tabs: {
    local: 'Local',
    remote: 'Remote',
    transfers: 'Transfers'
  },
  layout: {
    tabs: 'Tabs',
    split: 'Split View',
    narrowAutoTabs: (bp) => `Container narrower than ${bp}px; switched to Tabs view automatically`,
    switchToTabs: 'Switch to Tabs view',
    switchToSplit: 'Switch to Split view',
    dragResizeTooltip: 'Drag to resize split panes'
  },
  host: {
    localLabel: 'Local Computer',
    selectHost: 'Select remote host...',
    manageHosts: 'Manage Hosts',
    refreshHosts: 'Refresh Hosts',
    connect: 'Connect',
    disconnect: 'Disconnect',
    connected: 'Connected',
    connecting: 'Connecting...',
    disconnected: 'Disconnected',
    skippedFingerprintBadge: 'Fingerprint Check Skipped',
    skippedFingerprintShort: 'No HostKey',
    sourceOrca: 'Orca Hosts',
    sourceSshConfig: 'SSH Config',
    sourceManual: 'Manual',
    addHost: 'Add Host',
    editHost: 'Edit Host',
    deleteHost: 'Delete Host',
    ignoreHostKeyLabel: 'Ignore host key mismatch (for swapping field devices on the same IP)',
    ignoreHostKeyHint: 'Applies only to this connection. Connects directly without writing to known_hosts.',
    noHosts: 'No hosts available',
    noHostsHint: 'Click "Add Host" above to create a manual connection',
    readOnlyHint:
      'This host was discovered automatically and is read-only. Create a manual copy to customize host-key policy, port, or credentials.',
    cloneToManual: 'Duplicate as Manual Host',
    customSuffix: '(Custom)',
    confirmDeleteInline: 'Delete this host?',
    fieldSource: 'Source',
    fieldAddress: 'Address',
    fieldAuthType: 'Auth Type',
    fieldIdentityFile: 'Identity File',
    fieldProxyJump: 'ProxyJump',
    fieldDefaultRemotePath: 'Default Path',
    labelName: 'Connection Name *',
    placeholderName: 'e.g. Field Controller 01',
    labelHostname: 'Host (IP / Domain) *',
    labelPort: 'Port *',
    labelUsername: 'Username *',
    labelAuthType: 'Auth Type',
    authAgent: 'SSH Agent / Default Key',
    authKey: 'Private Key File',
    authPassword: 'Password',
    labelIdentityFile: 'Private Key Path',
    placeholderIdentityFile: 'e.g. ~/.ssh/id_ed25519',
    labelPassphrase: (hasSecret) => `Key Passphrase (optional${hasSecret ? ', leave blank to keep saved' : ''})`,
    placeholderPassphraseSaved: '•••••••• (saved securely)',
    placeholderPassphraseEmpty: 'Leave blank if unencrypted',
    labelPassword: (hasSecret) => `Password${hasSecret ? ' (leave blank to keep saved)' : ''}`,
    placeholderPasswordSaved: '•••••••• (saved securely)',
    placeholderPasswordEmpty: 'Enter password',
    clearSavedSecret: 'Clear saved password / passphrase',
    labelProxyJump: 'ProxyJump (optional)',
    labelDefaultRemotePath: 'Default Remote Path (optional)',
    saveChanges: 'Save Changes',
    submitAddHost: 'Add Host',
    errNameRequired: 'Please enter a connection name',
    errHostnameRequired: 'Please enter a host IP or domain',
    errUsernameRequired: 'Please enter a username',
    errInvalidPort: 'Port must be an integer between 1 and 65535'
  },
  hostKey: {
    unknownTitle: 'First Connection: Verify Remote Host Key',
    mismatchTitle: 'Warning: Remote Host Key Has Changed',
    unknownDesc:
      'This host is not yet recorded in known_hosts. Verify its fingerprint before trusting and connecting.',
    mismatchDesc:
      'The remote host public key does not match the record in known_hosts! If you intentionally swapped a device on the same IP, replace the fingerprint below; otherwise cancel to guard against MITM attacks.',
    trustAndConnect: 'Trust & Connect',
    replaceAndReconnect: 'Device Replaced: Update Fingerprint & Reconnect',
    cancel: 'Cancel Connection',
    targetHostLabel: 'Target Host',
    previousFingerprintLabel: 'Recorded Fingerprint in known_hosts',
    newFingerprintLabel: 'New Fingerprint Presented by Host',
    remoteFingerprintLabel: 'Remote Host Public Key Fingerprint',
    knownHostsInfo: (knownHostsPath, hostKeyTarget) => `known_hosts: ${knownHostsPath} (key: ${hostKeyTarget})`
  },
  browser: {
    up: 'Parent Directory',
    home: 'Home Directory',
    workspace: 'Workspace',
    workspaceJumpTooltip: (label, wp) => `Go to ${label ? `"${label}"` : 'active workspace'}: ${wp}`,
    workspaceUnavailableTooltip: 'No associated workspace path for this side',
    refresh: 'Refresh',
    bookmarks: 'Bookmarks',
    addBookmark: 'Bookmark Current Directory',
    removeBookmark: 'Remove Bookmark',
    noBookmarks: 'No bookmarks yet',
    filterPlaceholder: 'Filter current directory...',
    clearFilter: 'Clear filter',
    showHidden: 'Show hidden files',
    emptyDir: 'Directory is empty',
    noFilterMatch: 'No files match the current filter',
    loadingDir: 'Loading directory...',
    notConnectedHint: 'Select and connect to a remote host first',
    hostNotConnectedBanner: (hostName) => `Not connected to "${hostName}". Click "Connect" above.`,
    nameCol: 'Name',
    sizeCol: 'Size',
    mtimeCol: 'Modified',
    modeCol: 'Mode',
    uploadSelected: 'Upload Selected',
    downloadSelected: 'Download Selected',
    selectedCount: (count) => `${count} selected`,
    clearSelection: 'Clear Selection',
    openFolder: 'Open Folder',
    newFolder: 'New Folder',
    newFile: 'New File',
    rename: 'Rename',
    chmod: 'Change Permissions (chmod)',
    copyPath: 'Copy Path',
    quickEdit: 'Quick Edit',
    tailLog: 'Live Log Tail (tail -f)',
    delete: 'Delete',
    localPathPlaceholder: 'Enter local path...',
    remotePathPlaceholder: 'Enter remote path...',
    go: 'Go',
    editPath: 'Edit',
    editPathTooltip: 'Edit path (Ctrl+L)',
    breadcrumbTooltip: 'Click a segment to navigate, or click empty space to edit path (Ctrl+L)',
    folderNameLabel: 'Folder Name',
    fileNameLabel: 'File Name',
    newNameLabel: 'New Name',
    fallbackNotice: (path) => `Directory not found: ${path}. Returned to home directory.`
  },
  modals: {
    promptEmptyName: 'Name cannot be empty',
    promptInvalidName: 'Name cannot contain path separators or relative segments',
    deleteTitle: (sideLabel) => `Confirm Delete (${sideLabel})`,
    deleteWarning: (count, hasDir) =>
      `Permanently delete ${count} item(s)? This cannot be undone.${hasDir ? ' (Folders will be deleted recursively.)' : ''}`,
    deleteMoreItems: (remaining) => `...and ${remaining} more item(s)`,
    deleteFailed: (error) => `Delete failed: ${error}`,
    closeWindow: 'Close Window',
    confirmDelete: 'Confirm Delete',
    chmodTitle: 'Change Permissions (chmod)',
    chmodModeLabel: 'Octal Mode (e.g. 644, 755, 0600)',
    chmodPreview: (preview) => `Preview: ${preview ?? 'Invalid mode'}`,
    chmodApplying: 'Applying...',
    chmodApply: 'Apply',
    passwordPromptTitle: 'Enter SSH Password',
    passwordPromptConnecting: (hostName, targetLabel) => `Connecting to ${hostName} (${targetLabel})`,
    passwordLabel: 'Password',
    passwordPlaceholder: 'Enter SSH password',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    rememberPassword: 'Remember password securely (OS-encrypted secrets store)',
    confirmAndConnect: 'Connect'
  },
  transfer: {
    title: 'Transfers',
    empty: 'No transfers',
    pauseAll: 'Pause All',
    resumeAll: 'Resume All',
    clearCompleted: 'Clear Finished',
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    retry: 'Retry',
    filterAll: (count) => `All (${count})`,
    filterActive: (count) => `Active (${count})`,
    filterError: (count) => `Failed (${count})`,
    filterCompleted: (count) => `Finished (${count})`,
    dirUpload: '↑ Upload',
    dirDownload: '↓ Download',
    statusVerifying: 'Verifying Integrity',
    statusQueued: 'Queued',
    statusActive: 'Transferring',
    statusPaused: 'Paused',
    statusCompleted: 'Completed',
    statusSkipped: 'Skipped',
    statusError: 'Failed',
    statusCancelled: 'Cancelled',
    verifiedProgress: (hostName, done, total) => `${hostName} · Verified ${done} / ${total}`,
    integrityCheckTag: ' · Integrity Check',
    collapseDrawerTooltip: 'Collapse transfer queue',
    expandDrawerTooltip: 'Expand transfer queue',
    collapse: 'Collapse',
    expand: 'Expand',
    stripActive: (active) => `Active ${active}`,
    stripVerifyingAll: (count) => ` (Verifying ${count})`,
    stripVerifyingPartial: (count, pct) => ` (Verifying ${count} · ${pct}%)`,
    stripQueued: (count) => ` / Queued ${count}`,
    stripPaused: (count) => ` / Paused ${count}`,
    stripError: (count) => `Failed ${count}`,
    stripCompleted: (count) => `Done ${count}`,
    stripSkipped: (count) => `Skipped ${count}`,
    conflictTitle: 'Target File Already Exists',
    conflictRemoteTarget: (hostName) => `remote host "${hostName}"`,
    conflictLocalTarget: 'Local Computer',
    conflictDesc: (targetSide, count) => `Found ${count} conflicting file(s) on ${targetSide}. Choose an action:`,
    conflictSizes: (src, tgt, mtime) => `Source: ${src} → Existing: ${tgt} (modified ${mtime})`,
    conflictRenameHint: 'If renamed, will save as: ',
    conflictCancelAction: 'Cancel',
    conflictBackupOverwrite: 'Backup .bak & Overwrite',
    conflictOverwrite: 'Overwrite',
    conflictRename: 'Auto Rename',
    conflictSkip: 'Skip',
    queueCompleteTitle: 'Orca SFTP Transfers Finished',
    queueCompleteBody: (ok, err, skipped = 0) => {
      const parts = [`${ok} succeeded`]
      if (skipped > 0) parts.push(`${skipped} skipped`)
      if (err > 0) parts.push(`${err} failed`)
      return `Transfer queue finished: ${parts.join(', ')}`
    }
  },
  editor: {
    title: 'Quick Edit',
    save: 'Save (Ctrl+S)',
    saving: 'Saving...',
    saved: 'Saved',
    unsaved: 'Unsaved changes',
    reloaded: 'Reloaded latest content',
    lineEndingTooltip: 'Line Ending',
    closeConfirm: 'You have unsaved changes. Discard and close?',
    continueEditing: 'Keep Editing',
    discardAndClose: 'Discard & Close',
    conflictDeleted: 'The target file was deleted or moved while editing. Recreate it with your current content?',
    conflictTooLarge: 'The target file changed and now exceeds the verification size limit.',
    conflictModified: 'The target file was modified externally while editing. Saving will overwrite those changes.',
    tryReload: 'Try Reload',
    reloadLatest: 'Reload Latest',
    recreateFile: 'Recreate File',
    overwriteAnyway: 'Overwrite Anyway',
    sessionClosed: 'Editor session is closed',
    tooLarge: (sizeKB, maxKB) => `File is too large (${sizeKB} KB), exceeding quick editor limit (${maxKB} KB)`,
    binaryRejected: 'Binary file detected; cannot open in text editor'
  },
  tail: {
    title: 'Live Log Tail',
    filterPlaceholder: 'Filter keyword...',
    pauseScroll: 'Pause Scroll',
    resumeScroll: 'Resume Scroll',
    wrapLines: 'Wrap Lines',
    clear: 'Clear',
    stop: 'Stop',
    running: 'Running',
    stopped: 'Stopped',
    closeAndStop: 'Close & stop tail',
    lineCount: (filtered, total) => `${filtered} / ${total} lines`,
    noMatchingLines: 'No matching log output...'
  },
  toasts: {
    bootstrapFailed: (err) => `Initialization failed: ${err}`,
    connectedTo: (hostName) => `Connected to ${hostName}`,
    connectFailed: (err) => `Connection failed: ${err}`,
    trustedAndConnected: (hostName) => `Trusted host key and connected to ${hostName}`,
    hostKeyConnectFailed: (err) => `Failed to connect after confirming host key: ${err}`,
    disconnected: 'Disconnected from remote host',
    disconnectFailed: (err) => `Disconnect failed: ${err}`,
    hostsRefreshed: 'Host list refreshed',
    hostsRefreshFailed: (err) => `Failed to refresh hosts: ${err}`,
    hostSaved: (name) => `Saved host "${name}"`,
    hostDeleted: 'Deleted host configuration',
    bookmarkAdded: (label) => `Bookmarked directory: ${label}`,
    bookmarkAddFailed: (err) => `Failed to add bookmark: ${err}`,
    bookmarkRemoveFailed: (err) => `Failed to remove bookmark: ${err}`,
    targetDirNotReady: 'Target directory is not ready',
    enqueuedTransfer: (dir, count) => `Added ${count} item(s) to ${dir} queue`,
    enqueueTransferFailed: (err) => `Failed to create transfer task: ${err}`,
    transferSubmitted: 'Transfer submitted to queue',
    transferSubmitFailed: (err) => `Failed to submit transfer: ${err}`,
    queueActionFailed: (err) => `Queue action failed: ${err}`,
    folderCreated: (name) => `Created folder "${name}"`,
    fileCreated: (name) => `Created file "${name}"`,
    renamedTo: (name) => `Renamed to "${name}"`,
    deletedItems: (count) => `Deleted ${count} item(s)`,
    deleteFailed: (err) => `Delete failed: ${err}`,
    chmodUpdated: (mode) => `Updated permissions to ${mode}`,
    chmodFailed: (err) => `Failed to update permissions: ${err}`,
    tailStartFailed: (err) => `Failed to start log tail: ${err}`,
    pathCopied: 'Path copied to clipboard',
    pathFallback: (targetPath) => `Path: ${targetPath}`,
    languageSwitchFailed: (err) => `Failed to switch language: ${err}`
  },
  statusBar: {
    activeText: (activeCount, pct) => `SFTP ${activeCount} active ${pct}%`,
    activeTooltip: (connected, active, queued, speed) =>
      `${connected} host(s) connected · ${active} active · ${queued} queued · ${speed}/s · Click to open Orca SFTP`,
    errorText: (errorCount) => `SFTP ${errorCount} failed`,
    errorTooltip: (connected, errorCount) =>
      `${connected} host(s) connected · ${errorCount} failed transfer(s) · Click to open Orca SFTP`,
    connectedTooltip: (connected) => `${connected} remote host(s) connected · Click to open Orca SFTP`,
    idleTooltip: 'Orca SFTP — Click to open in main editor',
    statusSummaryTitle: 'Orca SFTP Status',
    statusSummaryBody: (connected, active, queued, paused, errors) =>
      `Connected: ${connected} | Active: ${active} | Queued: ${queued} | Paused: ${paused} | Failed: ${errors}`,
    refreshedHostsBody: (count) => `Host list refreshed (${count} host(s) found)`
  },
  errors: {
    alreadyExists: (name) => `Target already exists; silent overwrite blocked: ${name}`,
    pathTraversal: (name) => `Blocked unsafe path traversal entry: ${name}`,
    invalidWindowsName: (seg) => `Filename contains unsupported Windows characters or reserved device name: ${seg}`,
    hostNotConnected: 'Remote host is not connected',
    hostNotFound: 'Host configuration not found',
    invalidMode: 'Invalid mode. Enter a 3–4 digit octal value (e.g. 644 or 0755).',
    noLocalWorkspace: 'No local Orca workspace found. Open a local project or folder in Orca first.',
    remotePathMissing: (remotePath) => `Remote path does not exist: ${remotePath}`,
    emptyLocalDeletePath: 'Refusing to delete an empty path',
    deleteLocalRootForbidden: (resolved) => `Refusing to delete drive/root directory: ${resolved}`,
    emptyRemoteDeletePath: 'Refusing to delete an empty remote path',
    deleteRemoteRootForbidden: (normPath) => `Refusing to delete remote root directory: ${normPath}`,
    fileNotFound: (normPath) => `File does not exist: ${normPath}`,
    authPasswordDisabled: (methods, username) =>
      `Authentication failed: server only allows [${methods.join(', ')}] and password login is disabled (user: ${username})`,
    authPasswordRejected: (username, methods) =>
      `Authentication failed: password rejected for user ${username} (server supports: ${methods.join(', ')})`,
    sshConnectionClosed: (hostName) => `SSH connection closed: ${hostName}`,
    remoteReadInterrupted: 'Remote file read interrupted: connection closed',
    remoteStatTypeFailed: (inputPath, reason) =>
      `Could not inspect target file type (${inputPath}); save aborted for safety: ${reason}`,
    remoteSymlinkResolveFailed: (inputPath) =>
      `Could not resolve real symlink target (${inputPath}); save aborted to protect symlink`,
    remoteVerifyInterrupted: 'Remote file version check interrupted',
    remoteWriteTempInterrupted: 'Writing remote temporary file interrupted: connection closed',
    remoteVerifyTempStatFailed: (reason) => `Failed to stat temporary file: ${reason}`,
    remoteTempIncomplete: (expected, actual) =>
      `Temporary file write incomplete (expected ${expected} bytes, got ${actual} bytes); save aborted`,
    remoteVerifyTempReadFailed: (reason) => `Failed to read temporary file for verification: ${reason}`,
    remoteVerifyTempReadClosed: 'Temporary file verification stream closed unexpectedly',
    remoteTempHashMismatch: 'Temporary file SHA-256 verification mismatch; save aborted to prevent corruption',
    remoteChownFailed: (origUid, origGid, curUid, curGid, reason) =>
      `Failed to restore file ownership (expected ${origUid}:${origGid}, got ${curUid}:${curGid}); save aborted: ${reason}`,
    remoteChmodFailed: (reason) => `Failed to restore file permissions: ${reason}`,
    remoteSaveCommitRollbackFailed: (prevPath, reason) =>
      `Commit failed and automatic rollback failed; original file preserved at: ${prevPath} (${reason})`,
    remoteSaveCommitRestored: (reason) => `Commit failed (original file restored automatically): ${reason}`,
    remoteTailEarlyExit: 'Remote tail process exited unexpectedly',
    remoteTailExitCode: (code) => `tail process exited (code ${code})`,
    jumpHostClosed: (jumpName) => `Jump host (${jumpName}) connection closed`,
    jumpHostForwardFailed: (jumpName, reason) => `Jump host (${jumpName}) port forwarding failed: ${reason}`,
    sftpInitClosed: 'SSH connection closed while initializing SFTP subsystem',
    localFileDeletedOrMoved: 'File was deleted or moved',
    editorConflictDeleted: (isRemote, stage) =>
      `EDITOR_CONFLICT:${isRemote ? 'Remote ' : ''}file was deleted or moved while ${stage}; confirm whether to recreate it`,
    editorConflictTooLarge: (isRemote) =>
      `EDITOR_CONFLICT:${isRemote ? 'Remote ' : ''}file changed and now exceeds the verification size limit; reload or confirm overwrite`,
    editorConflictModified: (isRemote, stage) =>
      `EDITOR_CONFLICT:${isRemote ? 'Remote ' : ''}file was modified externally while ${stage}`,
    editorConflictRecreated: (isRemote) =>
      `EDITOR_CONFLICT:${isRemote ? 'Remote ' : ''}target file was recreated externally; reload or confirm overwrite`,
    transferResumeVerifyReadFailed: (reason) =>
      `Could not read file to verify integrity before resume (${reason}); existing progress preserved, please retry`,
    transferPartSizeMismatch: (expected, actual) =>
      `Temporary file integrity check failed (expected ${expected} bytes, got ${actual} bytes); commit aborted`,
    transferSourceChanged: 'Source file changed during transfer; commit aborted to prevent inconsistency, please retry',
    transferSourceContentChanged:
      'Source file content changed during transfer (integrity check mismatch); commit aborted to prevent corruption, please retry',
    transferVerifyReadFailed: (reason) => `Could not read file for integrity verification (${reason}); commit aborted`,
    transferEmptyWriteClosed: 'Connection closed unexpectedly while writing empty file',
    transferReadStreamClosed: 'Read stream closed unexpectedly; transfer aborted',
    transferWriteStreamClosed: 'Write stream closed unexpectedly; transfer aborted',
    transferCommitRollbackFailed: (bakPath, reason) =>
      `Commit failed and automatic rollback failed; original backup preserved at: ${bakPath} (${reason})`,
    transferCommitRestored: (reason) => `Commit failed (original file restored automatically): ${reason}`,
    transferOverwriteRollbackFailed: (prevBackupPath, reason) =>
      `Overwrite commit failed and rollback failed; original file preserved at: ${prevBackupPath} (${reason})`,
    transferOverwriteRestored: (reason) => `Overwrite commit failed (original file restored automatically): ${reason}`,
    transferShortRead: (remaining) => `Unexpected short read (${remaining} bytes remaining)`,
    transferVerifyStreamClosed: 'Verification read stream closed unexpectedly',
    transferReadSourceFailed: 'Failed to read source file',
    transferReadPartFailed: 'Failed to read temporary file'
  }
}

const CATALOG: Record<ResolvedLocale, Messages> = {
  'zh-CN': ZH_CN_MESSAGES,
  en: EN_MESSAGES
}

let currentLocale: ResolvedLocale = 'zh-CN'

export function normalizeLanguageSetting(raw: unknown): LanguageSetting {
  if (raw === 'zh-CN' || raw === 'en' || raw === 'auto') return raw
  return 'auto'
}

export function resolveLocale(setting: LanguageSetting | undefined, hostLocale?: string | null): ResolvedLocale {
  if (setting === 'zh-CN' || setting === 'en') {
    return setting
  }
  const candidate = (hostLocale ?? '').trim().toLowerCase()
  if (candidate.startsWith('zh')) {
    return 'zh-CN'
  }
  if (candidate) {
    return 'en'
  }
  try {
    const sys = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase()
    return sys.startsWith('zh') ? 'zh-CN' : 'en'
  } catch {
    return 'en'
  }
}

export function setCurrentLocale(locale: ResolvedLocale): void {
  currentLocale = locale
}

export function getCurrentLocale(): ResolvedLocale {
  return currentLocale
}

export function getMessages(locale?: ResolvedLocale): Messages {
  return CATALOG[locale ?? currentLocale]
}

/**
 * 动态代理到当前语言包：
 * - Worker / 共享工具直接访问 MSG.xxx 即可自动跟随 setCurrentLocale()
 * - Panel UI 组件推荐使用 useMessages() 以在语言切换时自动重渲染
 */
export const MSG: Messages = new Proxy({} as Messages, {
  get(_target, prop) {
    return Reflect.get(CATALOG[currentLocale], prop)
  }
})
