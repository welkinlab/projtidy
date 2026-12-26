import 'i18next'
import type enCommon from './locales/en/common'
import type enProjects from './locales/en/projects'
import type enInspector from './locales/en/inspector'
import type enGithub from './locales/en/github'
import type enSettings from './locales/en/settings'
import type enErrors from './locales/en/errors'

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: ['common', 'projects', 'inspector', 'github', 'settings', 'errors']
    resources: {
      common: typeof enCommon
      projects: typeof enProjects
      inspector: typeof enInspector
      github: typeof enGithub
      settings: typeof enSettings
      errors: typeof enErrors
    }
  }
}
