export const MSG = {
  appTitle: 'Orca SFTP',
  statusBarIdle: 'SFTP',
  tabs: {
    local: '本地',
    remote: '远程',
    transfers: '传输'
  },
  layout: {
    tabs: '标签视图',
    split: '分栏视图'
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
    sourceOrca: 'Orca 主机',
    sourceSshConfig: 'SSH 配置',
    sourceManual: '手动配置',
    addHost: '新增连接',
    editHost: '编辑连接',
    deleteHost: '删除连接',
    ignoreHostKeyLabel: '忽略主机指纹变更（适用于同 IP 切换多台现场设备）',
    ignoreHostKeyHint: '仅对当前连接生效，开启后换机直连不拦截且不写入本地 known_hosts。'
  },
  hostKey: {
    unknownTitle: '首次连接：确认远程主机指纹',
    mismatchTitle: '警告：远程主机指纹已变更',
    unknownDesc: '该主机尚未记录在本地 known_hosts 中。请在核对指纹后再决定是否信任并继续连接。',
    mismatchDesc: '目标主机的公钥指纹与本地 known_hosts 中的记录不一致！若你正在现场更换同 IP 设备，可点击下方按钮替换指纹并重连；否则请立即取消以防中间人攻击。',
    trustAndConnect: '信任并连接',
    replaceAndReconnect: '确认已更换设备：替换指纹并重连',
    cancel: '取消连接'
  },
  browser: {
    up: '上级目录',
    home: '主目录',
    workspace: '当前工作区',
    refresh: '刷新',
    bookmarks: '书签',
    addBookmark: '收藏当前目录',
    noBookmarks: '暂无目录书签',
    filterPlaceholder: '筛选当前目录...',
    showHidden: '显示隐藏文件',
    emptyDir: '当前目录为空',
    notConnectedHint: '请先选择并连接一台远程主机',
    nameCol: '名称',
    sizeCol: '大小',
    mtimeCol: '修改时间',
    modeCol: '权限',
    uploadSelected: '上传选中项',
    downloadSelected: '下载选中项',
    newFolder: '新建文件夹',
    newFile: '新建文件',
    rename: '重命名',
    chmod: '修改权限 (chmod)',
    copyPath: '复制路径',
    quickEdit: '快速编辑',
    tailLog: '实时追踪日志 (tail -f)',
    delete: '删除',
    fallbackNotice: (path: string) => `目录不存在：${path}，已返回主目录`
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
    statusQueued: '排队中',
    statusActive: '传输中',
    statusPaused: '已暂停',
    statusCompleted: '已完成',
    statusSkipped: '已跳过',
    statusError: '失败',
    statusCancelled: '已取消',
    conflictTitle: '检测到目标文件已存在',
    conflictBackupOverwrite: '先备份 .bak 再覆盖',
    conflictOverwrite: '直接覆盖',
    conflictRename: '自动重命名保留两者',
    conflictSkip: '跳过冲突文件',
    queueCompleteTitle: 'Orca SFTP 传输完成',
    queueCompleteBody: (ok: number, err: number, skipped = 0) => {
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
    closeConfirm: '当前文件有未保存的修改，确定放弃并关闭吗？',
    tooLarge: (sizeKB: number, maxKB: number) => `文件过大（${sizeKB} KB），超过快速编辑器上限（${maxKB} KB）`,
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
    stopped: '已停止'
  },
  errors: {
    alreadyExists: (name: string) => `目标已存在，禁止静默覆盖：${name}`,
    pathTraversal: (name: string) => `拒绝不安全的路径穿越文件名：${name}`,
    hostNotConnected: '远程主机尚未连接，请先建立连接',
    hostNotFound: '未找到指定的主机配置',
    invalidMode: '权限格式无效，请输入 3-4 位八进制数（例如 644 或 0755）'
  }
} as const
