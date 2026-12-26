use crate::{
    i18n_err, ide_links,
    models::*,
    platform, scanner,
    store::{atomic, Store},
};
use anyhow::{bail, ensure, Result};
use rayon::prelude::*;
#[cfg(target_os = "macos")]
use std::{ffi::CString, os::unix::ffi::OsStrExt, process::Command};
use std::{
    collections::{BTreeMap, HashSet},
    fs, io,
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

fn clean_path(path: &Path) -> Result<()> {
    ensure!(
        path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir)),
        "{}",
        i18n_err::msg(
            "exec.relativeOrTraversal",
            "Relative paths or path traversal are not allowed"
        )
    );
    for p in path.ancestors() {
        match p.symlink_metadata() {
            Ok(m) => ensure!(
                !platform::is_symlink_or_reparse(&m),
                "{}",
                i18n_err::msg("exec.symlinkNotAllowed", "Symlink paths are not allowed")
            ),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

fn is_same_or_descendant(child: &Path, ancestor: &Path) -> bool {
    #[cfg(not(windows))]
    {
        child.starts_with(ancestor)
    }
    #[cfg(windows)]
    {
        let mut c_it = child.components();
        for a_comp in ancestor.components() {
            let Some(c_comp) = c_it.next() else {
                return false;
            };
            if a_comp != c_comp
                && !a_comp
                    .as_os_str()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&c_comp.as_os_str().to_string_lossy())
            {
                return false;
            }
        }
        true
    }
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
    guard_with_resolver(store, c, path, platform::canonicalize_clean)
}

pub(crate) fn guard_with_resolver(
    store: &Store,
    c: &AppConfig,
    path: &Path,
    mut resolve: impl FnMut(&Path) -> io::Result<PathBuf>,
) -> Result<()> {
    clean_path(path)?;
    ensure!(
        path.parent().is_some(),
        "{}",
        i18n_err::msg("exec.protectedDir", "Protected folder or its parent")
    );
    #[cfg(windows)]
    {
        for sys in [
            r"C:\Windows",
            r"C:\Program Files",
            r"C:\Program Files (x86)",
            r"C:\ProgramData",
        ] {
            ensure!(
                !is_same_or_descendant(Path::new(sys), path)
                    && !is_same_or_descendant(path, Path::new(sys)),
                "{}",
                i18n_err::msg("exec.protectedDir", "Protected folder or its parent")
            );
        }
    }
    let clean_target = platform::strip_verbatim_prefix(path);
    ensure!(
        path.is_dir() && platform::strip_verbatim_prefix(&resolve(path)?) == clean_target,
        "{}",
        i18n_err::msg(
            "exec.projectMissingOrChanged",
            "Project folder is missing or its path changed"
        )
    );
    let home_canon = resolve(&store.home)
        .map(|p| platform::strip_verbatim_prefix(&p))
        .unwrap_or_else(|_| store.home.clone());
    let target_tcc = tcc_root(path, &store.home, &home_canon);
    let mut protected = vec![store.home.clone(), store.dir.clone()];
    #[cfg(not(windows))]
    {
        protected.push(PathBuf::from("/"));
        protected.push(PathBuf::from("/Applications"));
    }
    #[cfg(windows)]
    {
        protected.extend([
            PathBuf::from(r"C:\Windows"),
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
            PathBuf::from(r"C:\ProgramData"),
        ]);
        for env_key in ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"] {
            if let Some(val) = std::env::var_os(env_key).filter(|v| !v.is_empty()) {
                protected.push(PathBuf::from(val));
            }
        }
    }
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
        ensure!(
            !is_same_or_descendant(&p, path),
            "{}",
            i18n_err::msg("exec.protectedDir", "Protected folder or its parent")
        );
        if let Ok(rel) = p.strip_prefix(&store.home) {
            // Map home aliases (e.g. /var -> /private/var) without probing children.
            let mapped = home_canon.join(rel);
            ensure!(
                !is_same_or_descendant(&mapped, path),
                "{}",
                i18n_err::msg("exec.protectedDir", "Protected folder or its parent")
            );
            if rel.as_os_str().is_empty() {
                continue;
            }
        }
        // Even a failed realpath can prompt for access to an unrelated TCC folder.
        if tcc_root(&p, &store.home, &home_canon).is_some_and(|root| Some(root) != target_tcc) {
            continue;
        }
        ensure!(
            !resolve(&p)
                .map(|x| platform::strip_verbatim_prefix(&x))
                .is_ok_and(|x| is_same_or_descendant(&x, &clean_target)),
            "{}",
            i18n_err::msg("exec.protectedDir", "Protected folder or its parent")
        );
    }
    Ok(())
}
fn destination(c: &AppConfig, path: &Path, cat: Category) -> Result<PathBuf> {
    let base = match c.mode {
        Mode::Unified => c.target_dir.as_path(),
        Mode::InPlace => path.parent().ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg("exec.missingParent", "Project has no parent folder"))
        })?,
    };
    let dir = match cat {
        Category::Active => base.join("active"),
        Category::Lab => base.join("lab"),
        Category::Refs => base.join("refs"),
        Category::Archive => base
            .join("archive")
            .join(chrono::Local::now().format("%Y").to_string()),
        Category::Cleanup => bail!(
            "{}",
            i18n_err::msg("exec.cleanupNotArchive", "cleanup is not an archive category")
        ),
    };
    let name = path.file_name().ok_or_else(|| {
        anyhow::anyhow!(i18n_err::msg("exec.missingProjectName", "Project name is missing"))
    })?;
    Ok(dir.join(name))
}
fn vacant(from: &Path, to: &Path) -> Result<()> {
    clean_path(to)?;
    ensure!(
        !to.starts_with(from),
        "{}",
        i18n_err::msg("exec.moveIntoSelf", "Cannot move a project into itself")
    );
    match to.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Ok(_) => bail!(
            "{}",
            i18n_err::msg(
                "exec.nameConflict",
                "Target name conflict; choose another destination or project name"
            )
        ),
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
        "{}",
        i18n_err::msg("exec.projectReplaced", "Project folder was replaced; scan again")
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
        .ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg(
                "exec.notInScanScope",
                "Project is no longer in an enabled scan scope"
            ))
        })?;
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
    ensure!(
        warnings.is_empty(),
        "{}",
        i18n_err::msg(
            "exec.unreadableDir",
            "Folder could not be read completely; check permissions"
        )
    );
    ensure!(
        a.action != Action::UndoMove,
        "{}",
        i18n_err::msg("exec.useUndoMove", "Use undo_move")
    );
    if a.action == Action::MoveProject {
        let category = a.category.ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg("exec.chooseArchiveCategory", "Choose an archive category"))
        })?;
        item.destination = Some(destination(c, &p.path, category)?);
    }
    if a.action == Action::CleanArtifacts {
        ensure!(
            !a.artifact_paths.is_empty(),
            "{}",
            i18n_err::msg("exec.noArtifactsSelected", "No artifacts selected")
        );
    }
    if !a.artifact_paths.is_empty() {
        ensure!(
            matches!(a.action, Action::CleanArtifacts | Action::MoveProject),
            "{}",
            i18n_err::msg(
                "exec.actionNoArtifacts",
                "This action does not support artifact cleanup"
            )
        );
        let mut selected = HashSet::new();
        for path in &a.artifact_paths {
            ensure!(
                selected.insert(path) && p.artifacts.iter().any(|i| i.path == *path),
                "{}",
                i18n_err::msg(
                    "exec.duplicateArtifact",
                    "Duplicate or unscanned artifact path"
                )
            );
            let artifact = fresh
                .artifacts
                .iter()
                .find(|i| i.path == *path)
                .ok_or_else(|| {
                    anyhow::anyhow!(i18n_err::msg(
                        "exec.artifactChanged",
                        "Artifacts changed; scan again"
                    ))
                })?;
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

#[cfg(target_os = "macos")]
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

#[cfg(not(target_os = "macos"))]
fn rename_exclusive(from: &Path, to: &Path) -> io::Result<()> {
    match to.symlink_metadata() {
        Ok(_) => return Err(io::Error::new(io::ErrorKind::AlreadyExists, "destination already exists")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    fs::rename(from, to)
}

fn is_cross_device(e: &io::Error) -> bool {
    #[cfg(unix)]
    {
        e.raw_os_error() == Some(libc::EXDEV)
    }
    #[cfg(windows)]
    {
        const ERROR_NOT_SAME_DEVICE: i32 = 17;
        e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE)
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
            bail!(
                "{}",
                i18n_err::msg(
                    "exec.specialFile",
                    "Cross-volume copy does not support special files"
                )
            )
        };
        tree.insert(e.path().strip_prefix(root)?.to_owned(), member);
    }
    Ok(tree)
}

#[cfg(not(target_os = "macos"))]
fn manifests_match(a: &BTreeMap<PathBuf, Member>, b: &BTreeMap<PathBuf, Member>) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b.iter()).all(|((ka, va), (kb, vb))| {
        if ka != kb {
            return false;
        }
        match (va, vb) {
            (Member::Dir, Member::Dir) => true,
            (Member::Link(la), Member::Link(lb)) => la == lb,
            (Member::File(sa, ta), Member::File(sb, tb)) => {
                if sa != sb {
                    return false;
                }
                let diff = ta
                    .duration_since(*tb)
                    .or_else(|_| tb.duration_since(*ta))
                    .unwrap_or(std::time::Duration::MAX);
                diff <= std::time::Duration::from_secs(2)
            }
            _ => false,
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn set_copied_mtime(dst: &Path, mtime: std::time::SystemTime) {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_WRITE_ATTRIBUTES: u32 = 0x0100;
        if let Ok(file) = fs::OpenOptions::new()
            .access_mode(FILE_WRITE_ATTRIBUTES)
            .open(dst)
        {
            let _ = file.set_modified(mtime);
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(file) = fs::OpenOptions::new().write(true).open(dst) {
            let _ = file.set_modified(mtime);
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn copy_verified(from: &Path, to: &Path) -> Result<()> {
    let before = manifest(from)?;
    fs::create_dir(to)?;
    // ditto preserves macOS resource forks, ACLs, extended attributes and symbolic links.
    let status = Command::new("/usr/bin/ditto").arg(from).arg(to).status()?;
    ensure!(
        status.success() && before == manifest(to)? && before == manifest(from)?,
        "{}",
        i18n_err::msg(
            "exec.copyVerifyFailed",
            "Cross-volume copy verification failed; original and target copy were kept"
        )
    );
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn copy_verified(from: &Path, to: &Path) -> Result<()> {
    let before = manifest(from)?;
    fs::create_dir(to)?;
    for entry in WalkDir::new(from)
        .min_depth(1)
        .follow_links(false)
        .follow_root_links(false)
    {
        let e = entry?;
        let src = e.path();
        let rel = src.strip_prefix(from)?;
        let dst = to.join(rel);
        let m = src.symlink_metadata()?;
        if m.is_symlink() {
            let target = fs::read_link(src)?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(&target, &dst)?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::{symlink_dir, symlink_file, FileTypeExt};
                if m.file_type().is_symlink_dir() {
                    symlink_dir(&target, &dst)?;
                } else {
                    symlink_file(&target, &dst)?;
                }
            }
        } else if m.is_dir() {
            fs::create_dir(&dst)?;
        } else if m.is_file() {
            fs::copy(src, &dst)?;
            if let Ok(mtime) = m.modified() {
                set_copied_mtime(&dst, mtime);
            }
        } else {
            bail!(
                "{}",
                i18n_err::msg(
                    "exec.specialFile",
                    "Cross-volume copy does not support special files"
                )
            );
        }
    }
    let after_to = manifest(to)?;
    let after_from = manifest(from)?;
    ensure!(
        manifests_match(&before, &after_to) && manifests_match(&before, &after_from),
        "{}",
        i18n_err::msg(
            "exec.copyVerifyFailed",
            "Cross-volume copy verification failed; original and target copy were kept"
        )
    );
    Ok(())
}

fn relocate(from: &Path, to: &Path) -> Result<()> {
    vacant(from, to)?;
    let parent = to.parent().ok_or_else(|| {
        anyhow::anyhow!(i18n_err::msg("exec.invalidTargetParent", "Invalid target parent folder"))
    })?;
    fs::create_dir_all(parent)?;
    vacant(from, to)?;
    match rename_exclusive(from, to) {
        Ok(()) => Ok(()),
        Err(e) if is_cross_device(&e) => {
            copy_verified(from, to)?;
            trash::delete(from).map_err(|_| {
                anyhow::anyhow!(i18n_err::msg(
                    "exec.originalTrashFailed",
                    "Target copy created, but moving the original to Trash failed"
                ))
            })?;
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
        .map_err(|_| {
            anyhow::anyhow!(i18n_err::msg(
                "exec.auditWriteFailed",
                "Action attempted, but writing the audit log failed; check the path"
            ))
        })?;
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
                .ok_or_else(|| {
                    anyhow::anyhow!(i18n_err::msg("exec.unknownProject", "Unknown project; scan again"))
                })?;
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
                item.conflict = Some(i18n_err::msg(
                    "exec.pathOverlap",
                    "Projects or target paths in the queue overlap",
                ));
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
            "{}",
            i18n_err::msg(
                "exec.riskConfirmRequired",
                "Risky projects require confirmation"
            )
        );
    }
    // Check audit storage before the first change.
    store.audit_file()?;
    'queue: for (item, planned) in report.items.iter().zip(actions) {
        let index = cache
            .projects
            .iter()
            .position(|p| p.id == item.project_id)
            .ok_or_else(|| anyhow::anyhow!(i18n_err::msg("exec.cacheChanged", "Cache changed")))?;
        let project = &mut cache.projects[index];
        guard(store, &c, &item.source)?;
        ensure!(
            identity(&item.source)? == project.identity,
            "{}",
            i18n_err::msg("exec.projectReplaced", "Project folder was replaced; scan again")
        );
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
            ensure!(
            identity(&item.source)? == project.identity,
            "{}",
            i18n_err::msg("exec.projectReplaced", "Project folder was replaced; scan again")
        );
        }
        let mut log = entry(item.action, &item.source, item.destination.clone());
        let result = match item.action {
            Action::CleanArtifacts => continue,
            Action::MoveProject => {
                let to = item.destination.as_ref().ok_or_else(|| {
                    anyhow::anyhow!(i18n_err::msg("exec.noMoveTarget", "No move target"))
                })?;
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
                bail!(
                    "{}",
                    i18n_err::msg(
                        "exec.actionNotSupported",
                        "This action cannot be executed directly"
                    )
                )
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
        .ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg("exec.noUndoableMove", "No undoable move found"))
        })?;
    let from = log.destination.ok_or_else(|| {
        anyhow::anyhow!(i18n_err::msg(
            "exec.logMissingDestination",
            "Log is missing the destination path"
        ))
    })?;
    let c = store.config()?;
    guard(store, &c, &from)?;
    ensure!(
        Some(identity(&from)?) == log.identity,
        "{}",
        i18n_err::msg("exec.targetReplaced", "Target project was replaced")
    );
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
            .take("# ProjTidy Project Index\n".len() as u64)
            .read_to_string(&mut header)?;
        ensure!(
            header == "# ProjTidy Project Index\n",
            "{}",
            i18n_err::msg(
                "exec.existingIndex",
                "An unrelated INDEX.md already exists at the target; preserve it first"
            )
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
            .unwrap_or_else(|| "Uncategorized".into());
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
    let mut output = String::from("# ProjTidy Project Index\n");
    for (category, rows) in categories {
        output.push_str(&format!(
            "\n## {category}\n\n| Project | Purpose | Stack | Path | Remote | Risk |\n|---|---|---|---|---|---|\n{rows}"
        ));
    }
    atomic(&path, output.as_bytes())?;
    Ok(path)
}
