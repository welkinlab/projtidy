import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import enCommon from '../locales/en/common'
import enProjects from '../locales/en/projects'
import enInspector from '../locales/en/inspector'
import enGithub from '../locales/en/github'
import enSettings from '../locales/en/settings'
import enErrors from '../locales/en/errors'
import zhCommon from '../locales/zh-CN/common'
import zhProjects from '../locales/zh-CN/projects'
import zhInspector from '../locales/zh-CN/inspector'
import zhGithub from '../locales/zh-CN/github'
import zhSettings from '../locales/zh-CN/settings'
import zhErrors from '../locales/zh-CN/errors'

const namespaces = {
  common: [enCommon, zhCommon],
  projects: [enProjects, zhProjects],
  inspector: [enInspector, zhInspector],
  github: [enGithub, zhGithub],
  settings: [enSettings, zhSettings],
  errors: [enErrors, zhErrors],
} as const

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const next = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out.set(next, value)
    else for (const [child, leaf] of flatten(value, next)) out.set(child, leaf)
  }
  return out
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((match) => match[1]).sort()
}

const flat = new Map<string, Map<string, string>>()
for (const [ns, [en, zh]] of Object.entries(namespaces)) {
  flat.set(`${ns}:en`, flatten(en as Tree))
  flat.set(`${ns}:zh`, flatten(zh as Tree))
}

const cjkPattern = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (
        full.endsWith(`${path.sep}i18n${path.sep}locales`) ||
        full.endsWith(`${path.sep}__tests__`) ||
        full.endsWith(`${path.sep}test`)
      ) {
        continue
      }
      out.push(...sourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

describe('i18n locale parity', () => {
  it('has identical keys across every namespace and both locales', () => {
    for (const ns of Object.keys(namespaces)) {
      const en = flat.get(`${ns}:en`)!
      const zh = flat.get(`${ns}:zh`)!
      expect([...en.keys()].sort(), `${ns} keys`).toEqual([...zh.keys()].sort())
    }
  })

  it('has identical interpolation placeholders for every key', () => {
    for (const ns of Object.keys(namespaces)) {
      const en = flat.get(`${ns}:en`)!
      const zh = flat.get(`${ns}:zh`)!
      for (const [key, enValue] of en) {
        expect(placeholders(enValue), `${ns}:${key}`).toEqual(placeholders(zh.get(key)!))
      }
    }
  })

  it('contains no stray CJK characters outside locale and test files', () => {
    const root = path.resolve(process.cwd(), 'src')
    const offenders: string[] = []
    for (const file of sourceFiles(root)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (cjkPattern.test(line)) offenders.push(`${path.relative(process.cwd(), file)}:${index + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it('resolves every literal translation key used in source', () => {
    const root = path.resolve(process.cwd(), 'src')
    const missing: string[] = []
    const keyPattern = /(['"`])((?:common|projects|inspector|github|settings|errors):[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)\1/g
    for (const file of sourceFiles(root)) {
      const text = fs.readFileSync(file, 'utf8')
      for (const match of text.matchAll(keyPattern)) {
        const key = match[2]
        const ns = key.slice(0, key.indexOf(':'))
        const bare = key.slice(ns.length + 1)
        const en = flat.get(`${ns}:en`)
        if (!en) continue
        const has =
          en.has(bare) ||
          en.has(`${bare}_one`) ||
          en.has(`${bare}_other`) ||
          en.has(`${bare}_zero`)
        if (!has) missing.push(`${path.relative(process.cwd(), file)} -> ${key}`)
      }
    }
    expect(missing).toEqual([])
  })
})
