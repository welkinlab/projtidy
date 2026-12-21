import type { AgeBucket, ProjectRecord, SizeBucket, Target, Category, RepoOrigin } from '../types'
import { categories, entries, origins } from './format'
export const folders = entries(categories).filter(
  (pair): pair is [Category, string] => pair[0] !== 'none',
)
export const originFolders: [RepoOrigin, string][] = [
  ['own', origins.own],
  ['fork', origins.fork],
  ['third_party', origins.third_party],
]
export const ageBuckets: [AgeBucket, string][] = [
  ['within_1m', '1 个月内'],
  ['1m_6m', '1–6 个月'],
  ['6m_1y', '半年–1 年'],
  ['1y_2y', '1–2 年'],
  ['2y_3y', '2–3 年'],
  ['3y_plus', '3 年及以上'],
]
export const ageBucketLabels = Object.fromEntries(ageBuckets) as Record<AgeBucket, string>
export const sizeBuckets: [SizeBucket, string][] = [
  ['gte_1g', '1 GB 及以上'],
  ['500m_1g', '500 MB–1 GB'],
  ['100m_500m', '100–500 MB'],
  ['10m_100m', '10–100 MB'],
  ['lt_10m', '10 MB 以下'],
]
export const sizeBucketLabels = Object.fromEntries(sizeBuckets) as Record<SizeBucket, string>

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
export const smart = {
  heavy: '可释放大户',
  stale: '超过 180 天未动',
  private: '含敏感文件',
  noGit: '无 Git 托管',
  star: '已标星',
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
  if (t.age) return '最后修改 · ' + ageBucketLabels[t.age]
  if (t.size) return '文件大小 · ' + sizeBucketLabels[t.size]
  if (t.smart) return smart[t.smart]
  if (t.tag) return '#' + t.tag
  if (t.root) return t.root
  if (t.preset) return t.preset === 'large' ? '可释放空间排行' : '未分类'
  if (t.tab) return t.tab === 'duplicates' ? '疑似重复' : '风险预警'
  return '全部项目'
}
export function purposeInfo(p: ProjectRecord): {
  text: string
  source: 'note' | 'ai' | 'git' | 'empty'
} {
  if (p.meta.note.trim()) return { text: p.meta.note.trim(), source: 'note' }
  if (p.ai?.summary.trim()) return { text: p.ai.summary.trim(), source: 'ai' }
  if (p.git.recentCommitSubjects[0])
    return { text: p.git.recentCommitSubjects[0], source: 'git' }
  return { text: '暂无说明 · 点 ✨ 分析或右侧记备注', source: 'empty' }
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

export const sorting: Record<SortKey, string> = {
  release: '可释放空间',
  size: '总大小',
  modified: '修改时间',
  category: '分类 / 标签',
  stack: '技术栈',
  risk: 'Git / 风险',
  stars: '星级评分',
  name: '项目名称',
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
        else diff = ta.localeCompare(tb, 'zh-CN')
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
        const ga = (a.git.aheadCount > 0 ? 4 : 0) + (a.git.dirtyCount + a.git.untrackedCount > 0 ? 2 : 0) + (!a.git.isRepo ? 1 : 0)
        const gb = (b.git.aheadCount > 0 ? 4 : 0) + (b.git.dirtyCount + b.git.untrackedCount > 0 ? 2 : 0) + (!b.git.isRepo ? 1 : 0)
        diff = ga - gb
      }
      break
    }
    case 'stars':
      diff = a.meta.rating - b.meta.rating
      break
    case 'name':
      diff = a.name.localeCompare(b.name, 'zh-CN')
      break
  }
  if (diff === 0) return a.name.localeCompare(b.name, 'zh-CN')
  return dir === 'asc' ? diff : -diff
}
