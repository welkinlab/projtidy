use crate::{
    ai_analyzer as ai, executor, git_inspector, github_repos, i18n_err, ide_links,
    models::*,
    platform, scanner,
    store::{self, Store},
};
use anyhow::{ensure, Result};
use std::{path::PathBuf, process::Command};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

type Reply<T> = std::result::Result<T, String>;
// Serialize cache/config mutations, including the full read-modify-write cycle.
static WRITER: Mutex<()> = Mutex::const_new(());
fn error(e: impl std::fmt::Display) -> String {
    i18n_err::extract(&e.to_string())
}
async fn work<T: Send + 'static>(f: impl FnOnce(Store) -> Result<T> + Send + 'static) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(move || f(Store::local()?))
        .await
        .map_err(error)?
        .map_err(error)
}

#[tauri::command]
pub async fn get_config() -> Reply<AppConfig<AiConfigView>> {
    let _guard = WRITER.lock().await;
    work(|s| {
        let existed = s.dir.join("config.json").try_exists()?;
        let c = if existed {
            s.config()?
        } else {
            let owners = git_inspector::detect_default_owners();
            let c = store::defaults_with_owners(&s.home, owners);
            s.save(&c)?;
            c
        };
        let present = s.key(&c.ai)?.is_some();
        Ok(store::view(c, present))
    })
    .await
}
#[tauri::command]
pub async fn save_config(mut config: AppConfig) -> Reply<AppConfig<AiConfigView>> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        config.my_git_owners = git_inspector::normalize_owners(&config.my_git_owners)?;
        store::validate(&config)?;
        let prev_owners = s.config().ok().map(|c| c.my_git_owners).unwrap_or_default();
        let present = s.key(&config.ai)?.is_some();
        s.save(&config)?;
        if prev_owners != config.my_git_owners {
            let mut report = s.cache()?;
            if !report.projects.is_empty() {
                scanner::reclassify(&mut report, &config.my_git_owners);
                s.update(&report)?;
            }
        }
        Ok(store::view(config, present))
    })
    .await
}
#[tauri::command]
pub async fn set_api_key(api_key: String) -> Reply<()> {
    let _guard = WRITER.lock().await;
    work(move |s| s.set_key(&s.config()?.ai, Some(api_key))).await
}
#[tauri::command]
pub async fn clear_api_key() -> Reply<()> {
    let _guard = WRITER.lock().await;
    work(|s| s.set_key(&s.config()?.ai, None)).await
}
#[tauri::command]
pub async fn scan_projects(app: AppHandle) -> Reply<ScanReport> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        let ide_index = ide_links::IdeIndex::collect(&s.home);
        let report = scanner::scan_with_ide_index(&s.config()?, &s.cache()?, &ide_index, |event| {
            let _ = app.emit("scan-progress", event);
        });
        s.update(&report)?;
        Ok(report)
    })
    .await
}
#[tauri::command]
pub async fn get_inventory() -> Reply<ScanReport> {
    work(|s| s.cache()).await
}
#[tauri::command]
pub async fn list_ollama_models() -> Reply<Vec<String>> {
    ai::ollama().await.map_err(error)
}
#[tauri::command]
pub async fn test_ai_connection() -> Reply<bool> {
    let (ai, key) = work(|s| {
        let ai = s.config()?.ai;
        let key = s.key(&ai)?;
        Ok((ai, key))
    })
    .await?;
    ai::test(&ai, key.as_deref()).await.map_err(error)
}

pub(crate) fn set_category(
    s: &Store,
    project_id: &str,
    category: Category,
) -> Result<ProjectRecord> {
    patch_one(
        s,
        project_id,
        MetaPatch {
            category: Some(category),
            ..Default::default()
        },
    )
}
fn apply_category(p: &mut ProjectRecord, category: Category) {
    if let Some(ai) = &mut p.ai {
        ai.category = category;
    } else {
        p.ai = Some(AiAssessment {
            features: Vec::new(),
            summary: String::new(),
            category,
            recommended_action: Recommendation::Keep,
            reason: "Manual category".into(),
            confidence: 1.0,
            analyzed_at: now(),
            provider: "manual".into(),
            locale: None,
        });
    }
}

fn normalized_tags(input: &[String]) -> Result<Vec<String>> {
    let mut tags = vec![];
    for value in input {
        let tag = value.trim();
        ensure!(
            tag.chars().count() <= 32,
            "{}",
            i18n_err::msg("cmd.tagTooLong", "Tags cannot exceed 32 characters")
        );
        if !tag.is_empty() && !tags.iter().any(|t| t == tag) {
            tags.push(tag.to_owned());
        }
    }
    Ok(tags)
}

pub(crate) fn patch_many(
    s: &Store,
    ids: &[String],
    patch: MetaPatch,
) -> Result<Vec<ProjectRecord>> {
    ensure!(
        !ids.is_empty(),
        "{}",
        i18n_err::msg("cmd.noProjectsSelected", "No projects selected")
    );
    ensure!(
        patch.rating.unwrap_or(0) <= 5,
        "{}",
        i18n_err::msg("cmd.invalidRating", "Rating must be between 0 and 5")
    );
    ensure!(
        patch.note.as_deref().unwrap_or("").chars().count() <= 4000,
        "{}",
        i18n_err::msg("cmd.noteTooLong", "Notes can be at most 4,000 characters")
    );
    let replacement = patch.tags.as_deref().map(normalized_tags).transpose()?;
    let add = normalized_tags(patch.add_tags.as_deref().unwrap_or_default())?;
    let remove = normalized_tags(patch.remove_tags.as_deref().unwrap_or_default())?;
    let mut report = s.cache()?;
    let owners = s.config().map(|c| c.my_git_owners).unwrap_or_default();
    let mut changed = vec![];
    let mut seen = std::collections::HashSet::new();
    for id in ids.iter().filter(|id| seen.insert(*id)) {
        let p = report
            .projects
            .iter_mut()
            .find(|p| &p.id == id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.projectNotInCache",
                    "Project is not in the cache; refresh first"
                ))
            })?;
        if let Some(tags) = &replacement {
            p.meta.tags.clone_from(tags);
        }
        for tag in &add {
            if !p.meta.tags.contains(tag) {
                p.meta.tags.push(tag.clone())
            }
        }
        p.meta.tags.retain(|t| !remove.contains(t));
        ensure!(
            p.meta.tags.len() <= 30,
            "{}",
            i18n_err::msg("cmd.tooManyTags", "Each project can have at most 30 tags")
        );
        if let Some(note) = &patch.note {
            p.meta.note.clone_from(note)
        }
        if let Some(rating) = patch.rating {
            p.meta.rating = rating
        }
        if let Some(origin_override) = patch.origin_override {
            p.meta.origin_override = origin_override;
            let (origin, reason) =
                git_inspector::classify_origin(&p.git, &owners, p.meta.origin_override);
            p.repo_origin = origin;
            p.origin_reason = reason;
        }
        if let Some(category) = patch.category {
            apply_category(p, category)
        }
        changed.push(p.clone());
    }
    // No disk writes until every project passes validation.
    s.update(&report)?;
    Ok(changed)
}
pub(crate) fn patch_one(s: &Store, id: &str, patch: MetaPatch) -> Result<ProjectRecord> {
    patch_many(s, &[id.to_owned()], patch)?
        .pop()
        .ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg(
                "cmd.projectNotInCache",
                "Project is not in the cache; refresh first"
            ))
        })
}
#[tauri::command]
pub async fn update_project_meta(project_id: String, patch: MetaPatch) -> Reply<ProjectRecord> {
    let _guard = WRITER.lock().await;
    work(move |s| patch_one(&s, &project_id, patch)).await
}
#[tauri::command]
pub async fn batch_update_project_meta(
    project_ids: Vec<String>,
    patch: MetaPatch,
) -> Reply<Vec<ProjectRecord>> {
    let _guard = WRITER.lock().await;
    work(move |s| patch_many(&s, &project_ids, patch)).await
}
pub(crate) fn readme(s: &Store, id: &str) -> Result<String> {
    let p = s
        .cache()?
        .projects
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| {
            anyhow::anyhow!(i18n_err::msg(
                "cmd.projectNotInCache",
                "Project is not in the cache; refresh first"
            ))
        })?;
    ensure!(
        platform::canonicalize_clean(&p.path)? == platform::strip_verbatim_prefix(&p.path),
        "{}",
        i18n_err::msg("cmd.projectPathChanged", "Project path changed; scan again")
    );
    let mut names = vec![];
    for entry in std::fs::read_dir(&p.path)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.to_ascii_lowercase().starts_with("readme") && entry.file_type()?.is_file() {
            names.push(name)
        }
    }
    names.sort_by_key(|name| (!name.eq_ignore_ascii_case("README.md"), name.to_lowercase()));
    Ok(names
        .iter()
        .find_map(|name| scanner::metadata_text(&p.path, name, 24_000))
        .map(|text| text.chars().take(6000).collect())
        .unwrap_or_default())
}
#[tauri::command]
pub async fn get_project_readme(project_id: String) -> Reply<String> {
    work(move |s| readme(&s, &project_id)).await
}

#[tauri::command]
pub async fn set_project_category(project_id: String, category: Category) -> Reply<ProjectRecord> {
    let _guard = WRITER.lock().await;
    work(move |s| set_category(&s, &project_id, category)).await
}

fn resolved_locale(locale: Option<&str>, config: &AppConfig) -> &'static str {
    normalize_locale(locale).unwrap_or_else(|| config.locale.resolved())
}

async fn analyze(ids: Vec<String>, locale: Option<String>) -> Result<Vec<ProjectRecord>> {
    let _guard = WRITER.lock().await;
    let s = Store::local()?;
    let mut report = s.cache()?;
    let c = s.config()?;
    let lang = resolved_locale(locale.as_deref(), &c);
    let key = s.key(&c.ai)?;
    let mut result = vec![];
    for project_id in ids {
        let p = report
            .projects
            .iter_mut()
            .find(|p| p.id == project_id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.projectNotInCache",
                    "Project is not in the cache; refresh first"
                ))
            })?;
        p.ai = Some(ai::analyze(&c.ai, key.as_deref(), p, lang).await?);
        result.push(p.clone());
        s.update(&report)?;
    }
    Ok(result)
}
#[tauri::command]
pub async fn analyze_project(
    project_id: String,
    locale: Option<String>,
) -> Reply<ProjectRecord> {
    analyze(vec![project_id], locale)
        .await
        .map_err(error)?
        .pop()
        .ok_or_else(|| i18n_err::msg("cmd.projectNotFound", "Project not found"))
}
#[tauri::command]
pub async fn analyze_projects(
    project_ids: Vec<String>,
    locale: Option<String>,
) -> Reply<Vec<ProjectRecord>> {
    analyze(project_ids, locale).await.map_err(error)
}
#[tauri::command]
pub async fn export_ai_briefs(path: PathBuf, project_ids: Option<Vec<String>>) -> Reply<usize> {
    work(move |s| {
        ensure!(
            path.is_absolute()
                && !path
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
                && path.extension().is_some_and(|s| s == "json")
                && !path.try_exists()?,
            "{}",
            i18n_err::msg("cmd.invalidExportPath", "Choose a new .json file")
        );
        let lang = s.config()?.locale.resolved();
        let rows = s
            .cache()?
            .projects
            .iter()
            .filter(|p| project_ids.as_ref().is_none_or(|ids| ids.contains(&p.id)))
            .map(|p| ai::brief_for_locale(p, lang))
            .collect::<Result<Vec<_>>>()?;
        let mut file = std::fs::File::create_new(path)?;
        serde_json::to_writer_pretty(&mut file, &rows)?;
        Ok(rows.len())
    })
    .await
}
#[tauri::command]
pub async fn import_ai_results(path: PathBuf) -> Reply<Vec<ProjectRecord>> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        let mut report = s.cache()?;
        let changed = ai::import(&mut report, &path)?;
        s.update(&report)?;
        Ok(changed)
    })
    .await
}
#[tauri::command]
pub async fn preview_actions(actions: Vec<PlannedAction>) -> Reply<ExecutionReport> {
    execute_actions(actions, true).await
}
#[tauri::command]
pub async fn execute_actions(actions: Vec<PlannedAction>, dry_run: bool) -> Reply<ExecutionReport> {
    let _guard = WRITER.lock().await;
    work(move |s| executor::execute(&s, &actions, dry_run)).await
}
#[tauri::command]
pub async fn get_action_logs() -> Reply<Vec<ActionLogEntry>> {
    let _guard = WRITER.lock().await;
    work(|s| s.logs()).await
}
#[tauri::command]
pub async fn undo_move(log_id: String) -> Reply<ActionLogEntry> {
    let _guard = WRITER.lock().await;
    work(move |s| executor::undo(&s, &log_id)).await
}
#[tauri::command]
pub async fn export_index_md() -> Reply<PathBuf> {
    let _guard = WRITER.lock().await;
    work(|s| executor::index(&s)).await
}

#[tauri::command]
pub async fn detect_git_owners() -> Reply<Vec<String>> {
    tauri::async_runtime::spawn_blocking(git_inspector::detect_default_owners)
        .await
        .map_err(error)
}

#[tauri::command]
pub async fn verify_github_forks() -> Reply<Vec<ProjectRecord>> {
    let _guard = WRITER.lock().await;
    work(|s| {
        let config = s.config()?;
        let mut report = s.cache()?;
        let mut unique: Vec<(String, String)> = vec![];
        let mut index_by_project: Vec<(usize, usize)> = vec![];
        for (pi, p) in report.projects.iter().enumerate() {
            let Some(norm) = p.git.normalized_remote.as_deref() else {
                continue;
            };
            let Some(pair) = git_inspector::extract_github_repo(norm) else {
                continue;
            };
            let ri = if let Some(existing) = unique.iter().position(|x| {
                x.0.eq_ignore_ascii_case(&pair.0) && x.1.eq_ignore_ascii_case(&pair.1)
            }) {
                existing
            } else {
                unique.push(pair);
                unique.len() - 1
            };
            index_by_project.push((pi, ri));
        }
        if unique.is_empty() {
            return Ok(vec![]);
        }
        let fetched = git_inspector::query_github_forks(&unique)?;
        let mut changed = vec![];
        for (pi, ri) in index_by_project {
            if let Some(Some(info)) = fetched.get(ri) {
                let p = &mut report.projects[pi];
                p.git.github_fork = Some(info.is_fork);
                p.git.github_parent.clone_from(&info.parent_nwo);
                if let Some(login) = &info.owner_login {
                    if !login.trim().is_empty() {
                        p.git.remote_owner = Some(login.clone());
                    }
                }
                if p.git.upstream_url.is_none() {
                    if let Some(url) = &info.parent_url {
                        p.git.upstream_url = Some(git_inspector::sanitized(url));
                    }
                }
                let (origin, reason) = git_inspector::classify_origin(
                    &p.git,
                    &config.my_git_owners,
                    p.meta.origin_override,
                );
                p.repo_origin = origin;
                p.origin_reason = reason;
                changed.push(p.clone());
            }
        }
        if !changed.is_empty() {
            s.update(&report)?;
        }
        Ok(changed)
    })
    .await
}

#[cfg(windows)]
fn find_windows_jetbrains_exe(
    roots: &[PathBuf],
    prefixes: &[&str],
    exclude: Option<&str>,
    exe_name: &str,
) -> Option<PathBuf> {
    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        let mut dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                    return false;
                };
                if exclude.is_some_and(|ex| name.to_ascii_lowercase().contains(&ex.to_ascii_lowercase())) {
                    return false;
                }
                prefixes
                    .iter()
                    .any(|pre| name.to_ascii_lowercase().starts_with(&pre.to_ascii_lowercase()))
            })
            .collect();
        dirs.sort();
        dirs.reverse();
        for dir in dirs {
            let candidate = dir.join("bin").join(exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[tauri::command]
pub fn detect_ides() -> Reply<Vec<IdeInfo>> {
    #[cfg(target_os = "macos")]
    {
        let s = Store::local().map_err(error)?;
        let mut result = vec![];
        for name in [
            "IntelliJ IDEA",
            "IntelliJ IDEA CE",
            "WebStorm",
            "PyCharm",
            "PyCharm CE",
            "GoLand",
            "Visual Studio Code",
            "Cursor",
            "RustRover",
            "CLion",
            "Rider",
            "Android Studio",
            "Xcode",
        ] {
            for root in [
                PathBuf::from("/Applications"),
                s.home.join("Applications"),
                s.home.join("Applications/JetBrains Toolbox"),
            ] {
                let path = root.join(format!("{name}.app"));
                if path.is_dir() {
                    result.push(IdeInfo {
                        name: name.into(),
                        path,
                    });
                    break;
                }
            }
        }
        Ok(result)
    }
    #[cfg(windows)]
    {
        let s = Store::local().map_err(error)?;
        let local_app_data = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| s.home.join("AppData").join("Local"));
        let local_programs = local_app_data.join("Programs");
        let prog_files = std::env::var_os("ProgramFiles")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
        let prog_files_x86 = std::env::var_os("ProgramFiles(x86)")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files (x86)"));

        let mut result = Vec::new();
        let mut push_first = |name: &str, candidates: &[PathBuf]| {
            if let Some(found) = candidates.iter().find(|p| p.is_file()) {
                result.push(IdeInfo {
                    name: name.into(),
                    path: found.clone(),
                });
            }
        };

        let jb_roots = [local_programs.clone(), prog_files.join("JetBrains")];
        for (name, prefixes, exclude, exe) in [
            (
                "IntelliJ IDEA",
                &["IntelliJ IDEA Ultimate", "IntelliJ IDEA"][..],
                Some("Community"),
                "idea64.exe",
            ),
            (
                "IntelliJ IDEA CE",
                &["IntelliJ IDEA Community"][..],
                None,
                "idea64.exe",
            ),
            ("WebStorm", &["WebStorm"][..], None, "webstorm64.exe"),
            (
                "PyCharm",
                &["PyCharm Professional", "PyCharm"][..],
                Some("Community"),
                "pycharm64.exe",
            ),
            (
                "PyCharm CE",
                &["PyCharm Community"][..],
                None,
                "pycharm64.exe",
            ),
            ("GoLand", &["GoLand"][..], None, "goland64.exe"),
            ("RustRover", &["RustRover"][..], None, "rustrover64.exe"),
            ("CLion", &["CLion"][..], None, "clion64.exe"),
            (
                "Rider",
                &["JetBrains Rider", "Rider"][..],
                None,
                "rider64.exe",
            ),
        ] {
            if let Some(path) = find_windows_jetbrains_exe(&jb_roots, prefixes, exclude, exe) {
                result.push(IdeInfo {
                    name: name.into(),
                    path,
                });
            }
        }

        push_first(
            "Visual Studio Code",
            &[
                local_programs.join(r"Microsoft VS Code\Code.exe"),
                prog_files.join(r"Microsoft VS Code\Code.exe"),
                prog_files_x86.join(r"Microsoft VS Code\Code.exe"),
            ],
        );
        push_first(
            "Cursor",
            &[
                local_programs.join(r"cursor\Cursor.exe"),
                local_programs.join(r"Cursor\Cursor.exe"),
                prog_files.join(r"Cursor\Cursor.exe"),
            ],
        );
        push_first(
            "Windsurf",
            &[
                local_programs.join(r"Windsurf\Windsurf.exe"),
                prog_files.join(r"Windsurf\Windsurf.exe"),
            ],
        );
        push_first(
            "Trae",
            &[
                local_programs.join(r"Trae\Trae.exe"),
                local_programs.join(r"Trae CN\Trae CN.exe"),
                prog_files.join(r"Trae\Trae.exe"),
            ],
        );
        push_first(
            "Orca",
            &[
                local_programs.join(r"Orca\Orca.exe"),
                local_app_data.join(r"Orca\Orca.exe"),
                prog_files.join(r"Orca\Orca.exe"),
            ],
        );

        if let Some(studio) = [
            prog_files.join(r"Android\Android Studio\bin\studio64.exe"),
            local_programs.join(r"Android Studio\bin\studio64.exe"),
        ]
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| find_windows_jetbrains_exe(&jb_roots, &["Android Studio"], None, "studio64.exe"))
        {
            result.push(IdeInfo {
                name: "Android Studio".into(),
                path: studio,
            });
        }

        Ok(result)
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        Ok(vec![])
    }
}

#[cfg(target_os = "macos")]
fn open(args: &[&str], path: PathBuf) -> Reply<()> {
    let dir = path.canonicalize().map_err(error)?;
    if !dir.is_dir() && !(args == ["-R"] && dir.is_file()) {
        return Err(i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"));
    }
    if !Command::new("/usr/bin/open")
        .args(args)
        .arg(dir)
        .status()
        .map_err(error)?
        .success()
    {
        return Err(i18n_err::msg("cmd.macosOpenFailed", "Failed to open with macOS"));
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_in_finder(path: PathBuf) -> Reply<()> {
    #[cfg(target_os = "macos")]
    {
        open(&["-R"], path)
    }
    #[cfg(windows)]
    {
        let target = platform::canonicalize_clean(&path).map_err(error)?;
        if !target.is_dir() && !target.is_file() {
            return Err(i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"));
        }
        Command::new("explorer.exe")
            .arg(format!("/select,{}", target.to_string_lossy()))
            .spawn()
            .map_err(error)?;
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        let target = platform::canonicalize_clean(&path).map_err(error)?;
        let dir = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .map(PathBuf::from)
                .ok_or_else(|| i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"))?
        };
        Command::new("xdg-open").arg(dir).spawn().map_err(error)?;
        Ok(())
    }
}

#[tauri::command]
pub fn open_in_terminal(path: PathBuf) -> Reply<()> {
    #[cfg(target_os = "macos")]
    {
        open(&["-a", "Terminal"], path)
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        let dir = platform::canonicalize_clean(&path).map_err(error)?;
        if !dir.is_dir() {
            return Err(i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"));
        }
        if let Some(wt) = platform::find_in_path("wt.exe") {
            Command::new(wt).arg("-d").arg(&dir).spawn().map_err(error)?;
            return Ok(());
        }
        if Command::new("powershell.exe")
            .current_dir(&dir)
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .is_err()
        {
            Command::new("cmd.exe")
                .current_dir(&dir)
                .creation_flags(CREATE_NEW_CONSOLE)
                .spawn()
                .map_err(error)?;
        }
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        let dir = platform::canonicalize_clean(&path).map_err(error)?;
        if !dir.is_dir() {
            return Err(i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"));
        }
        Command::new("x-terminal-emulator")
            .current_dir(&dir)
            .spawn()
            .map_err(error)?;
        Ok(())
    }
}

#[tauri::command]
pub fn open_in_ide(path: PathBuf, ide: String) -> Reply<()> {
    #[cfg(target_os = "macos")]
    {
        let app = detect_ides()?
            .into_iter()
            .find(|i| i.name == ide)
            .ok_or_else(|| i18n_err::msg("cmd.ideNotFound", "IDE not detected"))?;
        let app_path = app
            .path
            .to_str()
            .ok_or_else(|| i18n_err::msg("cmd.invalidIdePath", "Invalid IDE path"))?;
        open(&["-a", app_path], path)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let dir = platform::canonicalize_clean(&path).map_err(error)?;
        if !dir.is_dir() {
            return Err(i18n_err::msg("cmd.chooseProjectDir", "Choose a project folder"));
        }
        let app = detect_ides()?
            .into_iter()
            .find(|i| i.name == ide)
            .ok_or_else(|| i18n_err::msg("cmd.ideNotFound", "IDE not detected"))?;
        Command::new(&app.path)
            .arg(&dir)
            .spawn()
            .map_err(error)?;
        Ok(())
    }
}

#[tauri::command]
pub fn open_privacy_settings() -> Reply<()> {
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")
            .status()
            .map_err(error)?;
        if !status.success() {
            return Err(i18n_err::msg(
                "cmd.privacyOpenFailed",
                "Unable to open Privacy Settings",
            ));
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("rundll32.exe");
        platform::configure_bg_command(&mut cmd);
        let status = cmd
            .args(["url.dll,FileProtocolHandler", "ms-settings:privacy"])
            .status()
            .map_err(error)?;
        if !status.success() {
            return Err(i18n_err::msg(
                "cmd.privacyOpenFailed",
                "Unable to open Privacy Settings",
            ));
        }
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        Err(i18n_err::msg(
            "cmd.privacyOpenFailed",
            "Unable to open Privacy Settings",
        ))
    }
}

// ---------- Phase 10: GitHub Cloud Repo Asset Library ----------

fn apply_ai_category(ai_slot: &mut Option<AiAssessment>, category: Category) {
    if let Some(ai) = ai_slot {
        ai.category = category;
    } else {
        *ai_slot = Some(AiAssessment {
            features: Vec::new(),
            summary: String::new(),
            category,
            recommended_action: Recommendation::Keep,
            reason: "Manual category".into(),
            confidence: 1.0,
            analyzed_at: now(),
            provider: "manual".into(),
            locale: None,
        });
    }
}

pub(crate) fn patch_github_many(
    s: &Store,
    ids: &[String],
    patch: MetaPatch,
) -> Result<Vec<GithubRepoRecord>> {
    ensure!(
        !ids.is_empty(),
        "{}",
        i18n_err::msg("cmd.noReposSelected", "No repositories selected")
    );
    ensure!(
        patch.rating.unwrap_or(0) <= 5,
        "{}",
        i18n_err::msg("cmd.invalidRating", "Rating must be between 0 and 5")
    );
    ensure!(
        patch.note.as_deref().unwrap_or("").chars().count() <= 4000,
        "{}",
        i18n_err::msg("cmd.noteTooLong", "Notes can be at most 4,000 characters")
    );
    let replacement = patch.tags.as_deref().map(normalized_tags).transpose()?;
    let add = normalized_tags(patch.add_tags.as_deref().unwrap_or_default())?;
    let remove = normalized_tags(patch.remove_tags.as_deref().unwrap_or_default())?;
    let mut inv = s.github_cache()?;
    let mut changed = vec![];
    let mut seen = std::collections::HashSet::new();
    for id in ids.iter().filter(|id| seen.insert(*id)) {
        let r = inv
            .repos
            .iter_mut()
            .find(|r| &r.id == id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCacheSync",
                    "Repository is not in the cache; sync GitHub first"
                ))
            })?;
        if let Some(tags) = &replacement {
            r.meta.tags.clone_from(tags);
        }
        for tag in &add {
            if !r.meta.tags.contains(tag) {
                r.meta.tags.push(tag.clone());
            }
        }
        r.meta.tags.retain(|t| !remove.contains(t));
        ensure!(
            r.meta.tags.len() <= 30,
            "{}",
            i18n_err::msg("cmd.tooManyRepoTags", "Each repository can have at most 30 tags")
        );
        if let Some(note) = &patch.note {
            r.meta.note.clone_from(note);
        }
        if let Some(rating) = patch.rating {
            r.meta.rating = rating;
        }
        if let Some(category) = patch.category {
            apply_ai_category(&mut r.ai, category);
        }
        changed.push(r.clone());
    }
    s.save_github_cache(&inv)?;
    Ok(changed)
}

#[tauri::command]
pub async fn get_github_inventory() -> Reply<GithubInventory> {
    work(|s| {
        let mut inv = s.github_cache()?;
        github_repos::refresh_local_links(&s, &mut inv);
        Ok(inv)
    })
    .await
}

#[tauri::command]
pub async fn sync_github_repos() -> Reply<GithubInventory> {
    let _guard = WRITER.lock().await;
    work(|s| github_repos::sync_repos(&s)).await
}

#[tauri::command]
pub async fn get_github_readme(name_with_owner: String) -> Reply<String> {
    tauri::async_runtime::spawn_blocking(move || github_repos::fetch_readme(&name_with_owner))
        .await
        .map_err(error)?
        .map_err(error)
}

#[tauri::command]
pub async fn update_github_repo_meta(repo_id: String, patch: MetaPatch) -> Reply<GithubRepoRecord> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        patch_github_many(&s, &[repo_id], patch)?
            .pop()
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCache",
                    "Repository is not in the cache"
                ))
            })
    })
    .await
}

#[tauri::command]
pub async fn batch_update_github_repo_meta(
    repo_ids: Vec<String>,
    patch: MetaPatch,
) -> Reply<Vec<GithubRepoRecord>> {
    let _guard = WRITER.lock().await;
    work(move |s| patch_github_many(&s, &repo_ids, patch)).await
}

async fn analyze_github(ids: Vec<String>, locale: Option<String>) -> Result<Vec<GithubRepoRecord>> {
    let _guard = WRITER.lock().await;
    let s = Store::local()?;
    let mut inv = s.github_cache()?;
    github_repos::refresh_local_links(&s, &mut inv);
    let c = s.config()?;
    let lang = resolved_locale(locale.as_deref(), &c);
    let key = s.key(&c.ai)?;
    let mut result = vec![];
    for repo_id in ids {
        let idx = inv
            .repos
            .iter()
            .position(|r| r.id == repo_id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCacheSync",
                    "Repository is not in the cache; sync GitHub first"
                ))
            })?;
        let nwo = inv.repos[idx].name_with_owner.clone();
        let readme = tauri::async_runtime::spawn_blocking(move || github_repos::fetch_readme(&nwo))
            .await??;
        let assessment = github_repos::analyze_repo(
            &c.ai,
            key.as_deref(),
            &inv.repos[idx],
            &readme,
            lang,
        )
        .await?;
        inv.repos[idx].ai = Some(assessment);
        result.push(inv.repos[idx].clone());
        s.save_github_cache(&inv)?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn analyze_github_repo(
    repo_id: String,
    locale: Option<String>,
) -> Reply<GithubRepoRecord> {
    analyze_github(vec![repo_id], locale)
        .await
        .map_err(error)?
        .pop()
        .ok_or_else(|| i18n_err::msg("cmd.repoNotFound", "Repository not found"))
}

#[tauri::command]
pub async fn analyze_github_repos(
    repo_ids: Vec<String>,
    locale: Option<String>,
) -> Reply<Vec<GithubRepoRecord>> {
    analyze_github(repo_ids, locale).await.map_err(error)
}

#[tauri::command]
pub async fn set_github_repo_archived(repo_id: String, archived: bool) -> Reply<GithubRepoRecord> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        let mut inv = s.github_cache()?;
        let r = inv
            .repos
            .iter_mut()
            .find(|r| r.id == repo_id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCacheSync",
                    "Repository is not in the cache; sync GitHub first"
                ))
            })?;
        github_repos::set_archived(&r.name_with_owner, archived)?;
        r.is_archived = archived;
        let updated = r.clone();
        s.save_github_cache(&inv)?;
        Ok(updated)
    })
    .await
}

#[tauri::command]
pub async fn set_github_repo_visibility(
    repo_id: String,
    is_private: bool,
) -> Reply<GithubRepoRecord> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        let mut inv = s.github_cache()?;
        let r = inv
            .repos
            .iter_mut()
            .find(|r| r.id == repo_id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCacheSync",
                    "Repository is not in the cache; sync GitHub first"
                ))
            })?;
        github_repos::set_visibility(&r.name_with_owner, is_private)?;
        r.is_private = is_private;
        let updated = r.clone();
        s.save_github_cache(&inv)?;
        Ok(updated)
    })
    .await
}

#[tauri::command]
pub async fn clone_github_repo(repo_id: String, category: Category) -> Reply<PathBuf> {
    let _guard = WRITER.lock().await;
    work(move |s| {
        let inv = s.github_cache()?;
        let r = inv
            .repos
            .iter()
            .find(|r| r.id == repo_id)
            .ok_or_else(|| {
                anyhow::anyhow!(i18n_err::msg(
                    "cmd.repoNotInCacheSync",
                    "Repository is not in the cache; sync GitHub first"
                ))
            })?;
        github_repos::clone_repo(&s, &r.name_with_owner, category)
    })
    .await
}

#[tauri::command]
pub async fn inspect_github_sync_diff(
    repo_id: String,
    project_id: String,
    fetch: Option<bool>,
) -> Reply<GithubSyncDiff> {
    work(move |s| {
        github_repos::inspect_sync_diff(&s, &repo_id, &project_id, fetch.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn push_github_repo(repo_id: String, project_id: String) -> Reply<PushResult> {
    let _guard = WRITER.lock().await;
    work(move |s| github_repos::push_github_repo(&s, &repo_id, &project_id)).await
}

#[tauri::command]
pub async fn check_github_delete_scope() -> Reply<bool> {
    tauri::async_runtime::spawn_blocking(github_repos::check_delete_repo_scope)
        .await
        .map_err(error)?
        .map_err(error)
}

#[tauri::command]
pub async fn delete_github_repo(repo_id: String, confirm_nwo: String) -> Reply<ActionLogEntry> {
    let _guard = WRITER.lock().await;
    work(move |s| github_repos::delete_repo(&s, &repo_id, &confirm_nwo)).await
}

#[tauri::command]
pub fn open_external_url(url: String) -> Reply<()> {
    let parsed = reqwest::Url::parse(&url)
        .map_err(|_| i18n_err::msg("cmd.invalidUrl", "Invalid link URL"))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(i18n_err::msg(
            "cmd.urlSchemeNotAllowed",
            "Only http:// or https:// links are allowed",
        ));
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg(parsed.as_str())
            .status()
            .map_err(error)?;
        if !status.success() {
            return Err(i18n_err::msg("cmd.browserOpenFailed", "Failed to open browser"));
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("rundll32.exe");
        platform::configure_bg_command(&mut cmd);
        let status = cmd
            .args(["url.dll,FileProtocolHandler", parsed.as_str()])
            .status()
            .map_err(error)?;
        if !status.success() {
            return Err(i18n_err::msg("cmd.browserOpenFailed", "Failed to open browser"));
        }
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        let status = Command::new("xdg-open")
            .arg(parsed.as_str())
            .status()
            .map_err(error)?;
        if !status.success() {
            return Err(i18n_err::msg("cmd.browserOpenFailed", "Failed to open browser"));
        }
        Ok(())
    }
}
