use crate::{
    ai_analyzer as ai, executor, git_inspector, ide_links,
    models::*,
    scanner,
    store::{self, Store},
};
use anyhow::{ensure, Context, Result};
use std::{path::PathBuf, process::Command};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

type Reply<T> = std::result::Result<T, String>;
// Serialize cache/config mutations, including the full read-modify-write cycle.
static WRITER: Mutex<()> = Mutex::const_new(());
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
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
            summary: String::new(),
            category,
            recommended_action: Recommendation::Keep,
            reason: "手动分类".into(),
            confidence: 1.0,
            analyzed_at: now(),
            provider: "manual".into(),
        });
    }
}

fn normalized_tags(input: &[String]) -> Result<Vec<String>> {
    let mut tags = vec![];
    for value in input {
        let tag = value.trim();
        ensure!(tag.chars().count() <= 32, "标签不能超过 32 个字符");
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
    ensure!(!ids.is_empty(), "未选择项目");
    ensure!(patch.rating.unwrap_or(0) <= 5, "评分须在 0 到 5 之间");
    ensure!(
        patch.note.as_deref().unwrap_or("").chars().count() <= 4000,
        "备注最多 4000 个字符"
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
            .context("项目不在缓存中，请刷新")?;
        if let Some(tags) = &replacement {
            p.meta.tags.clone_from(tags);
        }
        for tag in &add {
            if !p.meta.tags.contains(tag) {
                p.meta.tags.push(tag.clone())
            }
        }
        p.meta.tags.retain(|t| !remove.contains(t));
        ensure!(p.meta.tags.len() <= 30, "每个项目最多 30 个标签");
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
        .context("项目不在缓存中")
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
        .context("项目不在缓存中")?;
    ensure!(
        p.path.canonicalize()? == p.path,
        "项目路径已变化，请重新扫描"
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

async fn analyze(ids: Vec<String>) -> Result<Vec<ProjectRecord>> {
    let _guard = WRITER.lock().await;
    let s = Store::local()?;
    let mut report = s.cache()?;
    let c = s.config()?;
    let key = s.key(&c.ai)?;
    let mut result = vec![];
    for project_id in ids {
        let p = report
            .projects
            .iter_mut()
            .find(|p| p.id == project_id)
            .context("项目不在缓存中")?;
        p.ai = Some(ai::analyze(&c.ai, key.as_deref(), p).await?);
        result.push(p.clone());
        s.update(&report)?;
    }
    Ok(result)
}
#[tauri::command]
pub async fn analyze_project(project_id: String) -> Reply<ProjectRecord> {
    analyze(vec![project_id])
        .await
        .map_err(error)?
        .pop()
        .ok_or_else(|| "项目不存在".into())
}
#[tauri::command]
pub async fn analyze_projects(project_ids: Vec<String>) -> Reply<Vec<ProjectRecord>> {
    analyze(project_ids).await.map_err(error)
}
#[tauri::command]
pub async fn export_ai_briefs(path: PathBuf, project_ids: Option<Vec<String>>) -> Reply<usize> {
    work(move |s| {
        ensure!(
            path.is_absolute()
                && path.extension().is_some_and(|s| s == "json")
                && !path.try_exists()?,
            "请选择新的 .json 文件"
        );
        let rows = s
            .cache()?
            .projects
            .iter()
            .filter(|p| project_ids.as_ref().is_none_or(|ids| ids.contains(&p.id)))
            .map(ai::brief)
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

#[tauri::command]
pub fn detect_ides() -> Reply<Vec<IdeInfo>> {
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
fn open(args: &[&str], path: PathBuf) -> Reply<()> {
    let dir = path.canonicalize().map_err(error)?;
    if !dir.is_dir() && !(args == ["-R"] && dir.is_file()) {
        return Err("请选择项目目录".into());
    }
    if !Command::new("/usr/bin/open")
        .args(args)
        .arg(dir)
        .status()
        .map_err(error)?
        .success()
    {
        return Err("macOS 打开失败".into());
    }
    Ok(())
}
#[tauri::command]
pub fn reveal_in_finder(path: PathBuf) -> Reply<()> {
    open(&["-R"], path)
}
#[tauri::command]
pub fn open_in_terminal(path: PathBuf) -> Reply<()> {
    open(&["-a", "Terminal"], path)
}
#[tauri::command]
pub fn open_in_ide(path: PathBuf, ide: String) -> Reply<()> {
    let app = detect_ides()?
        .into_iter()
        .find(|i| i.name == ide)
        .ok_or("未检测到该 IDE")?;
    open(&["-a", app.path.to_str().ok_or("IDE 路径无效")?], path)
}
#[tauri::command]
pub fn open_privacy_settings() -> Reply<()> {
    let status = Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")
        .status()
        .map_err(error)?;
    if !status.success() {
        return Err("无法打开隐私设置".into());
    }
    Ok(())
}
