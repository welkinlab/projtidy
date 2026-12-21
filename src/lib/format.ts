import type {
  Action,
  Category,
  GithubRepoRecord,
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
export const views: Record<View, string> = {
  overview: '空间总览',
  projects: '全部项目',
  risks: '重复与风险',
  github: 'GitHub 仓库',
  history: '操作日志',
  settings: '设置与 AI',
}
export const categories: Record<Category | 'none', string> = {
  active: '正式活跃',
  lab: '实验验证',
  refs: '参考学习',
  archive: '长期归档',
  cleanup: '建议清理',
  none: '未分类',
}
export const origins: Record<RepoOrigin, string> = {
  own: '我的项目',
  fork: '我的 Fork',
  third_party: '他人仓库',
  unknown: '归属待定',
}
export const originShort: Record<RepoOrigin, string> = {
  own: '自有',
  fork: 'Fork',
  third_party: '外部',
  unknown: '待定',
}
export const colors = {
  active: '#3569cc',
  lab: '#2089a4',
  refs: '#7565af',
  archive: '#66758b',
  cleanup: '#c66451',
  none: '#718490',
}
export const groups: Record<Group, string> = {
  jetbrains: 'JetBrains',
  ai_tool: 'AI 工具',
  system: '系统目录',
  standalone: '主目录散落项目',
  custom: '自定义',
}
export const recommendations: Record<Recommendation, string> = {
  keep: '保留',
  move: '移动',
  clean_artifacts: '清理产物',
  trash: '移入废纸篓',
}
export const providers: Record<Provider, string> = {
  deepseek: 'DeepSeek',
  ollama: 'Ollama',
  openai_compatible: 'OpenAI 兼容',
  gemini: 'Gemini',
}
export const actions: Record<Action, string> = {
  move_project: '移动',
  clean_artifacts: '瘦身',
  trash_project: '移入废纸篓',
  ignore: '忽略',
  undo_move: '撤销移动',
  clean_ide_record: '清理 IDE 记录',
  git_push: '推送云端',
  delete_github_repo: '删除云端仓库',
}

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
      label: '非 Git',
      tone: 'amber',
      tooltip: '本地目录尚未初始化 Git 仓库',
      hasDiff: true,
      status: 'error',
    }
  }
  if (git.aheadCount > 0 && git.behindCount > 0) {
    return {
      label: `已分叉 +${git.aheadCount}/-${git.behindCount}`,
      tone: 'red',
      tooltip: `本地 ${branch} 与云端已分叉（领先 ${git.aheadCount} / 落后 ${git.behindCount} 个提交），请先在终端合并或变基`,
      hasDiff: true,
      status: 'diverged',
    }
  }
  if (git.aheadCount > 0) {
    return {
      label: `待推送 +${git.aheadCount}`,
      tone: 'accent',
      tooltip: `本地 ${branch} · 领先 ${git.aheadCount} 个提交，可直接推送`,
      hasDiff: true,
      status: 'ahead',
    }
  }
  if (git.behindCount > 0) {
    return {
      label: `落后 -${git.behindCount}`,
      tone: 'amber',
      tooltip: `本地 ${branch} · 落后云端 ${git.behindCount} 个提交，建议先拉取更新`,
      hasDiff: true,
      status: 'behind',
    }
  }
  if (!git.hasUpstream) {
    return {
      label: '无上游',
      tone: 'amber',
      tooltip: `本地分支 ${branch} 尚未关联上游追踪分支`,
      hasDiff: true,
      status: 'no_upstream',
    }
  }
  if (repo.pushedAt > (git.lastCommitAt ?? 0) + 60_000) {
    return {
      label: '云端更新',
      tone: 'amber',
      tooltip: '云端最后推送晚于本地最新提交，建议先点「检查远端」确认是否有新提交',
      hasDiff: true,
      status: 'remote_newer',
    }
  }
  const worktreeChanges = git.dirtyCount + git.untrackedCount
  if (worktreeChanges > 0) {
    return {
      label: '有改动',
      tone: 'amber',
      tooltip: `已提交代码与云端一致，但工作区有 ${worktreeChanges} 处未提交改动`,
      hasDiff: true,
      status: 'dirty_only',
    }
  }
  return {
    label: '已同步',
    tone: 'green',
    tooltip: `本地 ${branch} 与云端完全同步，工作区干净`,
    hasDiff: false,
    status: 'synced',
  }
}
export function ideLinkStatus(link: IdeLink): { label: string; tone: 'green' | 'amber' | 'red' } {
  if (link.activeAgents > 0) return { label: '有活跃 Agent 将跳过', tone: 'red' }
  if (!link.cleanable) return { label: '运行中将跳过', tone: 'amber' }
  return { label: '将同步移除', tone: 'green' }
}
export const risks: Record<RiskFlag, [string, 'red' | 'amber']> = {
  unpushed_commits: ['未推送', 'red'],
  no_upstream: ['无上游分支', 'amber'],
  dirty_working_tree: ['未提交改动', 'amber'],
  no_git_repo: ['无 Git', 'amber'],
  has_sensitive_files: ['敏感文件', 'red'],
  has_local_database: ['本地数据库', 'red'],
  nested_git_repo: ['嵌套仓库', 'amber'],
  git_error: ['Git 检查异常', 'red'],
  has_stash: ['有暂存记录', 'amber'],
  incomplete_scan: ['扫描不完整', 'red'],
  has_active_ide_session: ['IDE 活跃会话', 'red'],
}
export function bytes(n: number) {
  const u = Math.min(4, Math.max(0, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024))))
  return Number((n / 1024 ** u).toFixed(u ? 2 : 0)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][u]
}
export function ago(ts: number) {
  if (!ts) return '未知'
  const s = Math.floor((Date.now() - ts) / 1000)
  if (s < 60) return '刚刚'
  for (const [step, name] of [
    [31536000, '年'],
    [2592000, '个月'],
    [86400, '天'],
    [3600, '小时'],
    [60, '分钟'],
  ] as const)
    if (s >= step) return Math.floor(s / step) + ' ' + name + '前'
}
export const time = (ts: number) =>
  ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '尚未扫描'
export const shortPath = (fullPath: string) => fullPath.replace(/^\/(?:Users|home)\/[^/]+/, '~')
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
