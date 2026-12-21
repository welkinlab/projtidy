use crate::{
    ide_links,
    models::*,
    scanner,
    store::{atomic, Store},
};
use anyhow::{bail, ensure, Context, Result};
use rayon::prelude::*;
use std::{
    collections::{BTreeMap, HashSet},
    ffi::CString,
    fs, io,
    os::unix::ffi::OsStrExt,
    path::{Component, Path, PathBuf},
    process::Command,
};
use walkdir::WalkDir;

fn clean_path(path: &Path) -> Result<()> {
    ensure!(
        path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir)),
        "拒绝相对路径或路径穿越"
    );
    for p in path.ancestors() {
        match p.symlink_metadata() {
            Ok(m) => ensure!(!m.is_symlink(), "禁止使用符号链接路径"),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

const TCC_DIRS: [&str; 7] = [
    "Desktop",
    "Documents",
    "Downloads",
    "Pictures",
    "Movies",
    "Music",
    "Library",
];

fn tcc_root(path: &Path, home: &Path, home_canon: &Path) -> Option<&'static str> {
    let relative = path
        .strip_prefix(home)
        .or_else(|_| path.strip_prefix(home_canon))
        .ok()?;
    let first = relative.iter().next()?;
    TCC_DIRS
        .into_iter()
        .find(|name| first.eq_ignore_ascii_case(name))
}

pub fn guard(store: &Store, c: &AppConfig, path: &Path) -> Result<()> {
    guard_with_resolver(store, c, path, Path::canonicalize)
}

pub(crate) fn guard_with_resolver(
    store: &Store,
    c: &AppConfig,
    path: &Path,
    mut resolve: impl FnMut(&Path) -> io::Result<PathBuf>,
) -> Result<()> {
    clean_path(path)?;
    ensure!(
        path.is_dir() && resolve(path)? == path,
        "项目目录不存在或路径已变化"
    );
    let home_canon = resolve(&store.home).unwrap_or_else(|_| store.home.clone());
    let target_tcc = tcc_root(path, &store.home, &home_canon);
    let mut protected = vec![
        PathBuf::from("/"),
        PathBuf::from("/Applications"),
        store.home.clone(),
        store.dir.clone(),
    ];
    for name in TCC_DIRS.into_iter().chain([
        "Applications",
        "Public",
        "IdeaProjects",
        "WebstormProjects",
        "PycharmProjects",
        "GolandProjects",
    ]) {
        protected.push(store.home.join(name));
    }
    for base in [store.home.join("CodeWorkspace"), c.target_dir.clone()] {
        for dir in ["active", "lab", "refs", "archive"] {
            protected.push(base.join(dir));
        }
        protected.push(base);
    }
    protected.extend(c.scan_roots.iter().map(|r| r.path.clone()));
    for p in protected {
        ensure!(!p.starts_with(path), "受保护目录或其上级目录");
        if let Ok(rel) = p.strip_prefix(&store.home) {
            // Map home aliases (e.g. /var -> /private/var) without probing children.
            let mapped = home_canon.join(rel);
            ensure!(!mapped.starts_with(path), "受保护目录或其上级目录");
            if rel.as_os_str().is_empty() {
                continue;
            }
        }
        // Even a failed realpath can prompt for access to an unrelated TCC folder.
        if tcc_root(&p, &store.home, &home_canon).is_some_and(|root| Some(root) != target_tcc) {
            continue;
        }
        ensure!(
            !resolve(&p).is_ok_and(|x| x.starts_with(path)),
            "受保护目录或其上级目录"
        );
    }
    Ok(())
}
fn destination(c: &AppConfig, path: &Path, cat: Category) -> Result<PathBuf> {
    let base = match c.mode {
        Mode::Unified => c.target_dir.as_path(),
        Mode::InPlace => path.parent().context("项目缺少父目录")?,
    };
    let dir = match cat {
        Category::Active => base.join("active"),
        Category::Lab => base.join("lab"),
        Category::Refs => base.join("refs"),
        Category::Archive => base
            .join("archive")
            .join(chrono::Local::now().format("%Y").to_string()),
        Category::Cleanup => bail!("cleanup 不是归档目录"),
    };
    Ok(dir.join(path.file_name().context("项目名缺失")?))
}
fn vacant(from: &Path, to: &Path) -> Result<()> {
    clean_path(to)?;
    ensure!(!to.starts_with(from), "禁止移入项目自身");
    match to.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Ok(_) => bail!("目标重名冲突，请更改目标或项目名"),
        Err(e) => Err(e.into()),
    }
}

fn preflight(
    store: &Store,
    c: &AppConfig,
    p: &ProjectRecord,
    a: &PlannedAction,
    ide_index: &ide_links::IdeIndex,
    item: &mut ActionPreviewItem,
) -> Result<()> {
    guard(store, c, &p.path)?;
    ensure!(
        identity(&p.path)? == p.identity,
        "项目目录已替换，请重新扫描"
    );
    let root = c
        .scan_roots
        .iter()
        .filter(|r| r.enabled)
        .find(|r| {
            p.path
                .strip_prefix(&r.path)
                .is_ok_and(|s| (1..=r.depth).contains(&s.components().count()))
                && p.source_group == r.group
                && p.root_label == r.label
        })
        .context("项目已不在启用的扫描范围")?;
    let (fresh, warnings) = scanner::measure(
        &p.path,
        root,
        c,
        &crate::git_inspector::LocalIdentity::default(),
    );
    item.risks = fresh.risk_flags;
    if a.action == Action::TrashProject {
        item.ide_links = ide_index.links_for(&p.path);
        if item.ide_links.iter().any(|l| l.active_agents > 0)
            && !item.risks.contains(&RiskFlag::HasActiveIdeSession)
        {
            item.risks.push(RiskFlag::HasActiveIdeSession);
        }
    }
    item.requires_confirmation = !item.risks.is_empty() && a.action != Action::Ignore;
    ensure!(warnings.is_empty(), "目录无法完整读取，请检查权限");
    ensure!(a.action != Action::UndoMove, "请使用 undo_move");
    if a.action == Action::MoveProject {
        item.destination = Some(destination(
            c,
            &p.path,
            a.category.context("请选择归档分类")?,
        )?);
    }
    if a.action == Action::CleanArtifacts {
        ensure!(!a.artifact_paths.is_empty(), "未选择产物");
    }
    if !a.artifact_paths.is_empty() {
        ensure!(
            matches!(a.action, Action::CleanArtifacts | Action::MoveProject),
            "该动作不支持产物清理"
        );
        let mut selected = HashSet::new();
        for path in &a.artifact_paths {
            ensure!(
                selected.insert(path) && p.artifacts.iter().any(|i| i.path == *path),
                "重复或未扫描的产物路径"
            );
            let artifact = fresh
                .artifacts
                .iter()
                .find(|i| i.path == *path)
                .context("产物已变化，请重新扫描")?;
            guard(store, c, path)?;
            item.artifacts.push(artifact.clone());
            item.estimated_bytes += artifact.bytes;
        }
    }
    if a.action == Action::TrashProject {
        item.estimated_bytes = fresh.total_bytes;
    }
    if let Some(to) = &item.destination {
        vacant(&p.path, to)?;
    }
    Ok(())
}

fn rename_exclusive(from: &Path, to: &Path) -> io::Result<()> {
    let a = CString::new(from.as_os_str().as_bytes())?;
    let b = CString::new(to.as_os_str().as_bytes())?;
    // Both strings live across the syscall. RENAME_EXCL closes the check/rename overwrite race.
    if unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_EXCL) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[derive(PartialEq)]
enum Member {
    Dir,
    File(u64, std::time::SystemTime),
    Link(PathBuf),
}
fn manifest(root: &Path) -> Result<BTreeMap<PathBuf, Member>> {
    let mut tree = BTreeMap::new();
    for entry in WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
    {
        let e = entry?;
        let m = e.path().symlink_metadata()?;
        let member = if m.is_symlink() {
            Member::Link(fs::read_link(e.path())?)
        } else if m.is_dir() {
            Member::Dir
        } else if m.is_file() {
            Member::File(m.len(), m.modified()?)
        } else {
            bail!("跨盘复制不支持特殊文件")
        };
        tree.insert(e.path().strip_prefix(root)?.to_owned(), member);
    }
    Ok(tree)
}
pub(crate) fn copy_verified(from: &Path, to: &Path) -> Result<()> {
    let before = manifest(from)?;
    fs::create_dir(to)?;
    // ditto preserves macOS resource forks, ACLs, extended attributes and symbolic links.
    let status = Command::new("/usr/bin/ditto").arg(from).arg(to).status()?;
    ensure!(
        status.success() && before == manifest(to)? && before == manifest(from)?,
        "跨盘复制校验失败，已保留原件和目标副本"
    );
    Ok(())
}
fn relocate(from: &Path, to: &Path) -> Result<()> {
    vacant(from, to)?;
    fs::create_dir_all(to.parent().context("目标父目录无效")?)?;
    vacant(from, to)?;
    match rename_exclusive(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.raw_os_error() == Some(libc::EXDEV) => {
            copy_verified(from, to)?;
            trash::delete(from).context("目标副本已创建，原件移入废纸篓失败")?;
            Ok(())
        }
        Err(e) => Err(e.into()),
    }
}

fn entry(action: Action, source: &Path, destination: Option<PathBuf>) -> ActionLogEntry {
    ActionLogEntry {
        id: uuid::Uuid::new_v4().to_string(),
        timestamp: now(),
        action,
        source: source.into(),
        destination,
        freed_bytes: 0,
        status: Status::Success,
        undoable: false,
        error: None,
        undo_of: None,
        identity: None,
    }
}
fn record(
    store: &Store,
    mut log: ActionLogEntry,
    outcome: Result<()>,
    logs: &mut Vec<ActionLogEntry>,
) -> Result<bool> {
    if let Err(err) = outcome {
        log.status = Status::Failed;
        log.error = Some(err.to_string());
        log.freed_bytes = 0;
        log.undoable = false;
    }
    store
        .append(&log)
        .context("操作已尝试，但审计日志写入失败，请核对路径")?;
    let success = log.status == Status::Success;
    logs.push(log);
    Ok(success)
}

pub fn execute(store: &Store, actions: &[PlannedAction], dry_run: bool) -> Result<ExecutionReport> {
    let mut c = store.config()?;
    let mut cache = store.cache()?;
    let ide_index = if actions.iter().any(|a| a.action == Action::TrashProject) {
        ide_links::IdeIndex::collect(&store.home)
    } else {
        ide_links::IdeIndex::default()
    };
    let resolved: Vec<(&PlannedAction, &ProjectRecord)> = actions
        .iter()
        .map(|a| {
            let p = cache
                .projects
                .iter()
                .find(|p| p.id == a.project_id)
                .context("未知项目，请重新扫描")?;
            Ok((a, p))
        })
        .collect::<Result<_>>()?;
    let mut preflighted: Vec<ActionPreviewItem> = resolved
        .par_iter()
        .map(|(a, p)| {
            let mut item = ActionPreviewItem {
                project_id: p.id.clone(),
                action: a.action,
                source: p.path.clone(),
                destination: None,
                artifacts: vec![],
                estimated_bytes: 0,
                risks: p.risk_flags.clone(),
                requires_confirmation: false,
                conflict: None,
                ide_links: vec![],
            };
            if let Err(e) = preflight(store, &c, p, a, &ide_index, &mut item) {
                item.conflict = Some(e.to_string());
            }
            item
        })
        .collect();
    let mut items: Vec<ActionPreviewItem> = Vec::with_capacity(preflighted.len());
    for mut item in preflighted.drain(..) {
        for prev in &items {
            if item.source.starts_with(&prev.source)
                || prev.source.starts_with(&item.source)
                || item.destination.as_ref().is_some_and(|to| {
                    to.starts_with(&prev.source)
                        || prev.destination.as_ref().is_some_and(|d| {
                            d.to_string_lossy().to_lowercase()
                                == to.to_string_lossy().to_lowercase()
                        })
                })
                || prev
                    .destination
                    .as_ref()
                    .is_some_and(|to| to.starts_with(&item.source))
            {
                item.conflict = Some("队列中项目或目标路径重叠".into());
            }
        }
        items.push(item);
    }
    let mut report = ExecutionReport {
        dry_run,
        items,
        logs: vec![],
    };
    if dry_run {
        return Ok(report);
    }
    for (item, a) in report.items.iter().zip(actions) {
        if let Some(reason) = &item.conflict {
            bail!("{reason}")
        }
        ensure!(
            !item.requires_confirmation || a.risk_confirmed,
            "风险项目需要二次确认"
        );
    }
    // Check audit storage before the first change.
    store.audit_file()?;
    'queue: for (item, planned) in report.items.iter().zip(actions) {
        let index = cache
            .projects
            .iter()
            .position(|p| p.id == item.project_id)
            .context("缓存已变化")?;
        let project = &mut cache.projects[index];
        guard(store, &c, &item.source)?;
        ensure!(identity(&item.source)? == project.identity, "项目已替换");
        if let Some(to) = &item.destination {
            vacant(&item.source, to)?
        }
        for a in &item.artifacts {
            guard(store, &c, &a.path)?;
            let mut log = entry(Action::CleanArtifacts, &a.path, None);
            log.freed_bytes = a.bytes;
            if !record(
                store,
                log,
                trash::delete(&a.path).map_err(Into::into),
                &mut report.logs,
            )? {
                break 'queue;
            }
            let project = &mut cache.projects[index];
            project.artifacts.retain(|old| old.path != a.path);
            project.artifact_bytes = project.artifacts.iter().map(|a| a.bytes).sum();
            project.total_bytes = project.source_bytes + project.artifact_bytes;
            store.update(&cache)?;
            let project = &cache.projects[index];
            ensure!(identity(&item.source)? == project.identity, "项目已替换");
        }
        let mut log = entry(item.action, &item.source, item.destination.clone());
        let result = match item.action {
            Action::CleanArtifacts => continue,
            Action::MoveProject => {
                let to = item.destination.as_ref().context("无移动目标")?;
                relocate(&item.source, to).map(|_| {
                    log.identity = identity(to).ok();
                    log.undoable = log.identity.is_some();
                    remap(&mut cache, &item.source, to);
                })
            }
            Action::TrashProject => {
                log.freed_bytes = item.estimated_bytes;
                trash::delete(&item.source).map_err(Into::into)
            }
            Action::Ignore => {
                c.ignored_paths.push(item.source.clone());
                store.save(&c)
            }
            Action::UndoMove
            | Action::CleanIdeRecord
            | Action::GitPush
            | Action::DeleteGithubRepo => {
                bail!("不支持直接执行该动作")
            }
        };
        if !record(store, log, result, &mut report.logs)? {
            break;
        }
        if item.action == Action::TrashProject
            && planned.clean_ide_links
            && !item.ide_links.is_empty()
        {
            let outcomes = ide_links::cleanup_links(&item.ide_links, &item.source, &store.home);
            for outcome in outcomes {
                let mut ide_log = entry(Action::CleanIdeRecord, &item.source, None);
                match outcome.status {
                    ide_links::IdeCleanupStatus::Cleaned | ide_links::IdeCleanupStatus::Skipped => {
                        ide_log.status = Status::Success;
                        ide_log.error = Some(outcome.message);
                    }
                    ide_links::IdeCleanupStatus::Failed => {
                        ide_log.status = Status::Failed;
                        ide_log.error = Some(outcome.message);
                    }
                }
                let _ = store.append(&ide_log);
                report.logs.push(ide_log);
            }
        }
        if matches!(item.action, Action::TrashProject | Action::Ignore) {
            cache.projects.remove(index);
        }
        scanner::group(&mut cache.projects);
        store.update(&cache)?;
    }
    Ok(report)
}

fn remap(cache: &mut ScanReport, from: &Path, to: &Path) {
    if let Some(p) = cache.projects.iter_mut().find(|p| p.path == from) {
        for a in &mut p.artifacts {
            if let Ok(relative) = a.path.strip_prefix(from) {
                a.path = to.join(relative);
            }
        }
        p.id = id(to);
        p.path = to.into();
        p.identity = identity(to).unwrap_or_default();
    }
}
pub fn undo(store: &Store, log_id: &str) -> Result<ActionLogEntry> {
    let log = store
        .logs()?
        .into_iter()
        .find(|l| l.id == log_id && l.undoable && l.action == Action::MoveProject)
        .context("没有可撤销的移动")?;
    let from = log.destination.context("日志缺少目标路径")?;
    let c = store.config()?;
    guard(store, &c, &from)?;
    ensure!(Some(identity(&from)?) == log.identity, "目标项目已被替换");
    vacant(&from, &log.source)?;
    let mut cache = store.cache()?;
    store.audit_file()?;
    let mut event = entry(Action::UndoMove, &from, Some(log.source.clone()));
    match relocate(&from, &log.source) {
        Ok(()) => {
            event.undo_of = Some(log.id);
            remap(&mut cache, &from, &log.source);
        }
        Err(e) => {
            event.error = Some(e.to_string());
            event.status = Status::Failed;
        }
    }
    store.append(&event)?;
    store.update(&cache)?;
    Ok(event)
}
pub fn index(store: &Store) -> Result<PathBuf> {
    let c = store.config()?;
    let path = c.target_dir.join("INDEX.md");
    clean_path(&path)?;
    if path.try_exists()? {
        use std::io::Read;
        let mut header = String::new();
        fs::File::open(&path)?
            .take("# ProjTidy 项目索引\n".len() as u64)
            .read_to_string(&mut header)?;
        ensure!(
            header == "# ProjTidy 项目索引\n",
            "目标已有其他 INDEX.md，请先保留原文件"
        );
    }
    let mut categories = BTreeMap::new();
    let escape = |s: &str| {
        s.replace('|', "\\|")
            .replace(['\r', '\n'], " ")
            .replace('<', "&lt;")
    };
    for p in store.cache()?.projects {
        let category = p
            .path
            .strip_prefix(&c.target_dir)
            .ok()
            .and_then(|s| s.iter().next())
            .and_then(|s| s.to_str())
            .filter(|s| matches!(*s, "active" | "archive" | "lab" | "refs"))
            .map(str::to_owned)
            .or_else(|| {
                p.ai.as_ref()
                    .map(|a| format!("{:?}", a.category).to_lowercase())
            })
            .unwrap_or_else(|| "待分类".into());
        let mut purpose = vec![];
        if p.meta.rating > 0 {
            purpose.push("★".repeat(p.meta.rating.min(5) as usize))
        }
        if !p.meta.note.trim().is_empty() {
            purpose.push(escape(&p.meta.note))
        }
        if let Some(ai) =
            p.ai.as_ref()
                .filter(|a| !a.summary.is_empty() && a.summary != p.meta.note)
        {
            purpose.push(escape(&ai.summary))
        }
        purpose.extend(p.meta.tags.iter().map(|t| format!("#{}", escape(t))));
        let row = format!(
            "| {} | {} | {} | {} | {} | {:?} |\n",
            escape(&p.name),
            purpose.join(" · "),
            escape(&p.stacks.join(", ")),
            escape(&p.path.to_string_lossy()),
            escape(p.git.remote_url.as_deref().unwrap_or("—")),
            p.risk_flags
        );
        categories
            .entry(category)
            .or_insert_with(String::new)
            .push_str(&row);
    }
    let mut output = String::from("# ProjTidy 项目索引\n");
    for (category, rows) in categories {
        output.push_str(&format!("\n## {category}\n\n| 项目 | 用途 | 技术栈 | 路径 | Remote | 风险 |\n|---|---|---|---|---|---|\n{rows}"));
    }
    atomic(&path, output.as_bytes())?;
    Ok(path)
}
