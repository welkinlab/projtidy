use crate::{i18n_err, models::*, platform};
use anyhow::{ensure, Result};
use serde::de::DeserializeOwned;
#[cfg(unix)]
use std::fs::Permissions;
#[cfg(unix)]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

const SERVICE: &str = "com.projtidy.desktop";
pub struct Store {
    pub home: PathBuf,
    pub dir: PathBuf,
}

pub fn defaults(home: &Path) -> AppConfig {
    defaults_with_owners(home, vec![])
}

pub fn defaults_with_owners(home: &Path, my_git_owners: Vec<String>) -> AppConfig {
    let mut roots = vec![];
    let mut add = |name: &str, group, enabled| {
        let path = home.join(name);
        let metadata = path.symlink_metadata();
        if metadata.as_ref().is_ok_and(|m| m.is_dir())
            || (group == Group::System
                && metadata.is_err_and(|e| e.kind() == std::io::ErrorKind::PermissionDenied))
        {
            roots.push(ScanRoot {
                label: if name.is_empty() {
                    "~".into()
                } else {
                    name.into()
                },
                path,
                group,
                enabled,
                depth: 1,
            });
        }
    };
    for name in [
        "WebstormProjects",
        "IdeaProjects",
        "PycharmProjects",
        "GolandProjects",
        "CLionProjects",
        "RustroverProjects",
        "RiderProjects",
        "AndroidStudioProjects",
    ] {
        add(name, Group::Jetbrains, true);
    }
    for name in [
        "OrcaProjects",
        "codexProjects",
        "KimiProject",
        "MyAppProjects",
        "GeminiProjects",
        "ZCodeProject",
        "orca/projects",
    ] {
        add(name, Group::AiTool, true);
    }
    #[cfg(windows)]
    for name in ["source/repos", "Projects", "Dev"] {
        add(name, Group::Custom, true);
    }
    add("", Group::Standalone, true);
    for name in ["Desktop", "Downloads", "Documents"] {
        add(name, Group::System, name == "Desktop");
    }
    let artifact_rules = [
        "node_modules",
        ".next",
        ".nuxt",
        ".turbo",
        "dist",
        ".vite",
        "coverage",
        "target",
        ".gradle",
        "build",
        ".venv",
        "venv",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".cache",
        "DerivedData",
        "tmp",
    ]
    .into_iter()
    .map(|name| ArtifactRule {
        name: name.into(),
        enabled: !matches!(name, "tmp" | ".cache"),
    })
    .collect();
    AppConfig {
        scan_roots: roots,
        artifact_rules,
        ignored_paths: vec![],
        target_dir: home.join("CodeWorkspace"),
        mode: Mode::Unified,
        my_git_owners,
        locale: Locale::default(),
        ai: AiConfig {
            provider: Provider::Deepseek,
            base_url: "https://api.deepseek.com".into(),
            model: "deepseek-chat".into(),
            models: vec!["deepseek-chat".into(), "deepseek-reasoner".into()],
        },
    }
}

pub fn validate(c: &AppConfig) -> Result<()> {
    let valid = |p: &Path| {
        p.is_absolute()
            && !p
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
    };
    for root in &c.scan_roots {
        ensure!(
            (1..=4).contains(&root.depth) && valid(&root.path),
            "{}",
            i18n_err::msg("store.invalidScanRoot", "Invalid scan root path or depth")
        );
    }
    ensure!(
        valid(&c.target_dir),
        "{}",
        i18n_err::msg("store.invalidTargetDir", "Archive target must be an absolute path")
    );
    for rule in &c.artifact_rules {
        ensure!(
            Path::new(&rule.name).file_name() == Some(rule.name.as_ref())
                && !rule.name.eq_ignore_ascii_case(".git"),
            "{}",
            i18n_err::msg("store.invalidArtifactRule", "Invalid artifact rule")
        );
    }
    let url = reqwest::Url::parse(&c.ai.base_url).map_err(|_| {
        anyhow::anyhow!(i18n_err::msg("store.invalidApiUrl", "Invalid API URL"))
    })?;
    ensure!(
        url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && (url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))),
        "{}",
        i18n_err::msg(
            "store.insecureApiUrl",
            "API URL must use HTTPS or local HTTP without credentials or query parameters"
        )
    );
    ensure!(
        !c.ai.model.trim().is_empty(),
        "{}",
        i18n_err::msg("store.modelRequired", "Model name is required")
    );
    crate::git_inspector::normalize_owners(&c.my_git_owners)?;
    Ok(())
}

fn load<T: DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    match File::open(path) {
        Ok(f) => Ok(Some(serde_json::from_reader(BufReader::new(f))?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
pub fn atomic(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or_else(|| {
        anyhow::anyhow!(i18n_err::msg("store.invalidPath", "Invalid file path"))
    })?;
    fs::create_dir_all(parent)?;
    let mut tmp = NamedTempFile::new_in(parent)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

impl Store {
    pub fn local() -> Result<Self> {
        let home = std::env::home_dir().ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg("store.homeNotFound", "Unable to locate home directory"))
        })?;
        Ok(Self {
            dir: platform::app_data_dir(&home, SERVICE),
            home,
        })
    }
    pub fn config(&self) -> Result<AppConfig> {
        let c = load(&self.dir.join("config.json"))?.unwrap_or_else(|| defaults(&self.home));
        validate(&c)?;
        Ok(c)
    }
    pub fn save(&self, c: &AppConfig) -> Result<()> {
        validate(c)?;
        atomic(
            &self.dir.join("config.json"),
            &serde_json::to_vec_pretty(c)?,
        )
    }
    pub fn cache(&self) -> Result<ScanReport> {
        Ok(load(&self.dir.join("inventory-cache.json"))?.unwrap_or_default())
    }
    pub fn update(&self, report: &ScanReport) -> Result<()> {
        atomic(
            &self.dir.join("inventory-cache.json"),
            &serde_json::to_vec(report)?,
        )
    }
    pub fn github_cache(&self) -> Result<GithubInventory> {
        Ok(load(&self.dir.join("github-cache.json"))?.unwrap_or_default())
    }
    pub fn save_github_cache(&self, inv: &GithubInventory) -> Result<()> {
        atomic(
            &self.dir.join("github-cache.json"),
            &serde_json::to_vec(inv)?,
        )
    }
    pub fn audit_file(&self) -> Result<File> {
        fs::create_dir_all(&self.dir)?;
        let log_path = self.dir.join("actions-log.jsonl");
        #[cfg(unix)]
        let f = {
            let f = OpenOptions::new()
                .create(true)
                .append(true)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&log_path)?;
            ensure!(
                f.metadata()?.is_file(),
                "{}",
                i18n_err::msg("store.auditNotFile", "Audit log path is not a regular file")
            );
            f
        };
        #[cfg(windows)]
        let f = {
            if let Ok(meta) = log_path.symlink_metadata() {
                ensure!(
                    !platform::is_symlink_or_reparse(&meta) && meta.is_file(),
                    "{}",
                    i18n_err::msg("store.auditNotFile", "Audit log path is not a regular file")
                );
            }
            let f = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&log_path)?;
            let meta = f.metadata()?;
            ensure!(
                !platform::is_symlink_or_reparse(&meta) && meta.is_file(),
                "{}",
                i18n_err::msg("store.auditNotFile", "Audit log path is not a regular file")
            );
            f
        };
        Ok(f)
    }
    pub fn append(&self, log: &ActionLogEntry) -> Result<()> {
        let mut f = self.audit_file()?;
        let mut line = serde_json::to_vec(log)?;
        line.push(b'\n');
        f.write_all(&line)?;
        f.sync_data()?;
        Ok(())
    }
    pub fn logs(&self) -> Result<Vec<ActionLogEntry>> {
        let path = self.dir.join("actions-log.jsonl");
        if !path.try_exists()? {
            return Ok(vec![]);
        }
        let mut logs: Vec<ActionLogEntry> = vec![];
        for line in BufReader::new(File::open(path)?).lines() {
            let entry: ActionLogEntry = serde_json::from_str(&line?)?;
            if let Some(old) = &entry.undo_of {
                if let Some(item) = logs.iter_mut().find(|item| &item.id == old) {
                    item.undoable = false;
                }
            }
            logs.push(entry);
        }
        Ok(logs)
    }
    pub fn key(&self, ai: &AiConfig) -> Result<Option<String>> {
        let Some(account) = key_account(ai) else {
            return Ok(None);
        };
        Ok(read_secrets(&self.dir.join("secrets.json"))?.remove(&account))
    }

    pub fn set_key(&self, ai: &AiConfig, value: Option<String>) -> Result<()> {
        let account = key_account(ai).ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg("store.ollamaNoKey", "Ollama does not need an API key"))
        })?;
        let path = self.dir.join("secrets.json");
        let mut secrets = read_secrets(&path)?;
        match value {
            Some(key) => {
                let key = key.trim();
                ensure!(
                    !key.is_empty(),
                    "{}",
                    i18n_err::msg("store.emptyKey", "API key cannot be empty")
                );
                secrets.insert(account, key.to_owned());
            }
            None => {
                if secrets.remove(&account).is_none() {
                    return Ok(());
                }
                if secrets.is_empty() {
                    fs::remove_file(path)?;
                    return Ok(());
                }
            }
        }

        fs::create_dir_all(&self.dir)?;
        #[cfg(unix)]
        let _ = fs::set_permissions(&self.dir, Permissions::from_mode(0o700));
        let mut tmp = NamedTempFile::new_in(&self.dir)?;
        #[cfg(unix)]
        tmp.as_file()
            .set_permissions(Permissions::from_mode(0o600))?;
        serde_json::to_writer(&mut tmp, &secrets)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    }
}

fn key_account(ai: &AiConfig) -> Option<String> {
    match ai.provider {
        Provider::Deepseek => Some("deepseek".into()),
        Provider::Gemini => Some("gemini".into()),
        Provider::OpenaiCompatible => Some(format!(
            "openai_compatible:{}",
            ai.base_url.trim_end_matches('/')
        )),
        Provider::Openai => Some("openai".into()),
        Provider::Anthropic => Some("anthropic".into()),
        Provider::Openrouter => Some("openrouter".into()),
        Provider::Ollama => None,
    }
}

fn read_secrets(path: &Path) -> Result<BTreeMap<String, String>> {
    #[cfg(unix)]
    let file = {
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
            Err(_) => {
                return Err(anyhow::anyhow!(i18n_err::msg(
                    "store.secretsOpen",
                    "Unable to open the local secrets file; check permissions and symlinks"
                )))
            }
        };
        let metadata = file.metadata()?;
        ensure!(
            metadata.is_file() && metadata.nlink() == 1,
            "{}",
            i18n_err::msg(
                "store.secretsNotRegular",
                "The secrets file must be an independent regular file"
            )
        );
        if metadata.mode() & 0o7777 != 0o600 {
            file.set_permissions(Permissions::from_mode(0o600))?;
        }
        file
    };
    #[cfg(windows)]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        let meta = match path.symlink_metadata() {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
            Err(_) => {
                return Err(anyhow::anyhow!(i18n_err::msg(
                    "store.secretsOpen",
                    "Unable to open the local secrets file; check permissions and symlinks"
                )))
            }
        };
        if platform::is_symlink_or_reparse(&meta) {
            return Err(anyhow::anyhow!(i18n_err::msg(
                "store.secretsOpen",
                "Unable to open the local secrets file; check permissions and symlinks"
            )));
        }
        ensure!(
            meta.is_file(),
            "{}",
            i18n_err::msg(
                "store.secretsNotRegular",
                "The secrets file must be an independent regular file"
            )
        );
        let file = match OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
        {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
            Err(_) => {
                return Err(anyhow::anyhow!(i18n_err::msg(
                    "store.secretsOpen",
                    "Unable to open the local secrets file; check permissions and symlinks"
                )))
            }
        };
        let opened = file.metadata()?;
        ensure!(
            !platform::is_symlink_or_reparse(&opened)
                && opened.is_file()
                && platform::is_independent_regular_file(&file),
            "{}",
            i18n_err::msg(
                "store.secretsNotRegular",
                "The secrets file must be an independent regular file"
            )
        );
        file
    };
    // A serde type error can quote the invalid value, so keep it out of IPC errors.
    serde_json::from_reader(BufReader::new(file)).map_err(|_| {
        anyhow::anyhow!(i18n_err::msg(
            "store.secretsFormat",
            "Unable to read secrets.json; check the file format"
        ))
    })
}

pub fn view(c: AppConfig, has_api_key: bool) -> AppConfig<AiConfigView> {
    AppConfig {
        scan_roots: c.scan_roots,
        target_dir: c.target_dir,
        mode: c.mode,
        artifact_rules: c.artifact_rules,
        ignored_paths: c.ignored_paths,
        my_git_owners: c.my_git_owners,
        locale: c.locale,
        ai: AiConfigView {
            config: c.ai,
            has_api_key,
        },
    }
}
