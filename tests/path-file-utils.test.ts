import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  assertSafeEntryName,
  posixBasename,
  posixDirname,
  posixJoin,
  posixNormalize,
  resolveSafeLocalTarget,
  resolveSafePosixTarget,
  shellQuotePosix,
  suggestBackupName,
  suggestNonConflictingName
} from '../src/shared/path-utils.ts'
import {
  applyLineEnding,
  buildPathBreadcrumbs,
  detectLineEnding,
  formatBytes,
  formatModeOctal,
  looksBinary,
  parseOctalMode
} from '../src/shared/file-utils.ts'

describe('path-utils', () => {
  it('normalizes and joins POSIX paths safely', () => {
    assert.equal(posixNormalize('/var//www/./app/../logs'), '/var/www/logs')
    assert.equal(posixJoin('/var/www', 'app', 'index.html'), '/var/www/app/index.html')
    assert.equal(posixBasename('/var/www/app/'), 'app')
    assert.equal(posixDirname('/var/www/app'), '/var/www')
    assert.equal(posixDirname('/app'), '/')
  })

  it('blocks path traversal on local and remote targets', () => {
    assert.throws(() => assertSafeEntryName('../evil.txt'))
    assert.throws(() => assertSafeEntryName('a/b'))
    assert.throws(() => assertSafeEntryName('a\\b'))
    assert.throws(() => resolveSafeLocalTarget('/tmp/download', ['..', 'etc', 'passwd']))
    assert.throws(() => resolveSafePosixTarget('/var/data', ['..', 'secret']))

    const okLocal = resolveSafeLocalTarget('/tmp/download', ['sub', 'report.txt'])
    assert.equal(okLocal, path.resolve('/tmp/download', 'sub', 'report.txt'))
    assert.equal(resolveSafePosixTarget('/var/data', ['sub', 'a.log']), '/var/data/sub/a.log')
  })

  it('suggests non-conflicting names and .bak names', () => {
    const existing = new Set(['config.yaml', 'config (1).yaml', 'config.yaml.bak'])
    assert.equal(suggestNonConflictingName('config.yaml', existing), 'config (2).yaml')
    assert.equal(suggestBackupName('config.yaml', existing), 'config.yaml.bak.1')
    assert.equal(shellQuotePosix("/var/log/a'b.log"), `'/var/log/a'\\''b.log'`)
  })

  it('builds clickable breadcrumbs for Windows drive, UNC, and POSIX paths', () => {
    assert.deepEqual(buildPathBreadcrumbs('C:\\Users\\wangshuo\\Desktop', 'local'), [
      { label: 'C:', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'wangshuo', path: 'C:\\Users\\wangshuo' },
      { label: 'Desktop', path: 'C:\\Users\\wangshuo\\Desktop' }
    ])
    assert.deepEqual(buildPathBreadcrumbs('E:\\', 'local'), [{ label: 'E:', path: 'E:\\' }])
    assert.deepEqual(buildPathBreadcrumbs('\\\\filesrv\\share\\deploy\\v1', 'local'), [
      { label: '\\\\filesrv\\share', path: '\\\\filesrv\\share' },
      { label: 'deploy', path: '\\\\filesrv\\share\\deploy' },
      { label: 'v1', path: '\\\\filesrv\\share\\deploy\\v1' }
    ])
    assert.deepEqual(buildPathBreadcrumbs('/opt/services/logs', 'remote'), [
      { label: '/', path: '/' },
      { label: 'opt', path: '/opt' },
      { label: 'services', path: '/opt/services' },
      { label: 'logs', path: '/opt/services/logs' }
    ])
    assert.deepEqual(buildPathBreadcrumbs('/', 'remote'), [{ label: '/', path: '/' }])
    assert.deepEqual(buildPathBreadcrumbs('   ', 'remote'), [])
  })
})

describe('file-utils', () => {
  it('detects binary buffers vs utf-8 text', () => {
    assert.equal(looksBinary(Buffer.from('hello 中文配置\nkey=value\n', 'utf8')), false)
    assert.equal(looksBinary(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), true)
  })

  it('preserves line endings and formats octal modes', () => {
    assert.equal(detectLineEnding('a\r\nb\r\n'), 'crlf')
    assert.equal(detectLineEnding('a\nb\n'), 'lf')
    assert.equal(applyLineEnding('a\nb', 'crlf'), 'a\r\nb')
    assert.equal(applyLineEnding('a\r\nb', 'lf'), 'a\nb')
    assert.equal(formatModeOctal(0o100644), '644')
    assert.equal(parseOctalMode('0755'), 0o755)
    assert.throws(() => parseOctalMode('999'))
    assert.equal(formatBytes(1536), '1.50 KB')
  })
})
