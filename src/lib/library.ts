import i18n from '../i18n'
import type { AgeBucket, ProjectRecord, SizeBucket, Target, Category, RepoOrigin } from '../types'
import { categories, entries, origins } from './format'

type Translate = (key: string, options?: Record<string, unknown>) => string
const tr: Translate = (key, options) =>
  (i18n.t as unknown as Translate)(key, options) as string

export function folders(): [Category, string][] {
  return entries(categories).filter((pair): pair is [Category, string] => pair[0] !== 'none')
}

export function originFolders(): [RepoOrigin, string][] {
  return [
    ['own', origins.own],
    ['fork', origins.fork],
    ['third_party', origins.third_party],
  ]
}

export const ageBucketKeys: AgeBucket[] = [
  'within_1m',
  '1m_6m',
  '6m_1y',
  '1y_2y',
  '2y_3y',
  '3y_plus',
]
export function ageBuckets(): [AgeBucket, string][] {
  return ageBucketKeys.map((key) => [key, ageBucketLabel(key)])
}
export function ageBucketLabel(bucket: AgeBucket): string {
  return tr(`projects:library.age.${bucket}`)
}

export const sizeBucketKeys: SizeBucket[] = [
  'gte_1g',
  '500m_1g',
  '100m_500m',
  '10m_100m',
  'lt_10m',
]
export function sizeBuckets(): [SizeBucket, string][] {
  return sizeBucketKeys.map((key) => [key, sizeBucketLabel(key)])
}
export function sizeBucketLabel(bucket: SizeBucket): string {
  return tr(`projects:library.size.${bucket}`)
}

const MB = 1024 ** 2
const GB = 1024 ** 3
export function inSizeBucket(totalBytes: number, bucket: SizeBucket) {
  switch (bucket) {
    case 'gte_1g':
      return totalBytes >= GB
    case '500m_1g':
      return totalBytes >= 500 * MB && totalBytes < GB
    case '100m_500m':
      return totalBytes >= 100 * MB && totalBytes < 500 * MB
    case '10m_100m':
      return totalBytes >= 10 * MB && totalBytes < 100 * MB
    case 'lt_10m':
      return totalBytes < 10 * MB
  }
}

const DAY_MS = 86400000
export function inAgeBucket(ts: number, bucket: AgeBucket, now = Date.now()) {
  if (!ts || ts <= 0) return false
  const days = (now - ts) / DAY_MS
  switch (bucket) {
    case 'within_1m':
      return days <= 30
    case '1m_6m':
      return days > 30 && days <= 180
    case '6m_1y':
      return days > 180 && days <= 365
    case '1y_2y':
      return days > 365 && days <= 730
    case '2y_3y':
      return days > 730 && days < 1095
    case '3y_plus':
      return days >= 1095
  }
}

export function matchesAgeFilter(ts: number, filter: string, now = Date.now()) {
  if (!filter) return true
  if (!ts || ts <= 0) return false
  const days = (now - ts) / DAY_MS
  switch (filter) {
    case 'within_1m':
      return days <= 30
    case 'gt_1m':
      return days > 30
    case 'gt_6m':
      return days > 180
    case 'gt_1y':
      return days > 365
    case 'gt_2y':
      return days > 730
    case 'gt_3y':
      return days >= 1095
    default:
      return days > Number(filter)
  }
}
export const cardZoom = { min: 195, max: 340, step: 12, initial: 232 }
export const mime = 'application/x-projtidy-projects'
export type SmartKey = 'heavy' | 'stale' | 'private' | 'noGit' | 'star'
export const smartKeys: SmartKey[] = ['heavy', 'stale', 'private', 'noGit', 'star']
export function smartOptions(): [SmartKey, string][] {
  return smartKeys.map((key) => [key, smartLabel(key)])
}
export function smartLabel(key: SmartKey): string {
  return tr(`projects:library.smart.${key}`)
}
export function inFolder(p: ProjectRecord, t: Target) {
  if (t.category) return p.ai?.category === t.category
  if (t.origin) return p.repoOrigin === t.origin
  if (t.age) return inAgeBucket(p.sourceLastModified, t.age)
  if (t.size) return inSizeBucket(p.totalBytes, t.size)
  if (t.tag) return p.meta.tags.includes(t.tag)
  if (t.root) return p.rootLabel === t.root
  if (t.preset === 'large') return p.artifactBytes > 0
  if (t.preset === 'unclassified') return !p.ai
  if (t.tab === 'duplicates') return !!p.duplicateGroupId
  if (t.tab === 'risks') return p.riskFlags.length > 0
  switch (t.smart) {
    case 'heavy':
      return p.artifactBytes > 100 * 1024 ** 2
    case 'stale':
      return p.sourceLastModified > 0 && Date.now() - p.sourceLastModified > 180 * 86400000
    case 'private':
      return p.riskFlags.includes('has_sensitive_files')
    case 'noGit':
      return !p.git.isRepo
    case 'star':
      return p.meta.rating > 0
    default:
      return true
  }
}
export function titleOf(t: Target) {
  if (t.category) return categories[t.category]
  if (t.origin) return origins[t.origin]
  if (t.age) return tr('projects:library.title.lastModified', { bucket: ageBucketLabel(t.age) })
  if (t.size) return tr('projects:library.title.size', { bucket: sizeBucketLabel(t.size) })
  if (t.smart) return smartLabel(t.smart)
  if (t.tag) return '#' + t.tag
  if (t.root) return t.root
  if (t.preset)
    return t.preset === 'large'
      ? tr('projects:library.title.presetLarge')
      : tr('projects:library.title.presetUnclassified')
  if (t.tab)
    return t.tab === 'duplicates'
      ? tr('projects:library.title.duplicates')
      : tr('projects:library.title.risks')
  return tr('projects:library.title.all')
}
export function purposeInfo(p: ProjectRecord): {
  text: string
  source: 'note' | 'ai' | 'git' | 'empty'
} {
  if (p.meta.note.trim()) return { text: p.meta.note.trim(), source: 'note' }
  if (p.ai?.summary.trim()) return { text: p.ai.summary.trim(), source: 'ai' }
  if (p.git.recentCommitSubjects[0])
    return { text: p.git.recentCommitSubjects[0], source: 'git' }
  return { text: tr('projects:library.purposeEmpty'), source: 'empty' }
}
export function purpose(p: ProjectRecord) {
  return purposeInfo(p).text
}
export type SortKey =
  | 'release'
  | 'size'
  | 'modified'
  | 'category'
  | 'stack'
  | 'risk'
  | 'stars'
  | 'name'
export type SortDir = 'asc' | 'desc'

export const sortKeys: SortKey[] = [
  'release',
  'size',
  'modified',
  'category',
  'stack',
  'risk',
  'stars',
  'name',
]
export function sorting(): Record<SortKey, string> {
  return Object.fromEntries(
    sortKeys.map((key) => [key, tr(`projects:library.sorting.${key}`)]),
  ) as Record<SortKey, string>
}

export const defaultSortDir: Record<SortKey, SortDir> = {
  release: 'desc',
  size: 'desc',
  modified: 'desc',
  category: 'asc',
  stack: 'asc',
  risk: 'desc',
  stars: 'desc',
  name: 'asc',
}

const categoryOrder: Record<string, number> = {
  active: 0,
  lab: 1,
  refs: 2,
  archive: 3,
  cleanup: 4,
  none: 5,
}

export function compare(
  a: ProjectRecord,
  b: ProjectRecord,
  sort: SortKey,
  dir: SortDir = defaultSortDir[sort],
) {
  let diff = 0
  const locale = i18n.language || 'en'
  switch (sort) {
    case 'release':
      diff = a.artifactBytes - b.artifactBytes
      break
    case 'size':
      diff = a.totalBytes - b.totalBytes
      break
    case 'modified':
      diff = a.sourceLastModified - b.sourceLastModified
      break
    case 'category': {
      const ca = categoryOrder[a.ai?.category ?? 'none'] ?? 99
      const cb = categoryOrder[b.ai?.category ?? 'none'] ?? 99
      diff = ca - cb
      if (diff === 0) {
        const ta = a.meta.tags.join('\u0000')
        const tb = b.meta.tags.join('\u0000')
        if (!!ta !== !!tb) diff = ta ? -1 : 1
        else diff = ta.localeCompare(tb, locale)
      }
      break
    }
    case 'stack': {
      const sa = a.stacks[0] || 'Unknown'
      const sb = b.stacks[0] || 'Unknown'
      if ((sa === 'Unknown') !== (sb === 'Unknown')) diff = sa === 'Unknown' ? 1 : -1
      else diff = sa.localeCompare(sb)
      break
    }
    case 'risk': {
      diff = a.riskFlags.length - b.riskFlags.length
      if (diff === 0) {
        const ga =
          (a.git.aheadCount > 0 ? 4 : 0) +
          (a.git.dirtyCount + a.git.untrackedCount > 0 ? 2 : 0) +
          (!a.git.isRepo ? 1 : 0)
        const gb =
          (b.git.aheadCount > 0 ? 4 : 0) +
          (b.git.dirtyCount + b.git.untrackedCount > 0 ? 2 : 0) +
          (!b.git.isRepo ? 1 : 0)
        diff = ga - gb
      }
      break
    }
    case 'stars':
      diff = a.meta.rating - b.meta.rating
      break
    case 'name':
      diff = a.name.localeCompare(b.name, locale)
      break
  }
  if (diff === 0) return a.name.localeCompare(b.name, locale)
  return dir === 'asc' ? diff : -diff
}
