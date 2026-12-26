import i18n from '../i18n'
import type {
  Action,
  Category,
  GithubRepoRecord,
  GithubSyncDiff,
  Group,
  IdeLink,
  PlannedAction,
  ProjectRecord,
  Recommendation,
  RepoOrigin,
  RiskFlag,
  SyncStatus,
  View,
  Provider,
} from '../types'

type Translate = (key: string, options?: Record<string, unknown>) => string
const tr: Translate = (key, options) =>
  (i18n.t as unknown as Translate)(key, options) as string

function localizedRecord<K extends string, V>(
  keys: readonly K[],
  build: (key: K) => V,
): Record<K, V> {
  return new Proxy({} as Record<K, V>, {
    get: (_target, prop) =>
      typeof prop === 'string' && (keys as readonly string[]).includes(prop)
        ? build(prop as K)
        : undefined,
    ownKeys: () => [...keys],
    getOwnPropertyDescriptor: (_target, prop) =>
      typeof prop === 'string' && (keys as readonly string[]).includes(prop)
        ? { enumerable: true, configurable: true, value: build(prop as K) }
        : undefined,
    has: (_target, prop) =>
      typeof prop === 'string' && (keys as readonly string[]).includes(prop),
  })
}

const viewKeys = ['overview', 'projects', 'risks', 'github', 'history', 'settings'] as const
export const views = localizedRecord<View, string>(viewKeys, (key) =>
  tr(`common:views.${key}`),
)
const categoryKeys = ['active', 'lab', 'refs', 'archive', 'cleanup', 'none'] as const
export const categories = localizedRecord<Category | 'none', string>(
  categoryKeys,
  (key) => tr(`common:categories.${key}`),
)
const originKeys = ['own', 'fork', 'third_party', 'unknown'] as const
export const origins = localizedRecord<RepoOrigin, string>(originKeys, (key) =>
  tr(`common:origins.${key}`),
)
export const originShort = localizedRecord<RepoOrigin, string>(originKeys, (key) =>
  tr(`common:originShort.${key}`),
)
export const colors = {
  active: '#3569cc',
  lab: '#2089a4',
  refs: '#7565af',
  archive: '#66758b',
  cleanup: '#c66451',
  none: '#718490',
}
const groupKeys = ['jetbrains', 'ai_tool', 'system', 'standalone', 'custom'] as const
export const groups = localizedRecord<Group, string>(groupKeys, (key) =>
  tr(`common:groups.${key}`),
)
const recommendationKeys = ['keep', 'move', 'clean_artifacts', 'trash'] as const
export const recommendations = localizedRecord<Recommendation, string>(
  recommendationKeys,
  (key) => tr(`common:recommendations.${key}`),
)
const providerKeys = [
  'deepseek',
  'ollama',
  'openai_compatible',
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
] as const
export const providers = localizedRecord<Provider, string>(providerKeys, (key) =>
  tr(`common:providers.${key}`),
)
const actionKeys = [
  'move_project',
  'clean_artifacts',
  'trash_project',
  'ignore',
  'undo_move',
  'clean_ide_record',
  'git_push',
  'delete_github_repo',
] as const
export const actions = localizedRecord<Action, string>(actionKeys, (key) =>
  tr(`common:actions.${key}`),
)

export interface QuickSyncBadge {
  label: string
  tone: 'green' | 'accent' | 'amber' | 'red'
  tooltip: string
  hasDiff: boolean
  status: SyncStatus
}

export function quickSyncBadge(
  repo: GithubRepoRecord,
  localProject?: ProjectRecord,
): QuickSyncBadge | null {
  if (!localProject) return null
  const git = localProject.git
  const branch = git.branch || 'HEAD'
  if (!git.isRepo) {
    return {
      label: tr('common:sync.notGit'),
      tone: 'amber',
      tooltip: tr('common:sync.notGitTooltip'),
      hasDiff: true,
      status: 'error',
    }
  }
  if (git.aheadCount > 0 && git.behindCount > 0) {
    return {
      label: tr('common:sync.diverged', { ahead: git.aheadCount, behind: git.behindCount }),
      tone: 'red',
      tooltip: tr('common:sync.divergedTooltip', {
        branch,
        count: git.aheadCount,
        ahead: git.aheadCount,
        behind: git.behindCount,
      }),
      hasDiff: true,
      status: 'diverged',
    }
  }
  if (git.aheadCount > 0) {
    return {
      label: tr('common:sync.ahead', { count: git.aheadCount }),
      tone: 'accent',
      tooltip: tr('common:sync.aheadTooltip', { branch, count: git.aheadCount }),
      hasDiff: true,
      status: 'ahead',
    }
  }
  if (git.behindCount > 0) {
    return {
      label: tr('common:sync.behind', { count: git.behindCount }),
      tone: 'amber',
      tooltip: tr('common:sync.behindTooltip', { branch, count: git.behindCount }),
      hasDiff: true,
      status: 'behind',
    }
  }
  if (!git.hasUpstream) {
    return {
      label: tr('common:sync.noUpstream'),
      tone: 'amber',
      tooltip: tr('common:sync.noUpstreamTooltip', { branch }),
      hasDiff: true,
      status: 'no_upstream',
    }
  }
  if (repo.pushedAt > (git.lastCommitAt ?? 0) + 60_000) {
    return {
      label: tr('common:sync.remoteNewer'),
      tone: 'amber',
      tooltip: tr('common:sync.remoteNewerTooltip'),
      hasDiff: true,
      status: 'remote_newer',
    }
  }
  const worktreeChanges = git.dirtyCount + git.untrackedCount
  if (worktreeChanges > 0) {
    return {
      label: tr('common:sync.dirtyOnly'),
      tone: 'amber',
      tooltip: tr('common:sync.dirtyOnlyTooltip', { count: worktreeChanges }),
      hasDiff: true,
      status: 'dirty_only',
    }
  }
  return {
    label: tr('common:sync.synced'),
    tone: 'green',
    tooltip: tr('common:sync.syncedTooltip', { branch }),
    hasDiff: false,
    status: 'synced',
  }
}

export function ideLinkStatus(link: IdeLink): { label: string; tone: 'green' | 'amber' | 'red' } {
  if (link.activeAgents > 0) return { label: tr('common:ideLink.activeAgents'), tone: 'red' }
  if (!link.cleanable) return { label: tr('common:ideLink.running'), tone: 'amber' }
  return { label: tr('common:ideLink.clean'), tone: 'green' }
}

const riskTones: Record<RiskFlag, 'red' | 'amber'> = {
  unpushed_commits: 'red',
  no_upstream: 'amber',
  dirty_working_tree: 'amber',
  no_git_repo: 'amber',
  has_sensitive_files: 'red',
  has_local_database: 'red',
  nested_git_repo: 'amber',
  git_error: 'red',
  has_stash: 'amber',
  incomplete_scan: 'red',
  has_active_ide_session: 'red',
}
const riskKeys = Object.keys(riskTones) as RiskFlag[]
export const risks = localizedRecord<RiskFlag, [string, 'red' | 'amber']>(
  riskKeys,
  (flag) => [tr(`common:risks.${flag}`), riskTones[flag]],
)

export function bytes(n: number) {
  const u = Math.min(4, Math.max(0, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024))))
  const value = n / 1024 ** u
  const formatted = new Intl.NumberFormat(i18n.language || 'en', {
    maximumFractionDigits: u ? 2 : 0,
  }).format(value)
  return formatted + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][u]
}

export function ago(ts: number) {
  if (!ts) return tr('common:time.unknown')
  const s = Math.floor((Date.now() - ts) / 1000)
  if (s < 60) return tr('common:time.justNow')
  const rtf = new Intl.RelativeTimeFormat(i18n.language || 'en', { numeric: 'auto' })
  for (const [step, unit] of [
    [31536000, 'year'],
    [2592000, 'month'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ] as const)
    if (s >= step) return rtf.format(-Math.floor(s / step), unit)
  return tr('common:time.justNow')
}

export const time = (ts: number) =>
  ts
    ? new Intl.DateTimeFormat(i18n.language || 'en', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(new Date(ts))
    : tr('common:time.notScanned')

export const shortPath = (fullPath: string) =>
  fullPath.replace(/^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, '~')
export const sum = <T>(items: T[], get: (i: T) => number) => items.reduce((s, p) => s + get(p), 0)
export function plan(
  p: ProjectRecord,
  action: PlannedAction['action'],
  category: Category | null = null,
  artifactPaths: string[] = action === 'clean_artifacts' ? p.artifacts.map((a) => a.path) : [],
): PlannedAction {
  return { projectId: p.id, action, category, artifactPaths, riskConfirmed: false }
}
export const byGroup = <T>(list: T[], get: (item: T) => string) => {
  const map = new Map<string, T[]>()
  for (const item of list) {
    const key = get(item)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(item)
  }
  return [...map.entries()]
}
export const entries = <K extends string, V>(x: Record<K, V>) => Object.entries(x) as [K, V][]

export function syncSummary(diff: GithubSyncDiff): string {
  const branch = diff.branch || 'HEAD'
  const worktreeChanges = diff.dirtyCount + diff.untrackedCount
  switch (diff.status) {
    case 'detached_head':
      return tr('github:syncSummary.detached_head')
    case 'error':
      return tr('github:syncSummary.error', { error: diff.pushBlockedReason || '' })
    case 'diverged':
      return tr('github:syncSummary.diverged', {
        ahead: diff.aheadCount,
        behind: diff.behindCount,
      })
    case 'behind':
      return tr('github:syncSummary.behind', { count: diff.behindCount })
    case 'ahead': {
      const base = diff.upstream
        ? tr('github:syncSummary.ahead', { branch, count: diff.aheadCount })
        : tr('github:syncSummary.aheadNoUpstream', { branch, count: diff.aheadCount })
      return worktreeChanges > 0
        ? base + tr('github:syncSummary.aheadDirtySuffix', { count: worktreeChanges })
        : base
    }
    case 'no_upstream':
      return diff.aheadCount === 0
        ? tr('github:syncSummary.noUpstreamNoCommits', { branch })
        : tr('github:syncSummary.noUpstream', { branch })
    case 'remote_newer':
      return tr('github:syncSummary.remoteNewer')
    case 'dirty_only':
      return tr('github:syncSummary.dirty_only', { count: worktreeChanges })
    case 'synced':
      return tr('github:syncSummary.synced', { branch })
  }
}

export function pushBlockedReason(diff: GithubSyncDiff): string {
  if (diff.isArchived) return tr('github:pushBlocked.archived')
  switch (diff.status) {
    case 'detached_head':
      return tr('github:pushBlocked.detached_head')
    case 'error':
      return tr('github:pushBlocked.invalid_branch')
    case 'diverged':
      return tr('github:pushBlocked.diverged')
    case 'behind':
      return tr('github:pushBlocked.behind')
    case 'remote_newer':
      return tr('github:pushBlocked.remote_newer')
    case 'dirty_only':
      return tr('github:pushBlocked.dirty_only')
    case 'synced':
      return tr('github:pushBlocked.synced')
    case 'no_upstream':
      return diff.aheadCount === 0
        ? tr('github:pushBlocked.no_commits')
        : tr('github:pushBlocked.not_allowed')
    case 'ahead':
      return tr('github:pushBlocked.not_allowed')
  }
}
