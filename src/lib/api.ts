import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open, save } from '@tauri-apps/plugin-dialog'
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
export const api = {
  config: () => invoke<ConfigView>('get_config'),
  saveConfig: (config: AppConfig) => invoke<ConfigView>('save_config', { config }),
  setKey: (apiKey: string) => invoke<void>('set_api_key', { apiKey }),
  clearKey: () => invoke<void>('clear_api_key'),
  scan: () => invoke<ScanReport>('scan_projects'),
  inventory: () => invoke<ScanReport>('get_inventory'),
  ollama: () => invoke<string[]>('list_ollama_models'),
  test: () => invoke<boolean>('test_ai_connection'),
  analyze: (projectId: string) => invoke<ProjectRecord>('analyze_project', { projectId }),
  batch: (projectIds: string[]) => invoke<ProjectRecord[]>('analyze_projects', { projectIds }),
  meta: (projectId: string, patch: MetaPatch) =>
    invoke<ProjectRecord>('update_project_meta', { projectId, patch }),
  batchMeta: (projectIds: string[], patch: MetaPatch) =>
    invoke<ProjectRecord[]>('batch_update_project_meta', { projectIds, patch }),
  readme: (projectId: string) => invoke<string>('get_project_readme', { projectId }),
  classify: (projectId: string, category: Category) =>
    invoke<ProjectRecord>('set_project_category', { projectId, category }),
  exportBriefs: (path: string, projectIds?: string[]) =>
    invoke<number>('export_ai_briefs', { path, projectIds }),
  importResults: (path: string) => invoke<ProjectRecord[]>('import_ai_results', { path }),
  preview: (actions: PlannedAction[]) => invoke<ExecutionReport>('preview_actions', { actions }),
  execute: (actions: PlannedAction[], dryRun: boolean) =>
    invoke<ExecutionReport>('execute_actions', { actions, dryRun }),
  logs: () => invoke<ActionLogEntry[]>('get_action_logs'),
  undo: (logId: string) => invoke<ActionLogEntry>('undo_move', { logId }),
  index: () => invoke<string>('export_index_md'),
  detectGitOwners: () => invoke<string[]>('detect_git_owners'),
  verifyGithubForks: () => invoke<ProjectRecord[]>('verify_github_forks'),
  githubInventory: () => invoke<GithubInventory>('get_github_inventory'),
  syncGithubRepos: () => invoke<GithubInventory>('sync_github_repos'),
  githubReadme: (nameWithOwner: string) =>
    invoke<string>('get_github_readme', { nameWithOwner }),
  githubMeta: (repoId: string, patch: MetaPatch) =>
    invoke<GithubRepoRecord>('update_github_repo_meta', { repoId, patch }),
  batchGithubMeta: (repoIds: string[], patch: MetaPatch) =>
    invoke<GithubRepoRecord[]>('batch_update_github_repo_meta', { repoIds, patch }),
  analyzeGithubRepo: (repoId: string) =>
    invoke<GithubRepoRecord>('analyze_github_repo', { repoId }),
  analyzeGithubRepos: (repoIds: string[]) =>
    invoke<GithubRepoRecord[]>('analyze_github_repos', { repoIds }),
  setGithubRepoArchived: (repoId: string, archived: boolean) =>
    invoke<GithubRepoRecord>('set_github_repo_archived', { repoId, archived }),
  setGithubRepoVisibility: (repoId: string, isPrivate: boolean) =>
    invoke<GithubRepoRecord>('set_github_repo_visibility', { repoId, isPrivate }),
  cloneGithubRepo: (repoId: string, category: Category) =>
    invoke<string>('clone_github_repo', { repoId, category }),
  githubSyncDiff: (repoId: string, projectId: string, fetch?: boolean) =>
    invoke<GithubSyncDiff>('inspect_github_sync_diff', { repoId, projectId, fetch }),
  pushGithubRepo: (repoId: string, projectId: string) =>
    invoke<PushResult>('push_github_repo', { repoId, projectId }),
  checkGithubDeleteScope: () => invoke<boolean>('check_github_delete_scope'),
  deleteGithubRepo: (repoId: string, confirmNwo: string) =>
    invoke<ActionLogEntry>('delete_github_repo', { repoId, confirmNwo }),
  openUrl: (url: string) => invoke<void>('open_external_url', { url }),
  ides: () => invoke<IdeInfo[]>('detect_ides'),
  reveal: (path: string) => invoke<void>('reveal_in_finder', { path }),
  terminal: (path: string) => invoke<void>('open_in_terminal', { path }),
  ide: (path: string, ide: string) => invoke<void>('open_in_ide', { path, ide }),
  privacy: () => invoke<void>('open_privacy_settings'),
  progress: (fn: (e: ScanProgressEvent) => void) =>
    listen<ScanProgressEvent>('scan-progress', (e) => fn(e.payload)),
  directory: () => open({ directory: true, multiple: false, title: '选择目录' }),
  openJson: () => open({ filters: json, multiple: false, title: '导入 AI 分析结果' }),
  saveJson: () =>
    save({ filters: json, defaultPath: 'project-briefs.json', title: '导出到新的 JSON 文件' }),
}
