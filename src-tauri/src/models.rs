use serde::{Deserialize, Serialize};
use std::path::PathBuf;

macro_rules! record {
    ($(#[$meta:meta])* $name:ident { $($(#[$attr:meta])* $field:ident: $ty:ty),* $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $($(#[$attr])* pub $field: $ty),* }
    };
}
macro_rules! choices {
    ($name:ident { $($choice:ident),* }) => {
        #[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($choice),* }
    };
}

choices!(Group {
    Jetbrains,
    AiTool,
    Standalone,
    System,
    Custom
});
choices!(Mode { Unified, InPlace });
choices!(Provider {
    Deepseek,
    OpenaiCompatible,
    Gemini,
    Ollama,
    Openai,
    Anthropic,
    Openrouter
});

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
pub enum Locale {
    #[default]
    #[serde(rename = "system")]
    System,
    #[serde(rename = "en")]
    En,
    #[serde(rename = "zh-CN")]
    ZhCn,
}

impl Locale {
    pub fn resolved(self) -> &'static str {
        match self {
            Locale::ZhCn => "zh-CN",
            Locale::System | Locale::En => "en",
        }
    }
}

pub fn normalize_locale(value: Option<&str>) -> Option<&'static str> {
    let raw = value?.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.eq_ignore_ascii_case("zh-cn") || raw.eq_ignore_ascii_case("zh_cn") || raw.to_ascii_lowercase().starts_with("zh") {
        Some("zh-CN")
    } else {
        Some("en")
    }
}
choices!(Category {
    Active,
    Lab,
    Refs,
    Archive,
    Cleanup
});
choices!(Recommendation {
    Keep,
    CleanArtifacts,
    Move,
    Trash
});
choices!(Action {
    CleanArtifacts,
    MoveProject,
    TrashProject,
    Ignore,
    UndoMove,
    CleanIdeRecord,
    GitPush,
    DeleteGithubRepo
});
choices!(IdeKind {
    Orca,
    Jetbrains,
    VscodeFamily
});
choices!(RiskFlag {
    UnpushedCommits,
    NoUpstream,
    DirtyWorkingTree,
    NoGitRepo,
    HasSensitiveFiles,
    HasLocalDatabase,
    NestedGitRepo,
    GitError,
    HasStash,
    IncompleteScan,
    HasActiveIdeSession
});
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum RepoOrigin {
    Own,
    Fork,
    ThirdParty,
    #[default]
    Unknown,
}

choices!(Status { Success, Failed });
choices!(WarningKind {
    PermissionDenied,
    IoError,
    InvalidRoot
});

record!(ScanRoot {
    path: PathBuf,
    label: String,
    group: Group,
    enabled: bool,
    depth: usize
});
record!(ArtifactRule {
    name: String,
    enabled: bool
});
record!(AiConfig { provider: Provider, base_url: String, model: String, models: Vec<String> });
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigView {
    #[serde(flatten)]
    pub config: AiConfig,
    pub has_api_key: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig<A = AiConfig> {
    pub scan_roots: Vec<ScanRoot>,
    pub target_dir: PathBuf,
    pub mode: Mode,
    pub artifact_rules: Vec<ArtifactRule>,
    pub ignored_paths: Vec<PathBuf>,
    #[serde(default)]
    pub my_git_owners: Vec<String>,
    #[serde(default)]
    pub locale: Locale,
    pub ai: A,
}

record!(#[derive(Default)] GitHealth {
    is_repo: bool, remote_url: Option<String>, normalized_remote: Option<String>,
    branch: Option<String>, dirty_count: usize, untracked_count: usize,
    ahead_count: usize, behind_count: usize, has_upstream: bool, stash_count: usize,
    last_commit_at: Option<i64>, recent_commit_subjects: Vec<String>, has_timeout_or_error: bool,
    #[serde(default)] remote_owner: Option<String>,
    #[serde(default)] upstream_url: Option<String>,
    #[serde(default)] github_fork: Option<bool>,
    #[serde(default)] github_parent: Option<String>,
    #[serde(default)] author_match_ratio: Option<f32>,
    #[serde(default)] root_author_is_self: Option<bool>,
});
record!(AiAssessment {
    summary: String,
    #[serde(default)]
    features: Vec<String>,
    category: Category,
    recommended_action: Recommendation,
    reason: String,
    confidence: f64,
    analyzed_at: i64,
    provider: String,
    #[serde(default)]
    locale: Option<String>,
});
record!(ArtifactItem {
    path: PathBuf,
    bytes: u64
});
fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(deserializer)?))
}

record!(#[derive(Default)] ProjectMeta {
    tags: Vec<String>, note: String, rating: u8,
    #[serde(default)] origin_override: Option<RepoOrigin>,
});
record!(#[derive(Default)] MetaPatch {
    tags: Option<Vec<String>>, add_tags: Option<Vec<String>>, remove_tags: Option<Vec<String>>,
    note: Option<String>, rating: Option<u8>, category: Option<Category>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    origin_override: Option<Option<RepoOrigin>>,
});
record!(IdeLink {
    ide: String,
    kind: IdeKind,
    record_id: String,
    running: bool,
    active_worktrees: usize,
    active_agents: usize,
    cleanable: bool,
    note: String,
});
record!(ProjectRecord {
    #[serde(default)] meta: ProjectMeta,
    id: String, identity: String, name: String, path: PathBuf, root_label: String, source_group: Group, stacks: Vec<String>,
    total_bytes: u64, source_bytes: u64, artifact_bytes: u64, artifacts: Vec<ArtifactItem>,
    source_last_modified: i64, git: GitHealth, risk_flags: Vec<RiskFlag>,
    sensitive_files: Vec<String>, local_databases: Vec<String>, duplicate_group_id: Option<String>,
    ai: Option<AiAssessment>,
    #[serde(default)] repo_origin: RepoOrigin,
    #[serde(default)] origin_reason: String,
    #[serde(default)] ide_links: Vec<IdeLink>,
});
record!(ScanWarning {
    path: PathBuf,
    kind: WarningKind,
    reason: String
});
record!(#[derive(Default)] ScanReport { projects: Vec<ProjectRecord>, warnings: Vec<ScanWarning>, scanned_at: i64 });
record!(ScanProgressEvent {
    phase: String,
    completed: usize,
    total: usize,
    current: String
});
record!(PlannedAction {
    project_id: String, action: Action, category: Option<Category>,
    artifact_paths: Vec<PathBuf>, risk_confirmed: bool,
    #[serde(default)] clean_ide_links: bool,
});
record!(ActionPreviewItem {
    project_id: String, action: Action, source: PathBuf, destination: Option<PathBuf>,
    artifacts: Vec<ArtifactItem>, estimated_bytes: u64, risks: Vec<RiskFlag>,
    requires_confirmation: bool, conflict: Option<String>,
    #[serde(default)] ide_links: Vec<IdeLink>,
});
record!(ActionLogEntry {
    id: String, timestamp: i64, action: Action, source: PathBuf,
    destination: Option<PathBuf>, freed_bytes: u64, status: Status, undoable: bool,
    error: Option<String>, undo_of: Option<String>, identity: Option<String>,
});
record!(ExecutionReport { dry_run: bool, items: Vec<ActionPreviewItem>, logs: Vec<ActionLogEntry> });
record!(IdeInfo {
    name: String,
    path: PathBuf
});

record!(GithubRepoRecord {
    id: String,
    name: String,
    name_with_owner: String,
    description: String,
    url: String,
    ssh_url: String,
    homepage_url: Option<String>,
    is_private: bool,
    is_fork: bool,
    is_archived: bool,
    is_template: bool,
    parent_nwo: Option<String>,
    primary_language: Option<String>,
    topics: Vec<String>,
    default_branch: Option<String>,
    disk_usage_bytes: u64,
    stargazer_count: u64,
    fork_count: u64,
    created_at: i64,
    updated_at: i64,
    pushed_at: i64,
    #[serde(default)]
    local_project_ids: Vec<String>,
    #[serde(default)]
    meta: ProjectMeta,
    ai: Option<AiAssessment>,
});

record!(#[derive(Default)] GithubInventory {
    login: String,
    repos: Vec<GithubRepoRecord>,
    synced_at: i64,
});

choices!(SyncStatus {
    Synced,
    Ahead,
    Behind,
    Diverged,
    DirtyOnly,
    NoUpstream,
    RemoteNewer,
    DetachedHead,
    Error
});

record!(CommitBrief {
    hash: String,
    timestamp: i64,
    subject: String,
});

record!(GithubSyncDiff {
    repo_id: String,
    project_id: String,
    project_name: String,
    project_path: PathBuf,
    status: SyncStatus,
    summary: String,
    branch: Option<String>,
    default_branch: Option<String>,
    upstream: Option<String>,
    ahead_count: usize,
    behind_count: usize,
    dirty_count: usize,
    untracked_count: usize,
    stash_count: usize,
    ahead_commits: Vec<CommitBrief>,
    behind_commits: Vec<CommitBrief>,
    changed_files: Vec<String>,
    local_last_commit_at: Option<i64>,
    remote_pushed_at: i64,
    fetched: bool,
    can_push: bool,
    push_blocked_reason: Option<String>,
    is_archived: bool,
});

record!(PushResult {
    diff: GithubSyncDiff,
    project: ProjectRecord,
    repo: GithubRepoRecord,
    output: String,
    log: ActionLogEntry,
});

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
pub fn id(path: &std::path::Path) -> String {
    uuid::Uuid::new_v5(
        &uuid::Uuid::NAMESPACE_URL,
        path.as_os_str().as_encoded_bytes(),
    )
    .to_string()
}
#[cfg(unix)]
pub fn identity(path: &std::path::Path) -> std::io::Result<String> {
    use std::os::unix::fs::MetadataExt;
    let m = path.symlink_metadata()?;
    Ok(format!("{}:{}", m.dev(), m.ino()))
}

#[cfg(windows)]
pub fn identity(path: &std::path::Path) -> std::io::Result<String> {
    crate::platform::windows_file_identity(path)
}
