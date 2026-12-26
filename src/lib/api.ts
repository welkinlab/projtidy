import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open, save } from '@tauri-apps/plugin-dialog'
import i18n, { translate } from '../i18n'
import type { ResolvedLocale } from '../i18n'
import type {
  ActionLogEntry,
  AppConfig,
  Category,
  ConfigView,
  ExecutionReport,
  GithubInventory,
  GithubRepoRecord,
  GithubSyncDiff,
  IdeInfo,
  MetaPatch,
  PlannedAction,
  ProjectRecord,
  PushResult,
  ScanProgressEvent,
  ScanReport,
} from '../types'

const json = [{ name: 'JSON', extensions: ['json'] }]
const IPC_ERROR_PREFIX = 'PROJTIDY_ERR:'

type IpcErrorPayload = {
  code?: string
  params?: Record<string, unknown>
  fallback?: string
}

function parseIpcPayload(rest: string): IpcErrorPayload | undefined {
  try {
    return JSON.parse(rest) as IpcErrorPayload
  } catch {
    const end = rest.indexOf('}')
    if (end === -1) return undefined
    try {
      return JSON.parse(rest.slice(0, end + 1)) as IpcErrorPayload
    } catch {
      return undefined
    }
  }
}

export function decodeIpcError(raw: unknown): string {
  const text =
    typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : String(raw)
  const marker = text.indexOf(IPC_ERROR_PREFIX)
  if (marker === -1) return text
  const payload = parseIpcPayload(text.slice(marker + IPC_ERROR_PREFIX.length))
  if (!payload) return text
  const fallback = payload.fallback || text
  if (payload.code) {
    const key = `errors:${payload.code}`
    if (i18n.exists(key)) {
      return translate(key, (payload.params ?? {}) as Record<string, unknown>)
    }
  }
  return fallback
}

function invokeT<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args).catch((error: unknown) => {
    throw decodeIpcError(error)
  })
}

export const api = {
  config: () => invokeT<ConfigView>('get_config'),
  saveConfig: (config: AppConfig) => invokeT<ConfigView>('save_config', { config }),
  setKey: (apiKey: string) => invokeT<void>('set_api_key', { apiKey }),
  clearKey: () => invokeT<void>('clear_api_key'),
  scan: () => invokeT<ScanReport>('scan_projects'),
  inventory: () => invokeT<ScanReport>('get_inventory'),
  ollama: () => invokeT<string[]>('list_ollama_models'),
  test: () => invokeT<boolean>('test_ai_connection'),
  analyze: (projectId: string, locale: ResolvedLocale) =>
    invokeT<ProjectRecord>('analyze_project', { projectId, locale }),
  batch: (projectIds: string[], locale: ResolvedLocale) =>
    invokeT<ProjectRecord[]>('analyze_projects', { projectIds, locale }),
  meta: (projectId: string, patch: MetaPatch) =>
    invokeT<ProjectRecord>('update_project_meta', { projectId, patch }),
  batchMeta: (projectIds: string[], patch: MetaPatch) =>
    invokeT<ProjectRecord[]>('batch_update_project_meta', { projectIds, patch }),
  readme: (projectId: string) => invokeT<string>('get_project_readme', { projectId }),
  classify: (projectId: string, category: Category) =>
    invokeT<ProjectRecord>('set_project_category', { projectId, category }),
  exportBriefs: (path: string, projectIds?: string[]) =>
    invokeT<number>('export_ai_briefs', { path, projectIds }),
  importResults: (path: string) => invokeT<ProjectRecord[]>('import_ai_results', { path }),
  preview: (actions: PlannedAction[]) => invokeT<ExecutionReport>('preview_actions', { actions }),
  execute: (actions: PlannedAction[], dryRun: boolean) =>
    invokeT<ExecutionReport>('execute_actions', { actions, dryRun }),
  logs: () => invokeT<ActionLogEntry[]>('get_action_logs'),
  undo: (logId: string) => invokeT<ActionLogEntry>('undo_move', { logId }),
  index: () => invokeT<string>('export_index_md'),
  detectGitOwners: () => invokeT<string[]>('detect_git_owners'),
  verifyGithubForks: () => invokeT<ProjectRecord[]>('verify_github_forks'),
  githubInventory: () => invokeT<GithubInventory>('get_github_inventory'),
  syncGithubRepos: () => invokeT<GithubInventory>('sync_github_repos'),
  githubReadme: (nameWithOwner: string) =>
    invokeT<string>('get_github_readme', { nameWithOwner }),
  githubMeta: (repoId: string, patch: MetaPatch) =>
    invokeT<GithubRepoRecord>('update_github_repo_meta', { repoId, patch }),
  batchGithubMeta: (repoIds: string[], patch: MetaPatch) =>
    invokeT<GithubRepoRecord[]>('batch_update_github_repo_meta', { repoIds, patch }),
  analyzeGithubRepo: (repoId: string, locale: ResolvedLocale) =>
    invokeT<GithubRepoRecord>('analyze_github_repo', { repoId, locale }),
  analyzeGithubRepos: (repoIds: string[], locale: ResolvedLocale) =>
    invokeT<GithubRepoRecord[]>('analyze_github_repos', { repoIds, locale }),
  setGithubRepoArchived: (repoId: string, archived: boolean) =>
    invokeT<GithubRepoRecord>('set_github_repo_archived', { repoId, archived }),
  setGithubRepoVisibility: (repoId: string, isPrivate: boolean) =>
    invokeT<GithubRepoRecord>('set_github_repo_visibility', { repoId, isPrivate }),
  cloneGithubRepo: (repoId: string, category: Category) =>
    invokeT<string>('clone_github_repo', { repoId, category }),
  githubSyncDiff: (repoId: string, projectId: string, fetch?: boolean) =>
    invokeT<GithubSyncDiff>('inspect_github_sync_diff', { repoId, projectId, fetch }),
  pushGithubRepo: (repoId: string, projectId: string) =>
    invokeT<PushResult>('push_github_repo', { repoId, projectId }),
  checkGithubDeleteScope: () => invokeT<boolean>('check_github_delete_scope'),
  deleteGithubRepo: (repoId: string, confirmNwo: string) =>
    invokeT<ActionLogEntry>('delete_github_repo', { repoId, confirmNwo }),
  openUrl: (url: string) => invokeT<void>('open_external_url', { url }),
  ides: () => invokeT<IdeInfo[]>('detect_ides'),
  reveal: (path: string) => invokeT<void>('reveal_in_finder', { path }),
  terminal: (path: string) => invokeT<void>('open_in_terminal', { path }),
  ide: (path: string, ide: string) => invokeT<void>('open_in_ide', { path, ide }),
  privacy: () => invokeT<void>('open_privacy_settings'),
  progress: (fn: (e: ScanProgressEvent) => void) =>
    listen<ScanProgressEvent>('scan-progress', (e) => fn(e.payload)),
  directory: () =>
    open({
      directory: true,
      multiple: false,
      title: i18n.t('common:dialog.chooseDirectory') as string,
    }),
  openJson: () =>
    open({
      filters: json,
      multiple: false,
      title: i18n.t('common:dialog.importAiResults') as string,
    }),
  saveJson: () =>
    save({
      filters: json,
      defaultPath: 'project-briefs.json',
      title: i18n.t('common:dialog.exportJson') as string,
    }),
}
