# ProjTidy Phase 3 · IPC 对接

所有命令都通过 `@tauri-apps/api/core` 的 `invoke` 调用。命令名和枚举值用 snake_case，入参对象键、返回字段和事件字段用 camelCase。失败时 Promise 拒绝并返回字符串。时间为 Unix 毫秒，未发现源码时间时为 0。路径是绝对路径，字节数以逻辑文件大小计算。

## 命令

| invoke 命令 | 参数对象 | 成功返回 |
| --- | --- | --- |
| `get_config` | 无 | ConfigView |
| `save_config` | `{ config: AppConfig }` | ConfigView |
| `set_api_key` | `{ apiKey: string }` | null |
| `clear_api_key` | 无 | null |
| `scan_projects` | 无 | ScanReport |
| `get_inventory` | 无 | ScanReport |
| `list_ollama_models` | 无 | string[] |
| `test_ai_connection` | 无 | boolean |
| `update_project_meta` | `{ projectId: string, patch: MetaPatch }` | ProjectRecord |
| `batch_update_project_meta` | `{ projectIds: string[], patch: MetaPatch }` | ProjectRecord[]，去重后按输入顺序返回 |
| `get_project_readme` | `{ projectId: string }` | string，顶层 README 节选，不存在或不安全时为空字符串 |
| `set_project_category` | `{ projectId: string, category: Category }` | ProjectRecord，已有评估仅改分类，否则创建 manual 评估 |
| `analyze_project` | `{ projectId: string }` | ProjectRecord |
| `analyze_projects` | `{ projectIds: string[] }` | ProjectRecord[] |
| `export_ai_briefs` | `{ path: string, projectIds?: string[] }` | number，导出条数 |
| `import_ai_results` | `{ path: string }` | ProjectRecord[] |
| `preview_actions` | `{ actions: PlannedAction[] }` | ExecutionReport |
| `execute_actions` | `{ actions: PlannedAction[], dryRun: boolean }` | ExecutionReport |
| `get_action_logs` | 无 | ActionLogEntry[]，按时间正序 |
| `undo_move` | `{ logId: string }` | ActionLogEntry |
| `export_index_md` | 无 | string，生成的 INDEX.md 路径 |
| `detect_git_owners` | 无 | string[]，自动探测本机 Git 账号名（`github.user` / `gh`） |
| `verify_github_forks` | 无 | ProjectRecord[]，通过本机已登录 `gh` 只读核验 GitHub Fork 并更新缓存 |
| `get_github_inventory` | 无 | GithubInventory（读取 `github-cache.json` 并实时刷新 `localProjectIds`） |
| `sync_github_repos` | 无 | GithubInventory（通过本机 `gh` 同步远端仓库并保留已有 meta/ai） |
| `get_github_readme` | `{ nameWithOwner: string }` | string（远端 README 前 6000 字符，无 README 时为空串） |
| `update_github_repo_meta` | `{ repoId: string, patch: MetaPatch }` | GithubRepoRecord |
| `batch_update_github_repo_meta` | `{ repoIds: string[], patch: MetaPatch }` | GithubRepoRecord[] |
| `analyze_github_repo` | `{ repoId: string }` | GithubRepoRecord |
| `analyze_github_repos` | `{ repoIds: string[] }` | GithubRepoRecord[] |
| `set_github_repo_archived` | `{ repoId: string, archived: boolean }` | GithubRepoRecord |
| `set_github_repo_visibility` | `{ repoId: string, isPrivate: boolean }` | GithubRepoRecord |
| `clone_github_repo` | `{ repoId: string, category: Category }` | string（克隆后的绝对路径，拒绝 `cleanup`、已存在目录与符号链接） |
| `inspect_github_sync_diff` | `{ repoId: string, projectId: string, fetch?: boolean }` | GithubSyncDiff（只读对比本地与远端提交；`fetch: true` 时执行 `git fetch --prune --no-tags`） |
| `push_github_repo` | `{ repoId: string, projectId: string }` | PushResult（安全推送已提交 commit，禁止强推与归档仓库，自动刷新本地/云端缓存并记录 `git_push` 日志） |
| `check_github_delete_scope` | 无 | boolean（解析 `gh auth status` 检查是否具备 `delete_repo` scope） |
| `delete_github_repo` | `{ repoId: string, confirmNwo: string }` | ActionLogEntry（精确匹配仓库名后调用 `gh repo delete --yes`，记录 `delete_github_repo` 日志，仅移除云端缓存不删本地） |
| `open_external_url` | `{ url: string }` | null（仅允许 `http://` / `https://`） |
| `detect_ides` | 无 | IdeInfo[] |
| `reveal_in_finder` | `{ path: string }` | null |
| `open_in_terminal` | `{ path: string }` | null |
| `open_in_ide` | `{ path: string, ide: string }`，ide 取 IdeInfo.name | null |
| `open_privacy_settings` | 无 | null |

## 接入顺序

1. 首次 `get_config` 初始化本机预设。用 `get_inventory` 查看缓存。订阅 `listen<ScanProgressEvent>('scan-progress', ...)` 后调用 `scan_projects`，组件卸载时解除订阅。阶段依次为 `discover`、`measure`、`done`。遇到 `warnings[].kind === 'permission_denied'` 时可显示受限路径和隐私设置入口。扫描范围由启用的根目录和深度决定，默认排除 CodeWorkspace。若需重新盘点已归档项目，可显式添加分类目录作为扫描根。
2. 切换通道时先保存配置，随后调用密钥命令，再次读取配置更新 `hasApiKey`。密钥跟随当前已保存的 provider，OpenAI 兼容服务还按 baseUrl 隔离。DeepSeek 固定使用 https://api.deepseek.com，Gemini 使用 Google v1beta，Ollama 固定使用本机 11434 端口。仅 openai_compatible 采用自定义 baseUrl，填到版本路径为止。切换时同步设置相应 model 与 models。测试连接会向模型发送虚拟项目，可能产生费用。批量分析按顺序逐个保存，发生错误后可读取缓存查看已成功部分。
3. 用 dialog 选择一个新的 JSON 文件导出摘要，省略 projectIds 导出全部。导出是 `{ projectId, brief }[]`，不附加项目绝对路径。每项最多 4800 字符，包含应用清单、相对源码路径、文档、最多 3 份入口源码节选和最近 10 条提交标题。会跳过疑似凭据行，交给外部服务前仍应审阅。导入使用下方 JSON 数组，projectId 必须匹配当前缓存，confidence 在 0 到 1 之间。
4. 队列每个项目仅一项。清理或移动时把选中的 `artifacts[].path` 放入 artifactPaths，单纯移动传空数组。移动的 category 可取 active、lab、refs、archive，其他动作传 null。统一模式在 targetDir 内分类，原地模式在项目父目录内分类，archive 自动补当年年份。忽略项目写入 ignoredPaths，移除相应路径再扫描可恢复。
5. `riskConfirmed` 初始为 false。调用 preview_actions 或传 dryRun 为 true，检查 conflict 并逐项展示 risks、source、destination 和 artifacts。凡 requiresConfirmation 为 true，须经用户明确勾选后才将该项的 riskConfirmed 设为 true。最终确认后传 dryRun 为 false。冲突或未确认风险会在整批开始前拒绝。运行期失败可导致部分完成，应检查 logs 的 status 和 error，再刷新缓存与日志。废纸篓操作的 freedBytes 是移入的逻辑字节数，实际空间取决于后续清空情况。只对 undoable 的移动调用 undo_move。移动后项目 ID 随路径变化。
6. `export_index_md` 在 targetDir 下生成 INDEX.md，遇到非 ProjTidy 索引会拒绝覆盖。先导出再按需重新扫描，避免缓存被新扫描范围替换。

```json
[
  {
    "projectId": "替换为导出的项目 ID",
    "summary": "用于验证图表交互的演示项目",
    "features": ["按日期筛选销售数据", "切换折线图和柱状图"],
    "category": "lab",
    "recommendedAction": "keep",
    "reason": "仍在迭代",
    "confidence": 0.86
  }
]
```

本地与 GitHub 的 AiAssessment 共用可选字段 `features`。模型应提供 2–4 条有依据的核心功能，空模板或证据不足时返回空数组。旧缓存及旧导入缺省为 `[]`。模型及导入结果去除首尾空白、空项和重复项，每项最多 60 字符，最多保留 5 项。

## TypeScript 字段对照

```ts
type Group = 'jetbrains' | 'ai_tool' | 'standalone' | 'system' | 'custom'
type Mode = 'unified' | 'in_place'
type Provider = 'deepseek' | 'openai_compatible' | 'gemini' | 'ollama'
type Category = 'active' | 'lab' | 'refs' | 'archive' | 'cleanup'
type Recommendation = 'keep' | 'clean_artifacts' | 'move' | 'trash'
type Action = 'clean_artifacts' | 'move_project' | 'trash_project' | 'ignore' | 'undo_move' | 'clean_ide_record' | 'git_push' | 'delete_github_repo'
type IdeKind = 'orca' | 'jetbrains' | 'vscode_family'
type RiskFlag = 'unpushed_commits' | 'no_upstream' | 'dirty_working_tree' | 'no_git_repo' | 'has_sensitive_files' | 'has_local_database' | 'nested_git_repo' | 'git_error' | 'has_stash' | 'incomplete_scan' | 'has_active_ide_session'
type Status = 'success' | 'failed'
type WarningKind = 'permission_denied' | 'io_error' | 'invalid_root'
type RepoOrigin = 'own' | 'fork' | 'third_party' | 'unknown'

interface ScanRoot {
  path: string
  label: string
  group: Group
  enabled: boolean
  depth: number
}

interface ArtifactRule {
  name: string
  enabled: boolean
}

interface AiConfig {
  provider: Provider
  baseUrl: string
  model: string
  models: string[]
}

interface GitHealth {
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

interface AiAssessment {
  summary: string
  features?: string[]
  category: Category
  recommendedAction: Recommendation
  reason: string
  confidence: number
  analyzedAt: number
  provider: string
}

interface ArtifactItem {
  path: string
  bytes: number
}

interface ProjectMeta {
  tags: string[]
  note: string
  rating: number
  originOverride: RepoOrigin | null
}

interface MetaPatch {
  tags?: string[]
  addTags?: string[]
  removeTags?: string[]
  note?: string
  rating?: number
  category?: Category
  originOverride?: RepoOrigin | null
}

interface IdeLink {
  ide: string
  kind: IdeKind
  recordId: string
  running: boolean
  activeWorktrees: number
  activeAgents: number
  cleanable: boolean
  note: string
}

interface ProjectRecord {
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

interface ScanWarning {
  path: string
  kind: WarningKind
  reason: string
}

interface ScanReport {
  projects: ProjectRecord[]
  warnings: ScanWarning[]
  scannedAt: number
}

interface ScanProgressEvent {
  phase: string
  completed: number
  total: number
  current: string
}

interface PlannedAction {
  projectId: string
  action: Action
  category: Category | null
  artifactPaths: string[]
  riskConfirmed: boolean
  cleanIdeLinks?: boolean
}

interface ActionPreviewItem {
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

interface ActionLogEntry {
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

interface ExecutionReport {
  dryRun: boolean
  items: ActionPreviewItem[]
  logs: ActionLogEntry[]
}

interface IdeInfo {
  name: string
  path: string
}

interface GithubRepoRecord {
  id: string
  name: string
  nameWithOwner: string
  description: string
  url: string
  sshUrl: string
  homepageUrl: string | null
  isPrivate: boolean
  isFork: boolean
  isArchived: boolean
  isTemplate: boolean
  parentNwo: string | null
  primaryLanguage: string | null
  topics: string[]
  defaultBranch: string | null
  diskUsageBytes: number
  stargazerCount: number
  forkCount: number
  createdAt: number
  updatedAt: number
  pushedAt: number
  localProjectIds: string[]
  meta: ProjectMeta
  ai: AiAssessment | null
}

interface GithubInventory {
  login: string
  repos: GithubRepoRecord[]
  syncedAt: number
}

type SyncStatus = 'synced' | 'ahead' | 'behind' | 'diverged' | 'dirty_only' | 'no_upstream' | 'remote_newer' | 'detached_head' | 'error'

interface CommitBrief {
  hash: string
  timestamp: number
  subject: string
}

interface GithubSyncDiff {
  repoId: string
  projectId: string
  projectName: string
  projectPath: string
  status: SyncStatus
  summary: string
  branch: string | null
  defaultBranch: string | null
  upstream: string | null
  aheadCount: number
  behindCount: number
  dirtyCount: number
  untrackedCount: number
  stashCount: number
  aheadCommits: CommitBrief[]
  behindCommits: CommitBrief[]
  changedFiles: string[]
  localLastCommitAt: number | null
  remotePushedAt: number
  fetched: boolean
  canPush: boolean
  pushBlockedReason: string | null
  isArchived: boolean
}

interface PushResult {
  diff: GithubSyncDiff
  project: ProjectRecord
  repo: GithubRepoRecord
  output: string
  log: ActionLogEntry
}

interface AppConfig {
  scanRoots: ScanRoot[]
  targetDir: string
  mode: Mode
  artifactRules: ArtifactRule[]
  ignoredPaths: string[]
  myGitOwners: string[]
  ai: AiConfig
}

type ConfigView = AppConfig & { ai: AiConfig & { hasApiKey: boolean } }
```

## 桌面集成

- 共 43 条命令。应用标识符为 `com.projtidy.desktop`。
- API Key 以明文独立存放在 `~/Library/Application Support/com.projtidy.desktop/secrets.json`，权限为 `0600`，仅当前用户可读写。同一用户运行的其他程序也可能读到该文件，请勿分享。密钥不会写入 `config.json`、扫描缓存或操作日志。升级后需重新保存密钥，应用不会读取或删除旧存储中的记录。
- 文件使用 JSON 字符串映射，键为 `deepseek`、`gemini` 或 `openai_compatible:<去除末尾斜杠的 baseUrl>`。写入采用原子替换，清除最后一项会删除文件。Ollama 无需密钥，拒绝保存和清除。
- `get_config` 和 `save_config` 只通过 `ai.hasApiKey` 返回当前服务是否已配置密钥。文件或条目不存在时返回 `false`。符号链接、非普通文件或损坏的 JSON 会导致读写报错，不会回显密钥。
- DeepSeek Reasoner 请求省略 response_format，仍通过容错解析器提取 JSON。
- reveal_in_finder 支持定位目录和导出的 INDEX.md。终端和 IDE 仅接受目录。

## 资产库与 Quick Look

- 元数据只写 inventory-cache.json，旧记录默认无标签、备注为空、评分为 0。标签按 tags 整组替换、addTags 追加、removeTags 移除的顺序处理。忽略空串，去首尾空白并去重，每项最多 30 个标签，单个最多 32 个字符。备注最多 4000 字，评分为 0 到 5 的整数。批量请求中任一项目不存在或不合法，整批不写入。分类复用 set_project_category，拖拽不会移动文件。
- 重扫时先按路径，再按非空设备与 inode 标识匹配旧记录的 meta。相同路径的 manual 分类可跨源码变更保留；其他 AI 结果仍要求源码修改时间一致。INDEX.md 的用途列包含非空星级、备注和标签。AI 摘要不会附加这些个人记录。
- get_project_readme 仅查缓存项目的顶层 README*，优先 README.md。复用 metadata_text，拒绝敏感文件、符号链接和硬链接，最多读 24000 字节、返回 6000 字符。前端以纯文本显示，不加载外链或 HTML。

## Phase 5 · 仓库归属与 Fork 识别

- `AppConfig` 新增 `myGitOwners`（大小写不敏感匹配，去空格去重，最多 50 项）；旧配置缺少该字段时默认空数组。首次创建 `config.json` 时自动探测本机 `git config --global github.user` 与 `gh` 登录名。保存配置更新 `myGitOwners` 后，后端立即重算缓存中所有项目的 `repoOrigin` 与 `originReason`，无需重扫磁盘。
- `MetaPatch.originOverride` 支持三态：不传保持不变、传 `null` 恢复自动识别、传 `RepoOrigin` 字符串设为手动覆盖（重扫保留）。
- 扫描阶段纯离线执行，零网络请求；仅用户主动点击「一键核验 GitHub Fork」调用 `verify_github_forks` 时通过本机 `gh api graphql` 只读批量查询（每批最多 40 个仓库）。

## Phase 6 · IDE 关联探测与安全同步清理

- 扫描期只读采集一次本机 `IdeIndex`（Orca CLI `repo list` / `worktree ps`；JetBrains `options/recentProjects.xml` / `recentSolutions.xml`；VS Code / Cursor / Trae / Windsurf 只读 `state.vscdb`），映射为 `ProjectRecord.ideLinks`。所有新增字段均带 `#[serde(default)]`，向后兼容旧缓存与旧队列。
- `Action::CleanIdeRecord`（`clean_ide_record`）记录废纸篓删除后的 IDE 记录清理结果（含跳过原因，绝不回滚或中断物理文件移入废纸篓）。
- `RiskFlag::HasActiveIdeSession`（`has_active_ide_session`）：当项目在 Orca 中存在活跃 Agent 时标记，并在预演弹窗强制 `requiresConfirmation = true`。
- 删除预演（`preview_actions`）会刷新 `ActionPreviewItem.ideLinks`。实际执行仅在 `action === 'trash_project'` 成功且用户勾选 `cleanIdeLinks === true` 时触发清理：Orca 调用官方 `orca repo hide`；JetBrains 与 VS Code 系列先二次复检实时进程，仅在未运行时创建 `.projtidy.bak` 备份后原子更新 XML 或在事务中更新 SQLite。

## Phase 10 · GitHub 云端仓库资产库

- 独立缓存 `~/Library/Application Support/com.projtidy.desktop/github-cache.json`，与本地磁盘统计、风险扫描、移动/废纸篓队列完全隔离。
- 复用本机已登录 `gh` CLI，不要求单独配置 GitHub Token；重新同步按 `id` 或忽略大小写的 `nameWithOwner` 保留已有 `meta`（tags/note/rating）与 `ai` 评估。
- `get_github_inventory` 读取缓存时实时刷新 `localProjectIds`，兼容精确匹配与 `myGitOwners` + `login` 的改名匹配（例如旧名 `demo-old/app` 匹配 `demo-new/app`）。
- 提供云端仓库资产管理（同步、README 预览、AI 分析、浏览器打开、Clone、Archive/Unarchive、Private ↔ Public 切换、版本差异对比与安全快进推送 `git_push`），以及仅限单仓库强确认的远端删除（需 `delete_repo` scope 与手动精确输入 `owner/repo`，仅移除云端缓存，绝不删除本地硬盘代码）。

## Phase 3 验收与本机打包

- Rust 格式、检查和测试通过，24 项测试全部成功，无编译警告。新增覆盖旧缓存兼容、单条与批量标签更新、非法值整批回滚、备注和手动分类跨重扫保留、按文件身份继承、索引内容以及 README 长度和链接拦截。
- TypeScript 类型检查和生产构建通过。26 条 Rust IPC 命令都能在 src/lib/api.ts 与本文命令表中找到。
- 用 ego-lite 和 36 个虚构项目实测浅深色、网格和列表、195–340 px 缩放、横向筛选、备注与标签搜索、⌘ Enter 保存、星级编辑、Shift 连选和方向键、空格和双击预览、双侧栏开关、图表下钻及重复组联动。双选拖到分类后，两项均更新分类；单张拖到标签后追加标签。1080 × 680 下左右栏分别占 228 和 312 px，中栏占 540 px，队列和多选条同时出现时没有横向溢出。临时 QA 页面及截图已清理。
- 重新执行 `pnpm tauri build --bundles app`，生成 `src-tauri/target/release/bundle/macos/ProjTidy.app`（arm64，16.83 MiB，com.projtidy.desktop）。已完成本机 ad hoc 签名，严格验证返回 valid on disk。未启动真实桌面应用或扫描其他项目，WKWebView 原生交互及系统授权未实测。

### Phase 2 历史记录与签名命令

- `cd src-tauri && cargo fmt --check && cargo check && cargo test` 通过，20 项单测全部成功，无 Rust 警告。
- 根目录的 `pnpm exec tsc --noEmit && pnpm run build` 和 `pnpm tauri build --bundles app` 通过，Tauri 输出 arm64 Release 包（16.65 MiB），没有标识符后缀警告。
- 使用 ego-lite 与模拟 Tauri IPC 检查了 36 个虚构项目的图表跳转、1080 × 680 深色工作台、手动分类、批量入队、冲突禁用、刷新预演重置确认、模拟执行回显与设置保存。未扫描真实项目。测试使用临时目录，未验证真实模型、真实密钥写入、TCC 授权、废纸篓放回或真实跨卷移动。
- 本机 Tauri 默认仅生成链接器签名，首次严格验证提示资源未签名。本次已对最终应用包执行下列本地 ad hoc 签名和严格验证，结果为 `valid on disk`。重新打包后可在仓库根目录重复这两步。此签名仅用于本机，没有 Developer ID 签名或 Apple 公证。

```sh
codesign --force --sign - --timestamp=none src-tauri/target/release/bundle/macos/ProjTidy.app
codesign --verify --deep --strict --verbose=2 src-tauri/target/release/bundle/macos/ProjTidy.app
```
