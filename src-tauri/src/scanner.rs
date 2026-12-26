use crate::{git_inspector, ide_links, models::*, platform};
use rayon::prelude::*;
#[cfg(unix)]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::{self, OpenOptions},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::UNIX_EPOCH,
};
use walkdir::WalkDir;

pub fn private(name: &str) -> bool {
    let n = name.to_lowercase();
    (n.starts_with(".env")
        && !matches!(n.as_str(), ".env.example" | ".env.sample" | ".env.template"))
        || [".pem", ".key", ".p12"].iter().any(|s| n.ends_with(s))
}
pub fn database(name: &str) -> bool {
    [".db", ".sqlite", ".sqlite3"]
        .iter()
        .any(|s| name.to_lowercase().ends_with(s))
}

// Callers must restrict names to their own allowlist before reading project text.
pub fn metadata_text(dir: &Path, name: &str, limit: u64) -> Option<String> {
    if private(name) || database(name) || Path::new(name).file_name() != Some(name.as_ref()) {
        return None;
    }
    let path = dir.join(name);
    #[cfg(unix)]
    let f = {
        let m = path.symlink_metadata().ok()?;
        if !m.is_file() || m.nlink() != 1 {
            return None;
        }
        // Also reject directory components swapped for symlinks after discovery.
        #[cfg(target_os = "macos")]
        let nofollow = libc::O_NOFOLLOW_ANY;
        #[cfg(not(target_os = "macos"))]
        let nofollow = libc::O_NOFOLLOW;
        let f = OpenOptions::new()
            .read(true)
            .custom_flags(nofollow | libc::O_NONBLOCK)
            .open(path)
            .ok()?;
        let opened = f.metadata().ok()?;
        if !opened.is_file()
            || opened.nlink() != 1
            || opened.dev() != m.dev()
            || opened.ino() != m.ino()
        {
            return None;
        }
        f
    };
    #[cfg(windows)]
    let f = {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        let m = path.symlink_metadata().ok()?;
        if platform::is_symlink_or_reparse(&m) || !m.is_file() {
            return None;
        }
        if dir
            .ancestors()
            .any(|a| a.symlink_metadata().is_ok_and(|am| platform::is_symlink_or_reparse(&am)))
        {
            return None;
        }
        let f = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&path)
            .ok()?;
        let opened = f.metadata().ok()?;
        if platform::is_symlink_or_reparse(&opened)
            || !opened.is_file()
            || !platform::is_independent_regular_file(&f)
        {
            return None;
        }
        f
    };
    let mut buf = vec![];
    f.take(limit).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn names(path: &Path, w: &mut Vec<ScanWarning>) -> BTreeSet<String> {
    let mut result = BTreeSet::new();
    let Ok(entries) = fs::read_dir(path).map_err(|e| warn(w, path, e)) else {
        return result;
    };
    for entry in entries {
        let Ok(entry) = entry.map_err(|e| warn(w, path, e)) else {
            continue;
        };
        if entry
            .file_type()
            .map_err(|e| warn(w, &entry.path(), e))
            .is_ok_and(|t| t.is_dir() || t.is_file())
        {
            result.insert(entry.file_name().to_string_lossy().into_owned());
        }
    }
    result
}
fn marker(set: &BTreeSet<String>) -> bool {
    set.iter().any(|s| {
        matches!(
            s.as_str(),
            ".git"
                | "package.json"
                | "pom.xml"
                | "pyproject.toml"
                | "requirements.txt"
                | "go.mod"
                | "Cargo.toml"
                | ".idea"
        ) || s.starts_with("build.gradle")
            || s.ends_with(".xcodeproj")
    })
}
fn stacks(dir: &Path, set: &BTreeSet<String>) -> Vec<String> {
    let mut out = BTreeSet::new();
    for (file, stack) in [
        ("pom.xml", "Maven"),
        ("pom.xml", "Java"),
        ("Cargo.toml", "Rust"),
        ("go.mod", "Go"),
        ("package.json", "Node"),
        ("tsconfig.json", "TypeScript"),
        ("pyproject.toml", "Python"),
        ("requirements.txt", "Python"),
        ("index.html", "HTML"),
    ] {
        if set.contains(file) {
            out.insert(stack);
        }
    }
    if set.iter().any(|s| s.starts_with("build.gradle")) {
        out.extend(["Gradle", "Java"]);
    }
    if set.iter().any(|s| s.ends_with(".xcodeproj")) {
        out.insert("Xcode");
    }
    if set.contains("package.json") {
        if let Some(v) = metadata_text(dir, "package.json", 262144)
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        {
            for (key, label) in [
                ("react", "React"),
                ("next", "Next"),
                ("vite", "Vite"),
                ("typescript", "TypeScript"),
            ] {
                if ["dependencies", "devDependencies"]
                    .iter()
                    .any(|k| v[k].get(key).is_some())
                {
                    out.insert(label);
                }
            }
        }
    }
    if out.is_empty() {
        out.insert("Unknown");
    }
    out.into_iter().map(String::from).collect()
}

fn artifact(name: &str, parent: &Path, rules: &[ArtifactRule]) -> bool {
    if !rules.iter().any(|r| r.enabled && r.name == name) {
        return false;
    }
    let file = |n: &str| parent.join(n).symlink_metadata().is_ok_and(|m| m.is_file());
    match name {
        "target" => file("Cargo.toml") || file("pom.xml"),
        "build" | ".gradle" => {
            file("pom.xml")
                || fs::read_dir(parent).is_ok_and(|mut entries| {
                    entries.any(|e| {
                        e.is_ok_and(|e| {
                            e.file_name().to_string_lossy().starts_with("build.gradle")
                                && e.file_type().is_ok_and(|t| t.is_file())
                        })
                    })
                })
        }
        "dist" | ".next" | ".nuxt" | ".vite" | ".turbo" | "coverage" => file("package.json"),
        _ => true,
    }
}
pub(crate) fn warn(w: &mut Vec<ScanWarning>, path: &Path, error: io::Error) {
    let kind = if error.kind() == io::ErrorKind::PermissionDenied {
        WarningKind::PermissionDenied
    } else {
        WarningKind::IoError
    };
    w.push(ScanWarning {
        path: path.into(),
        kind,
        reason: error.to_string(),
    });
}

pub fn measure(
    path: &Path,
    root: &ScanRoot,
    c: &AppConfig,
    local_id: &git_inspector::LocalIdentity,
) -> (ProjectRecord, Vec<ScanWarning>) {
    let mut w = vec![];
    let mut secrets = BTreeSet::new();
    let mut db = BTreeSet::new();
    let mut artifacts: Vec<ArtifactItem> = vec![];
    let mut git_dir: Option<PathBuf> = None;
    let (mut source, mut modified, mut nested) = (0, 0, false);
    let stack = stacks(path, &names(path, &mut w));
    for result in WalkDir::new(path)
        .min_depth(1)
        .follow_links(false)
        .follow_root_links(false)
    {
        let e = match result {
            Ok(e) => e,
            Err(e) => {
                let p = e.path().unwrap_or(path).to_owned();
                warn(&mut w, &p, e.into());
                continue;
            }
        };
        if e.file_type().is_symlink() {
            continue;
        }
        let p = e.path();
        let name = e.file_name().to_string_lossy();
        let in_artifact = artifacts
            .last()
            .is_some_and(|item| p.starts_with(&item.path));
        if name == ".git" {
            nested |= e.depth() > 1;
            git_dir = Some(p.into());
        }
        let in_git = git_dir.as_ref().is_some_and(|g| p.starts_with(g));
        if e.file_type().is_dir() {
            if !in_git && !in_artifact && artifact(&name, p.parent().unwrap(), &c.artifact_rules) {
                artifacts.push(ArtifactItem {
                    path: p.into(),
                    bytes: 0,
                });
            }
            continue;
        }
        if !e.file_type().is_file() {
            continue;
        }
        let Ok(m) = p.symlink_metadata().map_err(|e| warn(&mut w, p, e)) else {
            continue;
        };
        if !in_git {
            if private(&name) {
                secrets.insert(name.to_string());
            }
            if database(&name) {
                db.insert(name.to_string());
            }
        }
        if in_artifact {
            artifacts.last_mut().unwrap().bytes += m.len();
            continue;
        }
        source += m.len();
        if in_git {
            continue;
        }
        if let Some(ts) = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        {
            modified = modified.max(ts.as_millis() as i64);
        }
    }
    let git = git_inspector::inspect(path, local_id);
    let (repo_origin, origin_reason) = git_inspector::classify_origin(&git, &c.my_git_owners, None);
    let mut risks = vec![];
    for (condition, risk) in [
        (!git.is_repo, RiskFlag::NoGitRepo),
        (git.has_timeout_or_error, RiskFlag::GitError),
        (git.is_repo && !git.has_upstream, RiskFlag::NoUpstream),
        (git.ahead_count > 0, RiskFlag::UnpushedCommits),
        (
            git.dirty_count + git.untracked_count > 0,
            RiskFlag::DirtyWorkingTree,
        ),
        (git.stash_count > 0, RiskFlag::HasStash),
        (!secrets.is_empty(), RiskFlag::HasSensitiveFiles),
        (!db.is_empty(), RiskFlag::HasLocalDatabase),
        (nested, RiskFlag::NestedGitRepo),
        (!w.is_empty(), RiskFlag::IncompleteScan),
    ] {
        if condition {
            risks.push(risk)
        }
    }
    artifacts.sort_by(|a, b| a.path.cmp(&b.path));
    let bytes = artifacts.iter().map(|item| item.bytes).sum();
    (
        ProjectRecord {
            meta: ProjectMeta::default(),
            id: id(path),
            identity: identity(path).unwrap_or_default(),
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: path.into(),
            source_group: root.group,
            root_label: root.label.clone(),
            stacks: stack,
            total_bytes: source + bytes,
            source_bytes: source,
            artifact_bytes: bytes,
            artifacts,
            source_last_modified: modified,
            git,
            risk_flags: risks,
            sensitive_files: secrets.into_iter().collect(),
            local_databases: db.into_iter().collect(),
            duplicate_group_id: None,
            ai: None,
            repo_origin,
            origin_reason,
            ide_links: vec![],
        },
        w,
    )
}

fn normalized_name(s: &str) -> String {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(?i)(?:[-_ ]+(?:v?\d+|copy|backup)|\s*\(\d+\))+$").unwrap()
    });
    RE.replace(&s.to_lowercase(), "").into_owned()
}
pub fn group(projects: &mut [ProjectRecord]) {
    let mut keys = HashMap::new();
    let mut groups: Vec<_> = (0..projects.len()).collect();
    // Transitive matches can bridge one repository and a local copy with no remote.
    for (i, p) in projects.iter().enumerate() {
        for key in [
            Some(normalized_name(&p.name)).map(|s| (0, s)),
            p.git.normalized_remote.clone().map(|s| (1, s)),
        ]
        .into_iter()
        .flatten()
        {
            if key.1.is_empty() {
                continue;
            }
            if let Some(j) = keys.insert(key, i) {
                let (old, new) = (groups[i], groups[j]);
                if old != new {
                    for g in &mut groups {
                        if *g == old {
                            *g = new
                        }
                    }
                }
            }
        }
    }
    let mut counts = HashMap::new();
    for g in &groups {
        *counts.entry(*g).or_insert(0) += 1;
    }
    let ids: Vec<_> = groups
        .iter()
        .map(|g| (counts[g] > 1).then(|| projects[*g].id.clone()))
        .collect();
    for (p, id) in projects.iter_mut().zip(ids) {
        p.duplicate_group_id = id;
    }
}

fn skip(name: &str, p: &Path, r: &ScanRoot, c: &AppConfig) -> bool {
    if name.starts_with('.')
        || name == "node_modules"
        || c.ignored_paths.iter().any(|x| p.starts_with(x))
    {
        return true;
    }
    if r.group != Group::Standalone {
        return false;
    }
    matches!(
        name,
        "Library"
            | "Applications"
            | "Pictures"
            | "Movies"
            | "Music"
            | "Public"
            | "go"
            | "intel"
            | "AppData"
            | "Sunlogin"
            | "Sunlogin Files"
            | "IdeaSnapshots"
            | "CodeWorkspace"
            | "Desktop"
            | "Downloads"
            | "Documents"
    ) || c.target_dir.starts_with(p)
        || c.scan_roots.iter().any(|x| x.path.starts_with(p))
}
pub fn reclassify(report: &mut ScanReport, my_owners: &[String]) {
    for p in &mut report.projects {
        let (origin, reason) =
            git_inspector::classify_origin(&p.git, my_owners, p.meta.origin_override);
        p.repo_origin = origin;
        p.origin_reason = reason;
    }
}

#[cfg(test)]
pub fn scan(
    c: &AppConfig,
    old: &ScanReport,
    notify: impl Fn(ScanProgressEvent) + Sync,
) -> ScanReport {
    scan_with_ide_index(c, old, &ide_links::IdeIndex::default(), notify)
}

pub fn scan_with_ide_index(
    c: &AppConfig,
    old: &ScanReport,
    ide_index: &ide_links::IdeIndex,
    notify: impl Fn(ScanProgressEvent) + Sync,
) -> ScanReport {
    let mut warnings = vec![];
    let mut found = BTreeMap::new();
    for root in c.scan_roots.iter().filter(|r| r.enabled) {
        notify(ScanProgressEvent {
            phase: "discover".into(),
            completed: 0,
            total: 0,
            current: root.label.clone(),
        });
        if root
            .path
            .ancestors()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .any(|p| p.symlink_metadata().is_ok_and(|m| platform::is_symlink_or_reparse(&m)))
        {
            warnings.push(ScanWarning {
                path: root.path.clone(),
                kind: WarningKind::InvalidRoot,
                reason: "Skipped symlink".into(),
            });
            continue;
        }
        let depth = if root.group == Group::Standalone {
            1
        } else {
            root.depth
        };
        let mut it = WalkDir::new(&root.path)
            .min_depth(1)
            .max_depth(depth)
            .follow_links(false)
            .follow_root_links(false)
            .into_iter();
        while let Some(item) = it.next() {
            let e = match item {
                Ok(e) => e,
                Err(e) => {
                    let p = e.path().unwrap_or(&root.path).to_owned();
                    warn(&mut warnings, &p, e.into());
                    continue;
                }
            };
            if !e.file_type().is_dir() {
                continue;
            }
            let p = e.path();
            if skip(&e.file_name().to_string_lossy(), p, root, c) {
                it.skip_current_dir();
                continue;
            }
            if marker(&names(p, &mut warnings)) {
                found.entry(p.to_owned()).or_insert(root);
                it.skip_current_dir();
            }
        }
    }
    let total = found.len();
    let done = Mutex::new(0);
    let local_id = git_inspector::read_local_identity();
    let entries: Vec<_> = found
        .into_par_iter()
        .map(|(path, root)| {
            let (mut p, w) = measure(&path, root, c, &local_id);
            let same_path = old.projects.iter().find(|q| q.path == path);
            if let Some(previous) = same_path.or_else(|| {
                old.projects
                    .iter()
                    .find(|q| !p.identity.is_empty() && q.identity == p.identity)
            }) {
                p.meta.clone_from(&previous.meta);
                if p.git.normalized_remote.is_some()
                    && p.git.normalized_remote == previous.git.normalized_remote
                {
                    p.git.github_fork = previous.git.github_fork;
                    p.git.github_parent.clone_from(&previous.git.github_parent);
                    if p.git.upstream_url.is_none() && previous.git.github_fork == Some(true) {
                        p.git.upstream_url.clone_from(&previous.git.upstream_url);
                    }
                }
            }
            let (origin, reason) =
                git_inspector::classify_origin(&p.git, &c.my_git_owners, p.meta.origin_override);
            p.repo_origin = origin;
            p.origin_reason = reason;
            p.ide_links = ide_index.links_for(&p.path);
            if p.ide_links.iter().any(|l| l.active_agents > 0)
                && !p.risk_flags.contains(&RiskFlag::HasActiveIdeSession)
            {
                p.risk_flags.push(RiskFlag::HasActiveIdeSession);
            }
            p.ai = same_path
                .and_then(|q| {
                    q.ai.as_ref().filter(|a| {
                        a.provider == "manual" || q.source_last_modified == p.source_last_modified
                    })
                })
                .cloned();
            let mut count = done.lock().unwrap();
            *count += 1;
            notify(ScanProgressEvent {
                phase: "measure".into(),
                completed: *count,
                total,
                current: p.name.clone(),
            });
            (p, w)
        })
        .collect();
    let mut projects = vec![];
    for (p, w) in entries {
        projects.push(p);
        warnings.extend(w);
    }
    group(&mut projects);
    notify(ScanProgressEvent {
        phase: "done".into(),
        completed: total,
        total,
        current: String::new(),
    });
    ScanReport {
        projects,
        warnings,
        scanned_at: now(),
    }
}
