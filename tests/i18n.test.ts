import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
  EN_MESSAGES,
  MSG,
  ZH_CN_MESSAGES,
  getCurrentLocale,
  getMessages,
  normalizeLanguageSetting,
  resolveLocale,
  setCurrentLocale
} from '../src/shared/messages.ts'
import { DEFAULT_PLUGIN_SETTINGS } from '../src/shared/types.ts'
import { assertSafeEntryName } from '../src/shared/path-utils.ts'

describe('i18n', () => {
  it('resolveLocale respects explicit setting and auto-detects host locale', () => {
    assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN')
    assert.equal(resolveLocale('en', 'zh-CN'), 'en')
    assert.equal(resolveLocale('auto', 'zh-CN'), 'zh-CN')
    assert.equal(resolveLocale('auto', 'zh-Hans-SG'), 'zh-CN')
    assert.equal(resolveLocale('auto', 'zh-TW'), 'zh-CN')
    assert.equal(resolveLocale('auto', 'en-US'), 'en')
    assert.equal(resolveLocale('auto', 'de-DE'), 'en')
    assert.equal(resolveLocale('auto', 'ja-JP'), 'en')
    assert.equal(normalizeLanguageSetting('unknown'), 'auto')
    assert.equal(normalizeLanguageSetting('en'), 'en')
    assert.equal(normalizeLanguageSetting('zh-CN'), 'zh-CN')
  })

  it('ZH_CN_MESSAGES and EN_MESSAGES share identical key structures', () => {
    const collectKeys = (obj: Record<string, unknown>, prefix = ''): string[] => {
      const keys: string[] = []
      for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          keys.push(...collectKeys(v as Record<string, unknown>, next))
        } else {
          keys.push(next)
        }
      }
      return keys.sort()
    }
    assert.deepEqual(
      collectKeys(ZH_CN_MESSAGES as unknown as Record<string, unknown>),
      collectKeys(EN_MESSAGES as unknown as Record<string, unknown>)
    )
  })

  it('setCurrentLocale dynamically switches MSG proxy and shared error messages', () => {
    const prev = getCurrentLocale()
    try {
      setCurrentLocale('en')
      assert.equal(getCurrentLocale(), 'en')
      assert.equal(MSG.host.connect, 'Connect')
      assert.equal(getMessages().tabs.local, 'Local')
      assert.throws(() => assertSafeEntryName('../escape'), /Blocked unsafe path traversal/)

      setCurrentLocale('zh-CN')
      assert.equal(getCurrentLocale(), 'zh-CN')
      assert.equal(MSG.host.connect, '连接')
      assert.throws(() => assertSafeEntryName('../escape'), /路径穿越/)
    } finally {
      setCurrentLocale(prev)
    }
  })

  it('orca-plugin.json setting defaults match DEFAULT_PLUGIN_SETTINGS', async () => {
    const raw = await fs.readFile(path.resolve('orca-plugin.json'), 'utf8')
    const manifest = JSON.parse(raw) as {
      contributes: { settings: Array<{ key: string; default: unknown }> }
    }
    const defaultsByKey = new Map(manifest.contributes.settings.map((s) => [s.key, s.default]))
    for (const [key, val] of Object.entries(DEFAULT_PLUGIN_SETTINGS)) {
      assert.equal(defaultsByKey.get(key), val, `manifest setting default mismatch for "${key}"`)
    }
  })
})
