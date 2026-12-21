export type Group = 'jetbrains' | 'ai_tool' | 'standalone' | 'system' | 'custom'
export type Mode = 'unified' | 'in_place'
export type Provider = 'deepseek' | 'openai_compatible' | 'gemini' | 'ollama'
export type Category = 'active' | 'lab' | 'refs' | 'archive' | 'cleanup'
export type Recommendation = 'keep' | 'clean_artifacts' | 'move' | 'trash'
export type Action =
  | 'clean_artifacts'
  | 'move_project'
  | 'trash_project'
  | 'ignore'
  | 'undo_move'
  | 'clean_ide_record'
export type IdeKind = 'orca' | 'jetbrains' | 'vscode_family'
export type RiskFlag =
  | 'unpushed_commits'
  | 'no_upstream'
  | 'dirty_working_tree'
  | 'no_git_repo'
  | 'has_sensitive_files'
  | 'has_local_database'
  | 'nested_git_repo'
  | 'git_error'
  | 'has_stash'
  | 'incomplete_scan'
  | 'has_active_ide_session'
export type Status = 'success' | 'failed'
export type WarningKind = 'permission_denied' | 'io_error' | 'invalid_root'
export type RepoOrigin = 'own' | 'fork' | 'third_party' | 'unknown'

export interface ScanRoot {
  path: string
  label: string
  group: Group
  enabled: boolean
  depth: number
}

export interface ArtifactRule {
  name: string
  enabled: boolean
}

export interface AiConfig {
  provider: Provider
  baseUrl: string
  model: string
  models: string[]
}

export interface GitHealth {
  isRepo: boolean
  remoteUrl: string | null
  normalizedRemote: string | null
  branch: string | null
  dirtyCount: number
  untrackedCount: number
  aheadCount: number
  behindCount: number
  hasUpstream: boolean
  stashCount: number
  lastCommitAt: number | null
  recentCommitSubjects: string[]
  hasTimeoutOrError: boolean
  remoteOwner: string | null
  upstreamUrl: string | null
  githubFork: boolean | null
  githubParent: string | null
  authorMatchRatio: number | null
  rootAuthorIsSelf: boolean | null
}

export interface AiAssessment {
  summary: string
  category: Category
  recommendedAction: Recommendation
  reason: string
  confidence: number
  analyzedAt: number
  provider: string
}

export interface ArtifactItem {
  path: string
  bytes: number
}

export interface ProjectMeta {
  tags: string[]
  note: string
  rating: number
  originOverride: RepoOrigin | null
}

export interface MetaPatch {
  tags?: string[]
  addTags?: string[]
  removeTags?: string[]
  note?: string
  rating?: number
  category?: Category
  originOverride?: RepoOrigin | null
}

export interface IdeLink {
  ide: string
  kind: IdeKind
  recordId: string
  running: boolean
  activeWorktrees: number
  activeAgents: number
  cleanable: boolean
  note: string
}

export interface ProjectRecord {
  meta: ProjectMeta
  id: string
  identity: string
  name: string
  path: string
  rootLabel: string
  sourceGroup: Group
  stacks: string[]
  totalBytes: number
  sourceBytes: number
  artifactBytes: number
  artifacts: ArtifactItem[]
  sourceLastModified: number
  git: GitHealth
  riskFlags: RiskFlag[]
  sensitiveFiles: string[]
  localDatabases: string[]
  duplicateGroupId: string | null
  ai: AiAssessment | null
  repoOrigin: RepoOrigin
  originReason: string
  ideLinks: IdeLink[]
}

export interface ScanWarning {
  path: string
  kind: WarningKind
  reason: string
}

export interface ScanReport {
  projects: ProjectRecord[]
  warnings: ScanWarning[]
  scannedAt: number
}

export interface ScanProgressEvent {
  phase: string
  completed: number
  total: number
  current: string
}

export interface PlannedAction {
  projectId: string
  action: Action
  category: Category | null
  artifactPaths: string[]
  riskConfirmed: boolean
  cleanIdeLinks?: boolean
}

export interface ActionPreviewItem {
  projectId: string
  action: Action
  source: string
  destination: string | null
  artifacts: ArtifactItem[]
  estimatedBytes: number
  risks: RiskFlag[]
  requiresConfirmation: boolean
  conflict: string | null
  ideLinks: IdeLink[]
}

export interface ActionLogEntry {
  id: string
  timestamp: number
  action: Action
  source: string
  destination: string | null
  freedBytes: number
  status: Status
  undoable: boolean
  error: string | null
  undoOf: string | null
  identity: string | null
}

export interface ExecutionReport {
  dryRun: boolean
  items: ActionPreviewItem[]
  logs: ActionLogEntry[]
}

export interface IdeInfo {
  name: string
  path: string
}

export interface AppConfig {
  scanRoots: ScanRoot[]
  targetDir: string
  mode: Mode
  artifactRules: ArtifactRule[]
  ignoredPaths: string[]
  myGitOwners: string[]
  ai: AiConfig
}

export type ConfigView = AppConfig & { ai: AiConfig & { hasApiKey: boolean } }

export type View = 'overview' | 'projects' | 'risks' | 'history' | 'settings'
export type Theme = 'system' | 'light' | 'dark'
export type Target = {
  id?: string
  category?: Category
  origin?: RepoOrigin
  tag?: string
  smart?: 'heavy' | 'stale' | 'private' | 'noGit' | 'star'
  root?: string
  preset?: 'unclassified' | 'large'
  tab?: 'duplicates' | 'risks'
}
