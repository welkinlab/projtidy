import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n, { applyDocumentLang, cacheLocale, type ResolvedLocale } from '../../i18n'
import {
  actions,
  ago,
  bytes,
  categories,
  groups,
  ideLinkStatus,
  origins,
  providers,
  pushBlockedReason,
  quickSyncBadge,
  recommendations,
  risks,
  syncSummary,
  time,
  views,
} from '../format'
import {
  ageBuckets,
  folders,
  purposeInfo,
  sizeBuckets,
  sorting,
  titleOf,
} from '../library'
import { decodeIpcError } from '../api'
import type {
  GithubRepoRecord,
  GithubSyncDiff,
  IdeLink,
  ProjectRecord,
} from '../../types'

async function setLocale(locale: ResolvedLocale) {
  await i18n.changeLanguage(locale)
  applyDocumentLang(locale)
  cacheLocale(locale)
}

const baseProject: ProjectRecord = {
  meta: { tags: [], note: '', rating: 0, originOverride: null },
  id: 'p1',
  identity: '1:1',
  name: 'Demo',
  path: '/tmp/Demo',
  rootLabel: 'Projects',
  sourceGroup: 'standalone',
  stacks: ['React'],
  totalBytes: 2048,
  sourceBytes: 1024,
  artifactBytes: 1024,
  artifacts: [],
  sourceLastModified: 0,
  git: {
    isRepo: true,
    remoteUrl: null,
    normalizedRemote: null,
    branch: 'main',
    dirtyCount: 0,
    untrackedCount: 0,
    aheadCount: 2,
    behindCount: 0,
    hasUpstream: true,
    stashCount: 0,
    lastCommitAt: 0,
    recentCommitSubjects: [],
    hasTimeoutOrError: false,
    remoteOwner: null,
    upstreamUrl: null,
    githubFork: null,
    githubParent: null,
    authorMatchRatio: null,
    rootAuthorIsSelf: null,
  },
  riskFlags: [],
  sensitiveFiles: [],
  localDatabases: [],
  duplicateGroupId: null,
  ai: null,
  repoOrigin: 'own',
  originReason: '',
  ideLinks: [],
}

const baseRepo: GithubRepoRecord = {
  id: 'r1',
  name: 'Demo',
  nameWithOwner: 'demo/Demo',
  description: '',
  url: 'https://github.com/demo/Demo',
  sshUrl: '',
  homepageUrl: null,
  isPrivate: false,
  isFork: false,
  isArchived: false,
  isTemplate: false,
  parentNwo: null,
  primaryLanguage: 'TypeScript',
  topics: [],
  defaultBranch: 'main',
  diskUsageBytes: 1024,
  stargazerCount: 0,
  forkCount: 0,
  createdAt: 0,
  updatedAt: 0,
  pushedAt: 0,
  localProjectIds: ['p1'],
  meta: { tags: [], note: '', rating: 0, originOverride: null },
  ai: null,
}

const baseDiff: GithubSyncDiff = {
  repoId: 'r1',
  projectId: 'p1',
  projectName: 'Demo',
  projectPath: '/tmp/Demo',
  status: 'ahead',
  summary: '',
  branch: 'main',
  defaultBranch: 'main',
  upstream: null,
  aheadCount: 2,
  behindCount: 0,
  dirtyCount: 0,
  untrackedCount: 0,
  stashCount: 0,
  aheadCommits: [],
  behindCommits: [],
  changedFiles: [],
  localLastCommitAt: 0,
  remotePushedAt: 0,
  fetched: false,
  canPush: true,
  pushBlockedReason: null,
  isArchived: false,
}

const baseLink: IdeLink = {
  ide: 'Orca',
  kind: 'orca',
  recordId: 'r1',
  running: true,
  activeWorktrees: 1,
  activeAgents: 1,
  cleanable: false,
  note: '',
}

describe('localized formatters', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 0, 10, 12, 0, 0))
    await setLocale('en')
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('localizes labels and library maps in English', () => {
    expect(views.overview).toBe('Overview')
    expect(categories.cleanup).toBe('Needs cleanup')
    expect(origins.third_party).toBe('Third-party repos')
    expect(groups.ai_tool).toBe('AI tools')
    expect(recommendations.clean_artifacts).toBe('Clean artifacts')
    expect(providers.openai).toBe('OpenAI')
    expect(actions.git_push).toBe('Push to cloud')
    expect(risks.unpushed_commits).toEqual(['Unpushed', 'red'])
    expect(sorting().name).toBe('Project name')
    expect(folders().map(([key]) => key)).toEqual(['active', 'lab', 'refs', 'archive', 'cleanup'])
    expect(ageBuckets().find(([key]) => key === 'within_1m')?.[1]).toBe('Within 1 month')
    expect(sizeBuckets().find(([key]) => key === 'gte_1g')?.[1]).toBe('1 GB+')
    expect(titleOf({ preset: 'large' })).toBe('Largest reclaimable')
    expect(purposeInfo(baseProject).text).toContain('No description yet')
  })

  it('localizes labels and library maps in Chinese', async () => {
    await setLocale('zh-CN')
    expect(views.overview).toBe('空间总览')
    expect(categories.cleanup).toBe('建议清理')
    expect(origins.third_party).toBe('他人仓库')
    expect(groups.ai_tool).toBe('AI 工具')
    expect(recommendations.clean_artifacts).toBe('清理产物')
    expect(providers.openai).toBe('OpenAI')
    expect(actions.git_push).toBe('推送云端')
    expect(risks.unpushed_commits).toEqual(['未推送', 'red'])
    expect(sorting().name).toBe('项目名称')
    expect(folders().map(([, label]) => label)).toEqual([
      '正式活跃',
      '实验验证',
      '参考学习',
      '长期归档',
      '建议清理',
    ])
    expect(ageBuckets().find(([key]) => key === 'within_1m')?.[1]).toBe('1 个月内')
    expect(sizeBuckets().find(([key]) => key === 'gte_1g')?.[1]).toBe('1 GB 及以上')
    expect(titleOf({ preset: 'large' })).toBe('可释放空间排行')
    expect(purposeInfo(baseProject).text).toContain('暂无说明')
  })

  it('uses Intl for relative times and dates', async () => {
    const now = Date.now()
    expect(ago(0)).toBe('Unknown')
    expect(ago(now - 30_000)).toBe('just now')
    expect(ago(now - 3 * 3600_000)).toBe('3 hours ago')
    expect(ago(now - 2 * 86400_000)).toBe('2 days ago')
    expect(time(new Date(2024, 0, 2, 3, 4, 5).getTime())).toBe('01/02/2024, 03:04:05')
    expect(time(0)).toBe('Not scanned yet')

    await setLocale('zh-CN')
    expect(ago(0)).toBe('未知')
    expect(ago(now - 30_000)).toBe('刚刚')
    expect(ago(now - 3 * 3600_000)).toBe('3小时前')
    expect(ago(now - 2 * 86400_000)).toBe('前天')
    expect(time(new Date(2024, 0, 2, 3, 4, 5).getTime())).toBe('2024/01/02 03:04:05')
    expect(time(0)).toBe('尚未扫描')
  })

  it('uses i18next plural rules for English and Chinese counts', async () => {
    expect(i18n.t('projects:workspace.cleanConfirmTitle', { count: 1 })).toBe(
      'Slim down 1 project now?',
    )
    expect(i18n.t('projects:workspace.cleanConfirmTitle', { count: 2 })).toBe(
      'Slim down 2 projects now?',
    )
    await setLocale('zh-CN')
    expect(i18n.t('projects:workspace.cleanConfirmTitle', { count: 1 })).toBe(
      '立即瘦身 1 个项目？',
    )
    expect(i18n.t('projects:workspace.cleanConfirmTitle', { count: 2 })).toBe(
      '立即瘦身 2 个项目？',
    )
  })

  it('formats bytes and sync badges in both locales', async () => {
    expect(bytes(1536)).toBe('1.5 KB')
    expect(bytes(1024 ** 3 * 1.234)).toBe('1.23 GB')

    const enBadge = quickSyncBadge(baseRepo, baseProject)!
    expect(enBadge.label).toBe('To push +2')
    expect(enBadge.tooltip).toBe('Local main · 2 commits ahead, ready to push')
    expect(ideLinkStatus(baseLink).label).toBe('Active agents — will skip')
    expect(syncSummary(baseDiff)).toContain('upstream tracking')
    expect(pushBlockedReason({ ...baseDiff, isArchived: true })).toContain('archived')

    await setLocale('zh-CN')
    const zhBadge = quickSyncBadge(baseRepo, baseProject)!
    expect(zhBadge.label).toBe('待推送 +2')
    expect(zhBadge.tooltip).toBe('本地 main · 领先 2 个提交，可直接推送')
    expect(ideLinkStatus(baseLink).label).toBe('有活跃 Agent 将跳过')
    expect(syncSummary(baseDiff)).toContain('上游追踪')
    expect(pushBlockedReason({ ...baseDiff, isArchived: true })).toContain('已归档')
  })

  it('decodes structured IPC errors via the errors namespace with graceful fallback', async () => {
    const raw =
      'PROJTIDY_ERR:{"code":"ai.missingApiKey","params":{"provider":"OpenAI"},"fallback":"Set the OpenAI API key first"}'
    expect(decodeIpcError(raw)).toBe('Set the OpenAI API key first')
    await setLocale('zh-CN')
    expect(decodeIpcError(raw)).toBe('请先设置 OpenAI API Key')
    expect(
      decodeIpcError(
        'PROJTIDY_ERR:{"code":"unknown.code","params":{},"fallback":"English fallback"}',
      ),
    ).toBe('English fallback')
    expect(decodeIpcError('plain failure')).toBe('plain failure')
  })
})
