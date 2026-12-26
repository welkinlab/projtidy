import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import enCommon from './locales/en/common'
import enProjects from './locales/en/projects'
import enInspector from './locales/en/inspector'
import enGithub from './locales/en/github'
import enSettings from './locales/en/settings'
import enErrors from './locales/en/errors'
import zhCommon from './locales/zh-CN/common'
import zhProjects from './locales/zh-CN/projects'
import zhInspector from './locales/zh-CN/inspector'
import zhGithub from './locales/zh-CN/github'
import zhSettings from './locales/zh-CN/settings'
import zhErrors from './locales/zh-CN/errors'

export type AppLocale = 'system' | 'en' | 'zh-CN'
export type ResolvedLocale = 'en' | 'zh-CN'

export const LOCALE_STORAGE_KEY = 'projtidy_locale'
export const SUPPORTED_LOCALES: ResolvedLocale[] = ['en', 'zh-CN']
export const LOCALE_NAMESPACES = ['common', 'projects', 'inspector', 'github', 'settings', 'errors'] as const

function isResolvedLocale(value: unknown): value is ResolvedLocale {
  return value === 'en' || value === 'zh-CN'
}

export function resolveLocale(setting: AppLocale): ResolvedLocale {
  if (setting === 'zh-CN') return 'zh-CN'
  if (setting === 'en') return 'en'
  const language = typeof navigator !== 'undefined' ? navigator.language || '' : ''
  return language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}

export function applyDocumentLang(resolved: ResolvedLocale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = resolved
  }
}

export function readCachedLocale(): ResolvedLocale | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const cached = localStorage.getItem(LOCALE_STORAGE_KEY)
    return isResolvedLocale(cached) ? cached : null
  } catch {
    return null
  }
}

export function cacheLocale(resolved: ResolvedLocale) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCALE_STORAGE_KEY, resolved)
    }
  } catch {
    // Storage can be unavailable in private or restricted contexts.
  }
}

export function currentResolvedLocale(): ResolvedLocale {
  return i18n.resolvedLanguage === 'zh-CN' || i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
}

export function applyLocale(setting: AppLocale): ResolvedLocale {
  const resolved = resolveLocale(setting)
  if (i18n.language !== resolved) {
    void i18n.changeLanguage(resolved)
  }
  applyDocumentLang(resolved)
  cacheLocale(resolved)
  return resolved
}

const initialLocale = readCachedLocale() ?? resolveLocale('system')

void i18n.use(initReactI18next).init({
  resources: {
    en: {
      common: enCommon,
      projects: enProjects,
      inspector: enInspector,
      github: enGithub,
      settings: enSettings,
      errors: enErrors,
    },
    'zh-CN': {
      common: zhCommon,
      projects: zhProjects,
      inspector: zhInspector,
      github: zhGithub,
      settings: zhSettings,
      errors: zhErrors,
    },
  },
  lng: initialLocale,
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: [...LOCALE_NAMESPACES],
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
})

applyDocumentLang(initialLocale)

export default i18n

export function translate(key: string, options?: Record<string, unknown>): string {
  return (i18n.t as unknown as (k: string, o?: Record<string, unknown>) => string)(key, options) as string
}
