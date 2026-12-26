use crate::{
    i18n_err,
    models::{IdeKind, IdeLink},
    platform,
    store::atomic,
};
use anyhow::{bail, ensure, Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use wait_timeout::ChildExt;

const CLI_TIMEOUT: Duration = Duration::from_secs(3);
const HIDE_TIMEOUT: Duration = Duration::from_secs(5);
const VSCODE_TARGETS: &[(&str, &str, &str)] = &[
    ("Code", "VS Code", "Visual Studio Code"),
    ("Cursor", "Cursor", "Cursor"),
    ("Trae", "Trae", "Trae"),
    ("Windsurf", "Windsurf", "Windsurf"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdeCleanupStatus {
    Cleaned,
    Skipped,
    Failed,
}

#[derive(Debug, Clone)]
pub struct IdeCleanupOutcome {
    #[allow(dead_code)]
    pub ide: String,
    pub status: IdeCleanupStatus,
    pub message: String,
}

#[derive(Debug, Default)]
pub struct IdeIndex {
    by_path: HashMap<String, Vec<IdeLink>>,
}

#[derive(Debug, Default)]
struct ProcessSnapshot {
    comms: HashSet<String>,
    #[cfg(unix)]
    args_lower: Vec<String>,
}

#[cfg_attr(unix, allow(dead_code))]
pub(crate) fn parse_tasklist_csv(raw: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let image = if let Some(rest) = trimmed.strip_prefix('"') {
            rest.split_once('"').map(|(name, _)| name)
        } else {
            trimmed.split(',').next()
        };
        if let Some(name) = image.map(str::trim).filter(|s| !s.is_empty()) {
            set.insert(name.to_ascii_lowercase());
        }
    }
    set
}

impl ProcessSnapshot {
    #[cfg(unix)]
    fn capture() -> Self {
        let mut snap = Self::default();
        if let Some(out) = run_cmd_timeout(
            Command::new("/bin/ps").args(["-ax", "-o", "comm="]),
            CLI_TIMEOUT,
        ) {
            for line in out.lines() {
                let name = line
                    .trim()
                    .rsplit('/')
                    .next()
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if !name.is_empty() {
                    snap.comms.insert(name);
                }
            }
        }
        if let Some(out) = run_cmd_timeout(
            Command::new("/bin/ps").args(["-ax", "-o", "args="]),
            CLI_TIMEOUT,
        ) {
            snap.args_lower = out
                .lines()
                .map(|l| l.trim().to_ascii_lowercase())
                .filter(|l| !l.is_empty())
                .collect();
        }
        snap
    }

    #[cfg(windows)]
    fn capture() -> Self {
        let mut snap = Self::default();
        if let Some(out) = run_cmd_timeout(
            Command::new("tasklist").args(["/FO", "CSV", "/NH"]),
            CLI_TIMEOUT,
        ) {
            snap.comms = parse_tasklist_csv(&out);
        }
        snap
    }

    #[cfg(unix)]
    fn is_jetbrains_running(&self, exec_key: &str, bundle_hint: &str) -> bool {
        let key = exec_key.to_ascii_lowercase();
        let needle = format!("/{}.app/contents/macos/", bundle_hint.to_ascii_lowercase());
        self.comms.contains(&key) || self.args_lower.iter().any(|l| l.contains(&needle))
    }

    #[cfg(windows)]
    fn is_jetbrains_running(&self, exec_key: &str, _bundle_hint: &str) -> bool {
        let key = exec_key.to_ascii_lowercase();
        self.comms.contains(&format!("{key}64.exe")) || self.comms.contains(&format!("{key}.exe"))
    }

    #[cfg(unix)]
    fn is_vscode_running(&self, app_bundle: &str) -> bool {
        let needle = format!("/{}.app/contents/macos/", app_bundle.to_ascii_lowercase());
        self.args_lower.iter().any(|l| l.contains(&needle))
    }

    #[cfg(windows)]
    fn is_vscode_running(&self, app_bundle: &str) -> bool {
        match app_bundle {
            "Visual Studio Code" => self.comms.contains("code.exe"),
            "Cursor" => self.comms.contains("cursor.exe"),
            "Windsurf" => self.comms.contains("windsurf.exe"),
            "Trae" => self.comms.contains("trae.exe") || self.comms.contains("trae cn.exe"),
            other => self.comms.contains(&format!("{}.exe", other.to_ascii_lowercase())),
        }
    }
}

fn run_cmd_timeout(cmd: &mut Command, timeout: Duration) -> Option<String> {
    platform::configure_bg_command(cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let status = match child.wait_timeout(timeout).ok()? {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return None;
        }
    };
    let bytes = reader.join().ok()?;
    if !status.success() {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn find_orca_bin() -> Option<PathBuf> {
    // Tests use temporary homes. The live Orca CLI would still list the user's repos.
    if cfg!(test) {
        return None;
    }
    #[cfg(not(windows))]
    {
        let app_bin = Path::new("/Applications/Orca.app/Contents/Resources/bin/orca");
        if app_bin.is_file() {
            return Some(app_bin.to_path_buf());
        }
        platform::find_in_path("orca")
    }
    #[cfg(windows)]
    {
        for name in ["orca.exe", "orca.cmd"] {
            if let Some(found) = platform::find_in_path(name) {
                return Some(found);
            }
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            let local = PathBuf::from(local);
            for rel in [
                r"Programs\Orca\resources\bin\orca.exe",
                r"Orca\resources\bin\orca.exe",
            ] {
                let candidate = local.join(rel);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }
}

fn is_windows_drive_path(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 2
        && b[0].is_ascii_alphabetic()
        && b[1] == b':'
        && (b.len() == 2 || matches!(b[2], b'/' | b'\\'))
}

fn paths_match(a: &str, b: &str) -> bool {
    #[cfg(windows)]
    {
        a.eq_ignore_ascii_case(b)
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

pub fn norm_path_str(raw: &str) -> String {
    let stripped = platform::strip_verbatim_prefix_str(raw.trim());
    if stripped.is_empty() {
        return String::new();
    }
    if stripped == "/" {
        return "/".into();
    }
    if is_windows_drive_path(&stripped) {
        let mut normalized = stripped.replace('\\', "/");
        if let Some(first) = normalized.get_mut(0..1) {
            first.make_ascii_uppercase();
        }
        let trimmed = normalized.trim_end_matches('/');
        if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
            return format!("{trimmed}/");
        }
        return trimmed.to_owned();
    }
    if stripped.starts_with(r"\\") {
        let normalized = stripped.replace('\\', "/");
        let trimmed = normalized.trim_end_matches('/');
        return if trimmed.is_empty() {
            "//".into()
        } else {
            trimmed.to_owned()
        };
    }
    stripped.trim_end_matches('/').to_owned()
}

fn resolve_jetbrains_path(raw: &str, home: &Path) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let home_str = home.to_string_lossy();
    let expanded = if let Some(rest) = trimmed.strip_prefix("$USER_HOME$") {
        format!("{}{}", home_str.trim_end_matches(['/', '\\']), rest)
    } else if trimmed.starts_with('/')
        || is_windows_drive_path(trimmed)
        || trimmed.starts_with(r"\\")
    {
        trimmed.to_owned()
    } else {
        return None;
    };
    Some(norm_path_str(&expanded))
}

fn is_jetbrains_project_option(node: roxmltree::Node<'_, '_>) -> bool {
    if !node.has_tag_name("option") || node.attribute("value").is_none() {
        return false;
    }
    matches!(
        node.attribute("name"),
        None | Some("lastOpenedProject") | Some("lastOpenedSolution")
    )
}

pub fn decode_file_uri(uri: &str) -> Option<String> {
    let rest = uri.trim().strip_prefix("file://")?;
    let without_host = rest.strip_prefix("localhost").unwrap_or(rest);
    let clean = without_host
        .split(['?', '#'])
        .next()
        .unwrap_or(without_host);
    let bytes = clean.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    let decoded = String::from_utf8(out).ok()?;
    if decoded.starts_with('/') {
        if is_windows_drive_path(&decoded[1..]) {
            return Some(norm_path_str(&decoded[1..]));
        }
        return Some(norm_path_str(&decoded));
    }
    if is_windows_drive_path(&decoded) {
        return Some(norm_path_str(&decoded));
    }
    None
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Maps a JetBrains config directory name (e.g. `WebStorm2026.2`) to
/// `(friendly_display_name, process_exec_name, app_bundle_prefix)`.
pub fn format_jetbrains_name(dir_name: &str) -> Option<(String, &'static str, &'static str)> {
    const PREFIXES: &[(&str, &str, &str, &str)] = &[
        ("IntelliJIdea", "IntelliJ IDEA", "idea", "IntelliJ IDEA"),
        ("IdeaIC", "IntelliJ IDEA CE", "idea", "IntelliJ IDEA CE"),
        ("WebStorm", "WebStorm", "webstorm", "WebStorm"),
        ("PyCharmCE", "PyCharm CE", "pycharm", "PyCharm CE"),
        ("PyCharm", "PyCharm", "pycharm", "PyCharm"),
        ("GoLand", "GoLand", "goland", "GoLand"),
        ("CLion", "CLion", "clion", "CLion"),
        ("RustRover", "RustRover", "rustrover", "RustRover"),
        ("Rider", "Rider", "rider", "Rider"),
        (
            "AndroidStudio",
            "Android Studio",
            "studio",
            "Android Studio",
        ),
    ];
    for &(prefix, label, exec, bundle) in PREFIXES {
        if let Some(version) = dir_name.strip_prefix(prefix) {
            if !version.is_empty() && version.chars().all(|c| c.is_ascii_digit() || c == '.') {
                return Some((format!("{label} {version}"), exec, bundle));
            }
        }
    }
    None
}

fn jetbrains_exec_from_name(ide_name: &str) -> Option<(&'static str, &'static str)> {
    const MAP: &[(&str, &str, &str)] = &[
        ("IntelliJ IDEA CE", "idea", "IntelliJ IDEA CE"),
        ("IntelliJ IDEA", "idea", "IntelliJ IDEA"),
        ("WebStorm", "webstorm", "WebStorm"),
        ("PyCharm CE", "pycharm", "PyCharm CE"),
        ("PyCharm", "pycharm", "PyCharm"),
        ("GoLand", "goland", "GoLand"),
        ("CLion", "clion", "CLion"),
        ("RustRover", "rustrover", "RustRover"),
        ("Rider", "rider", "Rider"),
        ("Android Studio", "studio", "Android Studio"),
    ];
    MAP.iter()
        .find(|(prefix, _, _)| ide_name.starts_with(prefix))
        .map(|(_, exec, bundle)| (*exec, *bundle))
}

fn vscode_bundle_from_name(ide_name: &str) -> Option<&'static str> {
    VSCODE_TARGETS
        .iter()
        .find(|(_, display, _)| *display == ide_name)
        .map(|(_, _, bundle)| *bundle)
}

fn jetbrains_note(running: bool) -> String {
    if running {
        "Detected running; will be skipped safely during cleanup".into()
    } else {
        "Not running; can be backed up and removed".into()
    }
}

fn orca_note(active_agents: usize) -> String {
    if active_agents > 0 {
        format!("Detected {active_agents} active agent(s); skipped by default to avoid interrupting tasks")
    } else {
        "Supports hot removal while running (Orca sidebar)".into()
    }
}

/// Parses Orca `repo list` and optional `worktree ps` JSON into normalized path -> `IdeLink`.
pub fn parse_orca_repos(
    repos_json: &str,
    worktrees_json: Option<&str>,
) -> HashMap<String, IdeLink> {
    let mut map = HashMap::new();
    let Ok(repos_val) = serde_json::from_str::<Value>(repos_json) else {
        return map;
    };
    let Some(repos) = repos_val
        .pointer("/result/repos")
        .or_else(|| repos_val.get("repos"))
        .and_then(Value::as_array)
    else {
        return map;
    };

    let mut worktree_counts: HashMap<String, usize> = HashMap::new();
    let mut agent_counts: HashMap<String, usize> = HashMap::new();
    if let Some(wt_raw) = worktrees_json {
        if let Ok(wt_val) = serde_json::from_str::<Value>(wt_raw) {
            if let Some(worktrees) = wt_val
                .pointer("/result/worktrees")
                .or_else(|| wt_val.get("worktrees"))
                .and_then(Value::as_array)
            {
                for wt in worktrees {
                    if wt.get("isArchived").and_then(Value::as_bool) == Some(true) {
                        continue;
                    }
                    let Some(repo_id) = wt.get("repoId").and_then(Value::as_str) else {
                        continue;
                    };
                    *worktree_counts.entry(repo_id.to_owned()).or_insert(0) += 1;
                    if let Some(agents) = wt.get("agents").and_then(Value::as_array) {
                        let active = agents
                            .iter()
                            .filter(|a| {
                                let state = a
                                    .get("state")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_ascii_lowercase();
                                !matches!(
                                    state.as_str(),
                                    "exited" | "closed" | "done" | "idle" | "stopped"
                                )
                            })
                            .count();
                        *agent_counts.entry(repo_id.to_owned()).or_insert(0) += active;
                    }
                }
            }
        }
    }

    for repo in repos {
        if repo.get("hiddenAt").is_some_and(|v| !v.is_null()) {
            continue;
        }
        let (Some(id), Some(path)) = (
            repo.get("id").and_then(Value::as_str),
            repo.get("path").and_then(Value::as_str),
        ) else {
            continue;
        };
        let norm = norm_path_str(path);
        if norm.is_empty() {
            continue;
        }
        let active_worktrees = worktree_counts.get(id).copied().unwrap_or(0);
        let active_agents = agent_counts.get(id).copied().unwrap_or(0);
        map.insert(
            norm,
            IdeLink {
                ide: "Orca".into(),
                kind: IdeKind::Orca,
                record_id: id.to_owned(),
                running: true,
                active_worktrees,
                active_agents,
                cleanable: active_agents == 0,
                note: orca_note(active_agents),
            },
        );
    }
    map
}

/// Scans a JetBrains root dir (e.g. `~/Library/Application Support/JetBrains`)
/// and returns normalized path -> list of `IdeLink`.
pub fn collect_jetbrains_from(
    jetbrains_dir: &Path,
    home: &Path,
    is_running: impl Fn(&str, &str) -> bool,
) -> HashMap<String, Vec<IdeLink>> {
    let mut map: HashMap<String, Vec<IdeLink>> = HashMap::new();
    let Ok(entries) = fs::read_dir(jetbrains_dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        let Some((display_name, exec_key, bundle_prefix)) = format_jetbrains_name(&dir_name) else {
            continue;
        };
        // Avoid following unrelated symlinks when listing IDE settings.
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let running = is_running(exec_key, bundle_prefix);
        for xml_name in ["recentProjects.xml", "recentSolutions.xml"] {
            let xml_path = dir.join("options").join(xml_name);
            if !xml_path.is_file() {
                continue;
            }
            let Ok(content) = fs::read_to_string(&xml_path) else {
                continue;
            };
            let Ok(doc) = roxmltree::Document::parse(&content) else {
                continue;
            };
            let mut found = HashSet::new();
            for node in doc.descendants() {
                let candidate = if node.has_tag_name("entry") {
                    node.attribute("key")
                } else if is_jetbrains_project_option(node) {
                    node.attribute("value")
                } else {
                    None
                };
                if let Some(raw) = candidate {
                    if let Some(norm) = resolve_jetbrains_path(raw, home) {
                        found.insert(norm);
                    }
                }
            }
            let record_id = xml_path.to_string_lossy().into_owned();
            for path in found {
                map.entry(path).or_default().push(IdeLink {
                    ide: display_name.clone(),
                    kind: IdeKind::Jetbrains,
                    record_id: record_id.clone(),
                    running,
                    active_worktrees: 0,
                    active_agents: 0,
                    cleanable: !running,
                    note: jetbrains_note(running),
                });
            }
        }
    }
    map
}

/// Reads a single VS Code-family `state.vscdb` in strict read-only mode.
pub fn collect_vscode_from(
    display_name: &str,
    db_path: &Path,
    running: bool,
) -> HashMap<String, IdeLink> {
    let mut map = HashMap::new();
    if !db_path.is_file() {
        return map;
    }
    let Ok(conn) = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return map;
    };
    let _ = conn.busy_timeout(Duration::from_millis(200));
    let Ok(raw) = conn.query_row(
        "SELECT value FROM ItemTable WHERE key = 'history.recentlyOpenedPathsList'",
        [],
        |row| row.get::<_, String>(0),
    ) else {
        return map;
    };
    let Ok(json) = serde_json::from_str::<Value>(&raw) else {
        return map;
    };
    let Some(entries) = json.get("entries").and_then(Value::as_array) else {
        return map;
    };
    let record_id = db_path.to_string_lossy().into_owned();
    for entry in entries {
        let Some(uri) = entry.get("folderUri").and_then(Value::as_str) else {
            continue;
        };
        let Some(norm) = decode_file_uri(uri) else {
            continue;
        };
        map.insert(
            norm,
            IdeLink {
                ide: display_name.to_owned(),
                kind: IdeKind::VscodeFamily,
                record_id: record_id.clone(),
                running,
                active_worktrees: 0,
                active_agents: 0,
                cleanable: !running,
                note: jetbrains_note(running),
            },
        );
    }
    map
}

impl IdeIndex {
    #[cfg(test)]
    pub fn from_orca_map(map: HashMap<String, IdeLink>) -> Self {
        let mut by_path: HashMap<String, Vec<IdeLink>> = HashMap::new();
        for (path, link) in map {
            by_path.entry(path).or_default().push(link);
        }
        Self { by_path }
    }

    pub fn collect(home: &Path) -> Self {
        let mut index = Self::default();
        let procs = ProcessSnapshot::capture();

        // 1. Orca (read-only CLI, silent skip if absent)
        if let Some(orca) = find_orca_bin() {
            if let Some(repos_json) = run_cmd_timeout(
                Command::new(&orca).args(["repo", "list", "--environment", "local", "--json"]),
                CLI_TIMEOUT,
            ) {
                let wt_json = run_cmd_timeout(
                    Command::new(&orca).args([
                        "worktree",
                        "ps",
                        "--environment",
                        "local",
                        "--json",
                    ]),
                    CLI_TIMEOUT,
                );
                for (path, link) in parse_orca_repos(&repos_json, wt_json.as_deref()) {
                    index.by_path.entry(path).or_default().push(link);
                }
            }
        }

        // 2. JetBrains family
        #[cfg(not(windows))]
        let app_support = home.join("Library/Application Support");
        #[cfg(windows)]
        let app_support = std::env::var_os("APPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData").join("Roaming"));

        let jb_dir = app_support.join("JetBrains");
        for (path, links) in collect_jetbrains_from(&jb_dir, home, |exec, bundle| {
            procs.is_jetbrains_running(exec, bundle)
        }) {
            index.by_path.entry(path).or_default().extend(links);
        }

        // 3. VS Code / Cursor / Trae / Windsurf
        for &(dir_name, display_name, bundle_name) in VSCODE_TARGETS {
            let db = app_support
                .join(dir_name)
                .join("User")
                .join("globalStorage")
                .join("state.vscdb");
            let running = procs.is_vscode_running(bundle_name);
            for (path, link) in collect_vscode_from(display_name, &db, running) {
                index.by_path.entry(path).or_default().push(link);
            }
        }

        index
    }

    pub fn links_for(&self, path: &Path) -> Vec<IdeLink> {
        let mut candidates = vec![norm_path_str(&path.to_string_lossy())];
        if let Ok(canon) = platform::canonicalize_clean(path) {
            let c = norm_path_str(&canon.to_string_lossy());
            if !candidates.contains(&c) {
                candidates.push(c);
            }
        }
        let mut dedup: BTreeMap<(String, String), IdeLink> = BTreeMap::new();
        for key in candidates {
            if let Some(list) = self.by_path.get(&key) {
                for link in list {
                    dedup
                        .entry((link.ide.clone(), link.record_id.clone()))
                        .or_insert_with(|| link.clone());
                }
            } else {
                #[cfg(windows)]
                for (stored, list) in &self.by_path {
                    if stored.eq_ignore_ascii_case(&key) {
                        for link in list {
                            dedup
                                .entry((link.ide.clone(), link.record_id.clone()))
                                .or_insert_with(|| link.clone());
                        }
                    }
                }
            }
        }
        dedup.into_values().collect()
    }
}

fn ensure_not_symlink_file(path: &Path) -> Result<()> {
    let meta = path.symlink_metadata().map_err(|_| {
        anyhow::anyhow!(i18n_err::msg(
            "ide.metaReadFailed",
            "Unable to read config file metadata"
        ))
    })?;
    ensure!(
        meta.is_file() && !platform::is_symlink_or_reparse(&meta),
        "{}",
        i18n_err::msg(
            "ide.symlinkOrSpecial",
            "Refusing to modify symlinks or special files"
        )
    );
    Ok(())
}

fn backup_file(path: &Path) -> Result<PathBuf> {
    let backup = PathBuf::from(format!("{}.projtidy.bak", path.to_string_lossy()));
    if let Ok(meta) = backup.symlink_metadata() {
        ensure!(
            meta.is_file() && !platform::is_symlink_or_reparse(&meta),
            "{}",
            i18n_err::msg(
                "ide.backupSymlink",
                "Backup path is a symlink; refusing to overwrite"
            )
        );
    }
    fs::copy(path, &backup).map_err(|_| {
        anyhow::anyhow!(i18n_err::msg(
            "ide.backupFailed",
            "Failed to create config backup"
        ))
    })?;
    Ok(backup)
}

fn expand_line_span(text: &str, start: usize, end: usize) -> (usize, usize) {
    let bytes = text.as_bytes();
    let mut s = start;
    while s > 0 && matches!(bytes[s - 1], b' ' | b'\t') {
        s -= 1;
    }
    let at_line_start = s == 0 || bytes[s - 1] == b'\n';
    let mut e = end;
    while e < bytes.len() && matches!(bytes[e], b' ' | b'\t') {
        e += 1;
    }
    if at_line_start {
        if e + 1 < bytes.len() && bytes[e] == b'\r' && bytes[e + 1] == b'\n' {
            e += 2;
        } else if e < bytes.len() && bytes[e] == b'\n' {
            e += 1;
        }
        (s, e)
    } else {
        (start, end)
    }
}

/// Removes matching `<entry key="...">...</entry>` and project `<option value="..."/>`
/// nodes from JetBrains XML by exact byte spans, preserving all other content verbatim.
pub fn strip_jetbrains_xml_entries(
    xml: &str,
    project_path: &Path,
    home: &Path,
) -> Result<Option<String>> {
    let doc = roxmltree::Document::parse(xml).map_err(|_| {
        anyhow::anyhow!(i18n_err::msg(
            "ide.invalidJetbrainsXml",
            "Unable to parse JetBrains XML config"
        ))
    })?;
    let target = norm_path_str(&project_path.to_string_lossy());
    let mut ranges: Vec<(usize, usize)> = vec![];
    for node in doc.descendants() {
        let candidate = if node.has_tag_name("entry") {
            node.attribute("key")
        } else if is_jetbrains_project_option(node) {
            node.attribute("value")
        } else {
            None
        };
        let Some(raw) = candidate else {
            continue;
        };
        if resolve_jetbrains_path(raw, home)
            .as_deref()
            .is_some_and(|resolved| paths_match(resolved, &target))
        {
            let r = node.range();
            if ranges.iter().any(|&(s, e)| r.start >= s && r.end <= e) {
                continue;
            }
            ranges.push(expand_line_span(xml, r.start, r.end));
        }
    }
    if ranges.is_empty() {
        return Ok(None);
    }
    ranges.sort_by_key(|&(s, _)| s);
    let mut merged: Vec<(usize, usize)> = vec![];
    for (s, e) in ranges {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    let mut updated = xml.to_owned();
    for (s, e) in merged.into_iter().rev() {
        updated.replace_range(s..e, "");
    }
    roxmltree::Document::parse(&updated).map_err(|_| {
        anyhow::anyhow!(i18n_err::msg(
            "ide.invalidCleanedXml",
            "Cleaned XML failed validation; changes were discarded"
        ))
    })?;
    Ok(Some(updated))
}

pub fn cleanup_jetbrains_file(
    xml_path: &Path,
    project_path: &Path,
    home: &Path,
    running: bool,
    ide_name: &str,
) -> IdeCleanupOutcome {
    if running {
        return IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Skipped,
            message: format!(
                "Skipped {ide_name}: IDE is running; close it and retry to avoid overwriting config"
            ),
        };
    }
    let result = (|| -> Result<bool> {
        ensure_not_symlink_file(xml_path)?;
        let raw = fs::read_to_string(xml_path).map_err(|_| {
            anyhow::anyhow!(i18n_err::msg("ide.readXmlFailed", "Failed to read XML"))
        })?;
        let Some(updated) = strip_jetbrains_xml_entries(&raw, project_path, home)? else {
            return Ok(false);
        };
        backup_file(xml_path)?;
        atomic(xml_path, updated.as_bytes())?;
        Ok(true)
    })();
    match result {
        Ok(true) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Cleaned,
            message: format!("Backed up and cleaned recent project records for {ide_name}"),
        },
        Ok(false) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Skipped,
            message: format!("Skipped {ide_name}: no matching record in config"),
        },
        Err(e) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Failed,
            message: format!("Failed to clean {ide_name}: {}", i18n_err::extract(&e.to_string())),
        },
    }
}

pub fn cleanup_vscode_file(
    db_path: &Path,
    project_path: &Path,
    running: bool,
    ide_name: &str,
) -> IdeCleanupOutcome {
    if running {
        return IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Skipped,
            message: format!(
                "Skipped {ide_name}: IDE is running; database was not modified to prevent corruption"
            ),
        };
    }
    let target = norm_path_str(&project_path.to_string_lossy());
    let result = (|| -> Result<bool> {
        ensure_not_symlink_file(db_path)?;
        let updated_json = {
            let conn = Connection::open_with_flags(
                db_path,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
            )
            .map_err(|_| {
                anyhow::anyhow!(i18n_err::msg("ide.sqliteOpenFailed", "Failed to open SQLite database"))
            })?;
            let _ = conn.busy_timeout(Duration::from_millis(500));
            let raw: String = match conn.query_row(
                "SELECT value FROM ItemTable WHERE key = 'history.recentlyOpenedPathsList'",
                [],
                |row| row.get(0),
            ) {
                Ok(v) => v,
                Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(false),
                Err(e) => {
                    return Err(e).context(i18n_err::msg(
                        "ide.recentReadFailed",
                        "Failed to read recent project records",
                    ))
                }
            };
            let mut json: Value = serde_json::from_str(&raw).map_err(|_| {
                anyhow::anyhow!(i18n_err::msg(
                    "ide.recentJsonInvalid",
                    "Failed to parse recent project JSON"
                ))
            })?;
            let Some(entries) = json.get_mut("entries").and_then(Value::as_array_mut) else {
                return Ok(false);
            };
            let before = entries.len();
            entries.retain(|entry| {
                !entry
                    .get("folderUri")
                    .and_then(Value::as_str)
                    .and_then(decode_file_uri)
                    .as_deref()
                    .is_some_and(|decoded| paths_match(decoded, &target))
            });
            if entries.len() == before {
                return Ok(false);
            }
            serde_json::to_string(&json)?
        };

        backup_file(db_path)?;
        let mut conn = Connection::open_with_flags(
            db_path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.sqliteWriteOpenFailed",
                "Failed to open SQLite database for writing"
            ))
        })?;
        let _ = conn.busy_timeout(Duration::from_millis(500));
        let tx = conn.transaction().map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.sqliteTxFailed",
                "Failed to start database transaction"
            ))
        })?;
        tx.execute(
            "UPDATE ItemTable SET value = ?1 WHERE key = 'history.recentlyOpenedPathsList'",
            [updated_json],
        )
        .map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.recentUpdateFailed",
                "Failed to update recent project records"
            ))
        })?;
        tx.commit().map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.sqliteCommitFailed",
                "Failed to commit database transaction"
            ))
        })?;
        Ok(true)
    })();
    match result {
        Ok(true) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Cleaned,
            message: format!("Backed up and cleaned recent project records for {ide_name}"),
        },
        Ok(false) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Skipped,
            message: format!("Skipped {ide_name}: no matching record in database"),
        },
        Err(e) => IdeCleanupOutcome {
            ide: ide_name.into(),
            status: IdeCleanupStatus::Failed,
            message: format!("Failed to clean {ide_name}: {}", i18n_err::extract(&e.to_string())),
        },
    }
}

fn live_orca_agent_count(orca: &Path, repo_id: &str) -> Option<usize> {
    let wt_json = run_cmd_timeout(
        Command::new(orca).args(["worktree", "ps", "--environment", "local", "--json"]),
        CLI_TIMEOUT,
    )?;
    let wt_val: Value = serde_json::from_str(&wt_json).ok()?;
    let worktrees = wt_val
        .pointer("/result/worktrees")
        .or_else(|| wt_val.get("worktrees"))
        .and_then(Value::as_array)?;
    let mut active = 0;
    for wt in worktrees {
        if wt.get("isArchived").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        if wt.get("repoId").and_then(Value::as_str) != Some(repo_id) {
            continue;
        }
        if let Some(agents) = wt.get("agents").and_then(Value::as_array) {
            active += agents
                .iter()
                .filter(|a| {
                    let state = a
                        .get("state")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    !matches!(state.as_str(), "exited" | "closed")
                })
                .count();
        }
    }
    Some(active)
}

fn cleanup_orca_link(link: &IdeLink) -> IdeCleanupOutcome {
    if link.active_agents > 0 {
        return IdeCleanupOutcome {
            ide: link.ide.clone(),
            status: IdeCleanupStatus::Skipped,
            message: "Skipped Orca: active agent session detected; close it in Orca first".into(),
        };
    }
    let Some(orca) = find_orca_bin() else {
        return IdeCleanupOutcome {
            ide: link.ide.clone(),
            status: IdeCleanupStatus::Skipped,
            message: "Skipped Orca: local orca command not found".into(),
        };
    };
    if let Some(agents) = live_orca_agent_count(&orca, &link.record_id) {
        if agents > 0 {
            return IdeCleanupOutcome {
                ide: link.ide.clone(),
                status: IdeCleanupStatus::Skipped,
                message: "Skipped Orca: active agent session detected; close it in Orca first".into(),
            };
        }
    }
    let selector = format!("id:{}", link.record_id);
    let result = (|| -> Result<()> {
        let out = run_cmd_timeout(
            Command::new(&orca).args([
                "repo",
                "hide",
                "--repo",
                &selector,
                "--environment",
                "local",
                "--json",
            ]),
            HIDE_TIMEOUT,
        )
        .ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.orcaHideFailed",
                "orca repo hide failed or timed out"
            ))
        })?;
        let val: Value = serde_json::from_str(&out).map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "ide.orcaInvalidJson",
                "orca returned invalid JSON"
            ))
        })?;
        if val.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = val
                .pointer("/error/message")
                .or_else(|| val.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("unknown error");
            bail!("{err}");
        }
        Ok(())
    })();
    match result {
        Ok(()) => IdeCleanupOutcome {
            ide: link.ide.clone(),
            status: IdeCleanupStatus::Cleaned,
            message: "Removed from Orca sidebar".into(),
        },
        Err(e) => IdeCleanupOutcome {
            ide: link.ide.clone(),
            status: IdeCleanupStatus::Failed,
            message: format!("Failed to clean Orca: {}", i18n_err::extract(&e.to_string())),
        },
    }
}

/// Safely cleans IDE recent-project records after a project has been trashed.
/// Re-checks live IDE process states right before touching any config.
pub fn cleanup_links(
    links: &[IdeLink],
    project_path: &Path,
    home: &Path,
) -> Vec<IdeCleanupOutcome> {
    if links.is_empty() {
        return vec![];
    }
    let procs = ProcessSnapshot::capture();
    links
        .iter()
        .map(|link| match link.kind {
            IdeKind::Orca => cleanup_orca_link(link),
            IdeKind::Jetbrains => {
                let running = jetbrains_exec_from_name(&link.ide)
                    .is_some_and(|(exec, bundle)| procs.is_jetbrains_running(exec, bundle));
                cleanup_jetbrains_file(
                    Path::new(&link.record_id),
                    project_path,
                    home,
                    running,
                    &link.ide,
                )
            }
            IdeKind::VscodeFamily => {
                let running = vscode_bundle_from_name(&link.ide)
                    .is_some_and(|bundle| procs.is_vscode_running(bundle));
                cleanup_vscode_file(Path::new(&link.record_id), project_path, running, &link.ide)
            }
        })
        .collect()
}
