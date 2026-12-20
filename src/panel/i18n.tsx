import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import { getMessages, type Messages } from '../shared/messages.ts'
import type { ResolvedLocale } from '../shared/types.ts'

export const LocaleContext = createContext<ResolvedLocale>('zh-CN')

export function useLocale(): ResolvedLocale {
  return useContext(LocaleContext)
}

export function useMessages(): Messages {
  const locale = useLocale()
  return getMessages(locale)
}
