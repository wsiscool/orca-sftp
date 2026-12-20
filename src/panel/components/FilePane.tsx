import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { BookmarkEntry, FileEntry, Side } from '../../shared/types.ts'
import { buildPathBreadcrumbs, formatBytes, formatModeOctal } from '../../shared/file-utils.ts'
import { useMessages } from '../i18n.tsx'

export interface FilePaneProps {
  side: Side
  title: string
  path: string
  entries: FileEntry[]
  loading: boolean
  disabled?: boolean
  disabledHint?: string
  notice?: string | null
  error?: string | null
  showHidden: boolean
  bookmarks: BookmarkEntry[]
  workspacePath?: string | null
  workspaceLabel?: string
  canTransfer: boolean
  onNavigate: (targetPath: string) => void
  onGoHome: () => void
  onRefresh: () => void
  onToggleHidden: () => void
  onDismissNotice: () => void
  onDismissError: () => void
  onAddBookmark: (path: string) => void
  onRemoveBookmark: (id: string) => void
  onTransferSelected: (entries: FileEntry[]) => void
  onCreateFolder: () => void
  onCreateFile: () => void
  onRename: (entry: FileEntry) => void
  onDelete: (entries: FileEntry[]) => void
  onChmod?: (entry: FileEntry) => void
  onQuickEdit: (entry: FileEntry) => void
  onTailLog: (entry: FileEntry) => void
  onCopyPath: (path: string) => void
}

type SortKey = 'name' | 'size' | 'mtime'
type SortDir = 'asc' | 'desc'

interface ContextMenuState {
  x: number
  y: number
  entry: FileEntry | null
}

function getParentPath(currentPath: string, side: Side): string | null {
  const trimmed = currentPath.trim()
  if (!trimmed) return null
  if (side === 'local' && /^\\\\[^\\]+\\[^\\]+[\\/]?$/.test(trimmed)) {
    return null
  }
  if (side === 'remote') {
    const cleaned = trimmed.replace(/\/+$/, '') || '/'
    if (cleaned === '/') return null
    const idx = cleaned.lastIndexOf('/')
    return idx <= 0 ? '/' : cleaned.slice(0, idx)
  }
  // 本地路径兼容 Windows 盘符与 POSIX
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) return null
  if (trimmed === '/') return null
  const isWin = trimmed.includes('\\') || /^[a-zA-Z]:/.test(trimmed)
  const sep = isWin ? '\\' : '/'
  const cleaned = trimmed.replace(/[\\/]+$/, '')
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'))
  if (idx < 0) return null
  if (idx === 0) return '/'
  const parent = cleaned.slice(0, idx)
  if (isWin && /^[a-zA-Z]:$/.test(parent)) {
    return `${parent}${sep}`
  }
  return parent
}

function formatMtime(ms: number): string {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function FilePane({
  side,
  title,
  path,
  entries,
  loading,
  disabled = false,
  disabledHint,
  notice,
  error,
  showHidden,
  bookmarks,
  workspacePath,
  workspaceLabel,
  canTransfer,
  onNavigate,
  onGoHome,
  onRefresh,
  onToggleHidden,
  onDismissNotice,
  onDismissError,
  onAddBookmark,
  onRemoveBookmark,
  onTransferSelected,
  onCreateFolder,
  onCreateFile,
  onRename,
  onDelete,
  onChmod,
  onQuickEdit,
  onTailLog,
  onCopyPath
}: FilePaneProps) {
  const msg = useMessages()
  const [pathDraft, setPathDraft] = useState(path)
  const [editingPath, setEditingPath] = useState(false)
  const [filterText, setFilterText] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('name')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [lastAnchorPath, setLastAnchorPath] = useState<string | null>(null)
  const [bookmarksOpen, setBookmarksOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [paneWidth, setPaneWidth] = useState(480)

  const paneRef = useRef<HTMLDivElement>(null)
  const tableWrapRef = useRef<HTMLDivElement>(null)
  const pathInputRef = useRef<HTMLInputElement>(null)
  const breadcrumbWrapRef = useRef<HTMLDivElement>(null)
  const filterInputRef = useRef<HTMLInputElement>(null)
  const bookmarkAnchorRef = useRef<HTMLDivElement>(null)
  const contextMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!lastAnchorPath || !tableWrapRef.current) return
    const rows = tableWrapRef.current.querySelectorAll('tbody tr')
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i] as HTMLElement
      if (row.dataset.path === lastAnchorPath) {
        row.scrollIntoView({ block: 'nearest' })
        break
      }
    }
  }, [lastAnchorPath])

  useEffect(() => {
    const el = paneRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w && w > 0) setPaneWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const showMtimeCol = paneWidth >= 380
  const showModeCol = side === 'remote' && paneWidth >= 460

  const breadcrumbs = useMemo(() => buildPathBreadcrumbs(path, side), [path, side])

  useEffect(() => {
    setPathDraft(path)
    setEditingPath(false)
    setSelectedPaths(new Set())
    setLastAnchorPath(null)
  }, [path])

  useEffect(() => {
    if (editingPath) {
      requestAnimationFrame(() => {
        pathInputRef.current?.focus()
        pathInputRef.current?.select()
      })
    }
  }, [editingPath])

  useEffect(() => {
    if (!editingPath && breadcrumbWrapRef.current) {
      breadcrumbWrapRef.current.scrollLeft = breadcrumbWrapRef.current.scrollWidth
    }
  }, [breadcrumbs, editingPath])

  const enterPathEditMode = () => {
    if (disabled) return
    setPathDraft(path)
    setEditingPath(true)
  }

  // 目录刷新后清除已不存在条目的选中与锚点状态
  useEffect(() => {
    const valid = new Set(entries.map((item) => item.path))
    setSelectedPaths((prev) => {
      if (prev.size === 0) return prev
      let changed = false
      const next = new Set<string>()
      for (const p of prev) {
        if (valid.has(p)) next.add(p)
        else changed = true
      }
      return changed ? next : prev
    })
    setLastAnchorPath((prev) => (prev && valid.has(prev) ? prev : null))
  }, [entries])

  // 右键菜单弹出后根据真实尺寸防裁切校正
  useEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return
    const rect = contextMenuRef.current.getBoundingClientRect()
    let nx = contextMenu.x
    let ny = contextMenu.y
    if (rect.right > window.innerWidth - 8) {
      nx = Math.max(8, window.innerWidth - rect.width - 8)
    }
    if (rect.bottom > window.innerHeight - 8) {
      ny = Math.max(8, window.innerHeight - rect.height - 8)
    }
    if (nx !== contextMenu.x || ny !== contextMenu.y) {
      setContextMenu((prev) => (prev ? { ...prev, x: nx, y: ny } : null))
    }
  }, [contextMenu])

  useEffect(() => {
    if (!bookmarksOpen && !contextMenu) return
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (bookmarksOpen && bookmarkAnchorRef.current && target && !bookmarkAnchorRef.current.contains(target)) {
        setBookmarksOpen(false)
      }
      if (contextMenu && contextMenuRef.current && target && !contextMenuRef.current.contains(target)) {
        setContextMenu(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBookmarksOpen(false)
        setContextMenu(null)
      }
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [bookmarksOpen, contextMenu])

  const visibleEntries = useMemo(() => {
    const keyword = filterText.trim().toLowerCase()
    const filtered = entries.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false
      if (keyword && !item.name.toLowerCase().includes(keyword)) return false
      return true
    })

    const sorted = [...filtered].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      let cmp = 0
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      } else if (sortKey === 'size') {
        cmp = a.size - b.size
      } else {
        cmp = a.mtimeMs - b.mtimeMs
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
    return sorted
  }, [entries, showHidden, filterText, sortKey, sortDir])

  const selectedEntries = useMemo(
    () => visibleEntries.filter((entry) => selectedPaths.has(entry.path)),
    [visibleEntries, selectedPaths]
  )

  const parentPath = useMemo(() => getParentPath(path, side), [path, side])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const sortIndicator = (key: SortKey) => {
    if (sortKey !== key) return ''
    return sortDir === 'asc' ? ' ▲' : ' ▼'
  }

  const handleRowClick = (entry: FileEntry, e: MouseEvent) => {
    setContextMenu(null)
    const isMulti = e.ctrlKey || e.metaKey
    if (e.shiftKey && lastAnchorPath) {
      const startIdx = visibleEntries.findIndex((item) => item.path === lastAnchorPath)
      const endIdx = visibleEntries.findIndex((item) => item.path === entry.path)
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
        const next = new Set(isMulti ? selectedPaths : [])
        for (let i = from; i <= to; i += 1) {
          next.add(visibleEntries[i].path)
        }
        setSelectedPaths(next)
        return
      }
    }

    if (isMulti) {
      const next = new Set(selectedPaths)
      if (next.has(entry.path)) {
        next.delete(entry.path)
      } else {
        next.add(entry.path)
      }
      setSelectedPaths(next)
      setLastAnchorPath(entry.path)
    } else {
      setSelectedPaths(new Set([entry.path]))
      setLastAnchorPath(entry.path)
    }
  }

  const handleRowDoubleClick = (entry: FileEntry) => {
    if (disabled) return
    if (entry.isDirectory) {
      onNavigate(entry.path)
    } else {
      onQuickEdit(entry)
    }
  }

  const openContextMenu = (e: MouseEvent, entry: FileEntry | null) => {
    e.preventDefault()
    e.stopPropagation()
    if (disabled) return

    if (entry && !selectedPaths.has(entry.path)) {
      setSelectedPaths(new Set([entry.path]))
      setLastAnchorPath(entry.path)
    }

    const menuWidth = 204
    const menuHeight = 350
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth))
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuHeight))
    setContextMenu({ x, y, entry })
  }

  const handlePathSubmit = (e: Event) => {
    e.preventDefault()
    if (disabled) return
    const target = pathDraft.trim()
    setEditingPath(false)
    if (target && target !== path) {
      onNavigate(target)
    } else {
      setPathDraft(path)
    }
  }

  const contextTargets = useMemo(() => {
    if (!contextMenu) return []
    if (!contextMenu.entry) return []
    if (selectedPaths.has(contextMenu.entry.path) && selectedEntries.length > 0) {
      return selectedEntries
    }
    return [contextMenu.entry]
  }, [contextMenu, selectedPaths, selectedEntries])

  const singleContextEntry = contextTargets.length === 1 ? contextTargets[0] : null
  const transferLabel = side === 'local' ? msg.browser.uploadSelected : msg.browser.downloadSelected

  const handleTableKeyDown = (e: KeyboardEvent) => {
    if (disabled) return
    const target = e.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return
    }
    if (
      e.key === 'ArrowDown' ||
      e.key === 'ArrowUp' ||
      e.key === 'Home' ||
      e.key === 'End' ||
      e.key === 'PageDown' ||
      e.key === 'PageUp'
    ) {
      if (visibleEntries.length === 0) return
      e.preventDefault()
      const currentIdx = lastAnchorPath
        ? visibleEntries.findIndex((item) => item.path === lastAnchorPath)
        : -1
      const pageStep = 10
      let nextIdx = 0
      if (e.key === 'ArrowDown') {
        nextIdx = currentIdx < visibleEntries.length - 1 ? currentIdx + 1 : 0
      } else if (e.key === 'ArrowUp') {
        nextIdx = currentIdx > 0 ? currentIdx - 1 : visibleEntries.length - 1
      } else if (e.key === 'Home') {
        nextIdx = 0
      } else if (e.key === 'End') {
        nextIdx = visibleEntries.length - 1
      } else if (e.key === 'PageDown') {
        nextIdx = currentIdx < 0 ? 0 : Math.min(visibleEntries.length - 1, currentIdx + pageStep)
      } else if (e.key === 'PageUp') {
        nextIdx = currentIdx < 0 ? 0 : Math.max(0, currentIdx - pageStep)
      }
      const nextEntry = visibleEntries[nextIdx]
      if (nextEntry) {
        if (e.shiftKey && currentIdx >= 0) {
          const [start, end] = currentIdx <= nextIdx ? [currentIdx, nextIdx] : [nextIdx, currentIdx]
          setSelectedPaths((prev) => {
            const next = new Set(prev)
            for (let i = start; i <= end; i += 1) {
              next.add(visibleEntries[i].path)
            }
            return next
          })
        } else {
          setSelectedPaths(new Set([nextEntry.path]))
        }
        setLastAnchorPath(nextEntry.path)
      }
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      filterInputRef.current?.focus()
      filterInputRef.current?.select()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      enterPathEditMode()
      return
    }
    if (e.key === 'Enter' && selectedEntries.length === 1) {
      e.preventDefault()
      handleRowDoubleClick(selectedEntries[0])
      return
    }
    if (e.key === 'Backspace' && parentPath) {
      e.preventDefault()
      onNavigate(parentPath)
      return
    }
    if (e.key === 'F2' && selectedEntries.length === 1) {
      e.preventDefault()
      onRename(selectedEntries[0])
      return
    }
    if (e.key === 'F5') {
      e.preventDefault()
      onRefresh()
      return
    }
    if (e.key === 'Delete' && selectedEntries.length > 0) {
      e.preventDefault()
      onDelete(selectedEntries)
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelectedPaths(new Set(visibleEntries.map((item) => item.path)))
      return
    }
    if (e.key === 'Escape') {
      setSelectedPaths(new Set())
      setContextMenu(null)
    }
  }

  return (
    <div class="file-pane" ref={paneRef}>
      {/* 顶部栏标题与导航按钮 */}
      <div class="pane-header">
        <span class="pane-title" title={title}>
          {title}
        </span>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={disabled || !parentPath || loading}
          title={msg.browser.up}
          onClick={() => parentPath && onNavigate(parentPath)}
        >
          ↑
        </button>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={disabled || loading}
          title={msg.browser.home}
          onClick={onGoHome}
        >
          ⌂
        </button>

        <button
          type="button"
          class="btn btn-sm"
          disabled={disabled || !workspacePath || loading}
          title={
            workspacePath
              ? msg.browser.workspaceJumpTooltip(workspaceLabel, workspacePath)
              : msg.browser.workspaceUnavailableTooltip
          }
          onClick={() => workspacePath && onNavigate(workspacePath)}
        >
          {msg.browser.workspace}
        </button>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={disabled || loading}
          title={msg.browser.refresh}
          onClick={onRefresh}
        >
          ↻
        </button>

        <div class="toolbar-spacer" />

        {/* 书签下拉菜单 */}
        <div class="dropdown-anchor" ref={bookmarkAnchorRef}>
          <button
            type="button"
            class={`btn btn-sm ${bookmarksOpen ? 'btn-active' : ''}`}
            disabled={disabled}
            onClick={() => setBookmarksOpen((v) => !v)}
            title={msg.browser.bookmarks}
          >
            ★ {msg.browser.bookmarks}
          </button>

          {bookmarksOpen && (
            <div class="dropdown-menu">
              <button
                type="button"
                class="dropdown-item"
                disabled={!path}
                onClick={() => {
                  if (path) onAddBookmark(path)
                  setBookmarksOpen(false)
                }}
              >
                <span style={{ fontWeight: 600 }}>+ {msg.browser.addBookmark}</span>
              </button>
              <div class="dropdown-divider" />
              {bookmarks.length === 0 ? (
                <div style={{ padding: '8px', fontSize: '12px', color: 'var(--sftp-text-dim)', textAlign: 'center' }}>
                  {msg.browser.noBookmarks}
                </div>
              ) : (
                bookmarks.map((bm) => (
                  <div class="dropdown-item" key={bm.id} style={{ padding: '4px 6px' }}>
                    <div
                      class="dropdown-item-main"
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        onNavigate(bm.path)
                        setBookmarksOpen(false)
                      }}
                      title={bm.path}
                    >
                      <span class="dropdown-item-label">{bm.label}</span>
                      <span class="dropdown-item-sub">{bm.path}</span>
                    </div>
                    <button
                      type="button"
                      class="btn btn-ghost btn-icon"
                      style={{ width: '20px', height: '20px', fontSize: '11px' }}
                      title={msg.browser.removeBookmark}
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveBookmark(bm.id)
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Windows 资源管理器风格地址栏：默认可点击面包屑，点击空白处或 Ctrl+L 切换为编辑框 */}
      {editingPath || !path || disabled ? (
        <form class="pane-path-row" onSubmit={handlePathSubmit}>
          <input
            ref={pathInputRef}
            type="text"
            class="input path-input"
            value={pathDraft}
            disabled={disabled}
            placeholder={side === 'local' ? msg.browser.localPathPlaceholder : msg.browser.remotePathPlaceholder}
            onInput={(e) => setPathDraft(e.currentTarget.value)}
            onBlur={() => {
              setPathDraft(path)
              setEditingPath(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setPathDraft(path)
                setEditingPath(false)
              }
            }}
          />
          <button
            type="submit"
            class="btn btn-sm"
            disabled={disabled || loading}
            onMouseDown={(e) => e.preventDefault()}
          >
            {msg.browser.go}
          </button>
        </form>
      ) : (
        <div class="pane-path-row">
          <div
            ref={breadcrumbWrapRef}
            class="path-breadcrumb-bar"
            title={msg.browser.breadcrumbTooltip}
            onClick={enterPathEditMode}
          >
            {breadcrumbs.map((seg, idx) => {
              const isLast = idx === breadcrumbs.length - 1
              return (
                <span class="breadcrumb-node" key={`${seg.path}-${idx}`}>
                  {idx > 0 && <span class="breadcrumb-sep">›</span>}
                  <button
                    type="button"
                    class={`breadcrumb-seg ${isLast ? 'current' : ''}`}
                    title={seg.path}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (!isLast) onNavigate(seg.path)
                      else enterPathEditMode()
                    }}
                  >
                    {seg.label}
                  </button>
                </span>
              )
            })}
            <span class="breadcrumb-spacer" />
          </div>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            title={msg.browser.editPathTooltip}
            disabled={loading}
            onClick={enterPathEditMode}
          >
            {msg.browser.editPath}
          </button>
        </div>
      )}

      {/* 目录失效回退提示条 */}
      {notice && (
        <div class="pane-notice">
          <span>{notice}</span>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onDismissNotice}>
            ✕
          </button>
        </div>
      )}

      {/* 目录加载错误提示条 */}
      {error && (
        <div class="pane-error">
          <span>{error}</span>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onDismissError}>
            ✕
          </button>
        </div>
      )}

      {/* 实时筛选与隐藏文件开关 */}
      <div class="pane-filter-row">
        <input
          ref={filterInputRef}
          type="text"
          class="input filter-input"
          disabled={disabled}
          placeholder={msg.browser.filterPlaceholder}
          value={filterText}
          onInput={(e) => setFilterText(e.currentTarget.value)}
        />
        {filterText && (
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onClick={() => setFilterText('')}
            title={msg.browser.clearFilter}
          >
            ✕
          </button>
        )}
        <button
          type="button"
          class={`btn btn-sm ${showHidden ? 'btn-active' : ''}`}
          disabled={disabled}
          onClick={onToggleHidden}
          title={msg.browser.showHidden}
        >
          .*
        </button>
      </div>

      {/* 文件列表 */}
      <div
        ref={tableWrapRef}
        class="file-table-wrap"
        tabIndex={0}
        onKeyDown={handleTableKeyDown}
        onClick={() => {
          setSelectedPaths(new Set())
          setContextMenu(null)
        }}
        onContextMenu={(e) => openContextMenu(e, null)}
      >
        {disabled ? (
          <div class="pane-empty">{disabledHint ?? msg.browser.notConnectedHint}</div>
        ) : loading && entries.length === 0 ? (
          <div class="pane-empty">{msg.browser.loadingDir}</div>
        ) : visibleEntries.length === 0 ? (
          <div class="pane-empty">
            <span>{filterText.trim() ? msg.browser.noFilterMatch : msg.browser.emptyDir}</span>
          </div>
        ) : (
          <table class="file-table">
            <thead onClick={(e) => e.stopPropagation()}>
              <tr>
                <th class="col-name" onClick={() => toggleSort('name')}>
                  {msg.browser.nameCol}
                  {sortIndicator('name')}
                </th>
                <th class="col-size" onClick={() => toggleSort('size')}>
                  {msg.browser.sizeCol}
                  {sortIndicator('size')}
                </th>
                {showMtimeCol && (
                  <th class="col-mtime" onClick={() => toggleSort('mtime')}>
                    {msg.browser.mtimeCol}
                    {sortIndicator('mtime')}
                  </th>
                )}
                {showModeCol && <th class="col-mode">{msg.browser.modeCol}</th>}
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((entry) => {
                const isSelected = selectedPaths.has(entry.path)
                return (
                  <tr
                    key={entry.path}
                    data-path={entry.path}
                    class={isSelected ? 'selected' : ''}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleRowClick(entry, e)
                    }}
                    onDblClick={(e) => {
                      e.stopPropagation()
                      handleRowDoubleClick(entry)
                    }}
                    onContextMenu={(e) => openContextMenu(e, entry)}
                  >
                    <td class="col-name" title={entry.name}>
                      <div class="file-name-cell">
                        <span class="file-icon">{entry.isDirectory ? '📁' : '📄'}</span>
                        <span class="file-name-text">{entry.name}</span>
                        {entry.isSymlink && <span class="file-symlink-tag">→</span>}
                      </div>
                    </td>
                    <td class="col-size">{entry.isDirectory ? '-' : formatBytes(entry.size)}</td>
                    {showMtimeCol && <td class="col-mtime">{formatMtime(entry.mtimeMs)}</td>}
                    {showModeCol && <td class="col-mode">{formatModeOctal(entry.mode)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 底部选中项快捷上传/下载条 */}
      {!disabled && selectedEntries.length > 0 && (
        <div class="selection-bar">
          <span>{msg.browser.selectedCount(selectedEntries.length)}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              disabled={!canTransfer}
              title={canTransfer ? transferLabel : msg.errors.hostNotConnected}
              onClick={() => onTransferSelected(selectedEntries)}
            >
              {side === 'local' ? '↑ ' : '↓ '}
              {transferLabel}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => setSelectedPaths(new Set())}
            >
              {msg.browser.clearSelection}
            </button>
          </div>
        </div>
      )}

      {/* 右键菜单 */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          class="context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextTargets.length > 0 && (
            <>
              <button
                type="button"
                class="context-menu-item"
                disabled={!canTransfer}
                onClick={() => {
                  onTransferSelected(contextTargets)
                  setContextMenu(null)
                }}
              >
                <span>
                  {side === 'local' ? '↑ ' : '↓ '}
                  {transferLabel} ({contextTargets.length})
                </span>
              </button>

              {singleContextEntry && singleContextEntry.isDirectory && (
                <button
                  type="button"
                  class="context-menu-item"
                  onClick={() => {
                    onNavigate(singleContextEntry.path)
                    setContextMenu(null)
                  }}
                >
                  <span>{msg.browser.openFolder}</span>
                </button>
              )}

              {singleContextEntry && !singleContextEntry.isDirectory && (
                <>
                  <button
                    type="button"
                    class="context-menu-item"
                    onClick={() => {
                      onQuickEdit(singleContextEntry)
                      setContextMenu(null)
                    }}
                  >
                    <span>{msg.browser.quickEdit}</span>
                  </button>
                  <button
                    type="button"
                    class="context-menu-item"
                    onClick={() => {
                      onTailLog(singleContextEntry)
                      setContextMenu(null)
                    }}
                  >
                    <span>{msg.browser.tailLog}</span>
                  </button>
                </>
              )}

              <div class="dropdown-divider" />

              {singleContextEntry && (
                <>
                  <button
                    type="button"
                    class="context-menu-item"
                    onClick={() => {
                      onRename(singleContextEntry)
                      setContextMenu(null)
                    }}
                  >
                    <span>{msg.browser.rename}</span>
                  </button>
                  {side === 'remote' && onChmod && (
                    <button
                      type="button"
                      class="context-menu-item"
                      onClick={() => {
                        onChmod(singleContextEntry)
                        setContextMenu(null)
                      }}
                    >
                      <span>{msg.browser.chmod}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    class="context-menu-item"
                    onClick={() => {
                      onCopyPath(singleContextEntry.path)
                      setContextMenu(null)
                    }}
                  >
                    <span>{msg.browser.copyPath}</span>
                  </button>
                </>
              )}

              <button
                type="button"
                class="context-menu-item danger"
                onClick={() => {
                  onDelete(contextTargets)
                  setContextMenu(null)
                }}
              >
                <span>
                  {msg.browser.delete} ({contextTargets.length})
                </span>
              </button>

              <div class="dropdown-divider" />
            </>
          )}

          <button
            type="button"
            class="context-menu-item"
            onClick={() => {
              onCreateFolder()
              setContextMenu(null)
            }}
          >
            <span>{msg.browser.newFolder}</span>
          </button>
          <button
            type="button"
            class="context-menu-item"
            onClick={() => {
              onCreateFile()
              setContextMenu(null)
            }}
          >
            <span>{msg.browser.newFile}</span>
          </button>
          <button
            type="button"
            class="context-menu-item"
            onClick={() => {
              onRefresh()
              setContextMenu(null)
            }}
          >
            <span>{msg.browser.refresh}</span>
          </button>
        </div>
      )}
    </div>
  )
}
