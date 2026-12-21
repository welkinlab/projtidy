use crate::{ai_analyzer as ai, git_inspector, models::*, scanner, store::Store};
use anyhow::{anyhow, bail, ensure, Context, Result};
use chrono::DateTime;
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    io::Read,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
use wait_timeout::ChildExt;

const GH_REPO_FIELDS: &str = "id,name,nameWithOwner,description,url,sshUrl,isPrivate,isFork,isArchived,isTemplate,pushedAt,updatedAt,createdAt,diskUsage,stargazerCount,forkCount,primaryLanguage,repositoryTopics,parent,defaultBranchRef,homepageUrl";
const GH_MISSING_MSG: &str =
    "未检测到 gh CLI，请先安装 GitHub CLI（brew install gh）并运行 gh auth login";
const GH_UNAUTH_MSG: &str = "gh CLI 尚未登录 GitHub，请在终端运行 gh auth login 后重试";

const CLOUD_AI_INSTRUCTION: &str = "依据 GitHub 仓库描述、Topics 和 README 中的业务证据分析。禁止复读仓库语言、技术栈或统计信息，不要仅凭默认 README 或模板标记推断空项目。";

fn is_valid_ident(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && !s.starts_with('-')
        && !s.contains("..")
        && s != "."
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub fn validate_nwo(nwo: &str) -> Result<(&str, &str)> {
    ensure!(!nwo.trim().is_empty(), "仓库名不能为空");
    let mut parts = nwo.split('/');
    let owner = parts.next().context("无效的 GitHub 仓库名")?;
    let repo = parts.next().context("无效的 GitHub 仓库名")?;
    ensure!(parts.next().is_none(), "无效的 GitHub 仓库名：{nwo}");
    ensure!(
        is_valid_ident(owner) && is_valid_ident(repo),
        "无效的 GitHub 仓库名：{nwo}"
    );
    Ok((owner, repo))
}

fn run_gh_raw(gh: &Path, args: &[&str], timeout: Duration) -> Result<(bool, String, String)> {
    let mut child = Command::new(gh)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| anyhow!(GH_MISSING_MSG))?;
    let mut out_pipe = child
        .stdout
        .take()
        .ok_or_else(|| anyhow!("无法读取 gh 标准输出"))?;
    let mut err_pipe = child
        .stderr
        .take()
        .ok_or_else(|| anyhow!("无法读取 gh 错误输出"))?;
    let out_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = out_pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let err_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = err_pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let Some(status) = child
        .wait_timeout(timeout)
        .map_err(|e| anyhow!("执行 gh 失败：{e}"))?
    else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("GitHub 命令执行超时，请检查网络连接后重试");
    };
    let stdout = out_reader.join().unwrap_or_default();
    let stderr = err_reader.join().unwrap_or_default();
    Ok((status.success(), stdout, stderr))
}

fn is_auth_error(stdout: &str, stderr: &str) -> bool {
    let lower = format!("{stdout}\n{stderr}").to_lowercase();
    lower.contains("auth login")
        || lower.contains("not logged")
        || lower.contains("bad credentials")
        || lower.contains("http 401")
        || lower.contains("401 unauthorized")
        || lower.contains("gh_token")
}

fn parse_rfc3339_ms(raw: Option<&str>) -> i64 {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(0)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawNamed {
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct RawOwner {
    #[serde(default)]
    login: String,
}

#[derive(Deserialize)]
struct RawParent {
    #[serde(default)]
    name: String,
    owner: Option<RawOwner>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawGhRepo {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    name_with_owner: String,
    description: Option<String>,
    #[serde(default)]
    url: String,
    #[serde(default)]
    ssh_url: String,
    homepage_url: Option<String>,
    #[serde(default)]
    is_private: bool,
    #[serde(default)]
    is_fork: bool,
    #[serde(default)]
    is_archived: bool,
    #[serde(default)]
    is_template: bool,
    parent: Option<RawParent>,
    primary_language: Option<RawNamed>,
    repository_topics: Option<Vec<RawNamed>>,
    default_branch_ref: Option<RawNamed>,
    #[serde(default)]
    disk_usage: u64,
    #[serde(default)]
    stargazer_count: u64,
    #[serde(default)]
    fork_count: u64,
    created_at: Option<String>,
    updated_at: Option<String>,
    pushed_at: Option<String>,
}

pub fn parse_gh_repos(raw_json: &str) -> Result<Vec<GithubRepoRecord>> {
    let rows: Vec<RawGhRepo> =
        serde_json::from_str(raw_json).context("解析 gh repo list JSON 失败")?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let parent_nwo = r.parent.and_then(|p| {
            let owner = p.owner.map(|o| o.login).unwrap_or_default();
            if !owner.trim().is_empty() && !p.name.trim().is_empty() {
                Some(format!("{}/{}", owner.trim(), p.name.trim()))
            } else {
                None
            }
        });
        let primary_language = r
            .primary_language
            .map(|l| l.name.trim().to_owned())
            .filter(|s| !s.is_empty());
        let topics = r
            .repository_topics
            .unwrap_or_default()
            .into_iter()
            .map(|t| t.name.trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect();
        let default_branch = r
            .default_branch_ref
            .map(|b| b.name.trim().to_owned())
            .filter(|s| !s.is_empty());
        let homepage_url = r
            .homepage_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let name_with_owner = if r.name_with_owner.trim().is_empty() {
            r.name.trim().to_owned()
        } else {
            r.name_with_owner.trim().to_owned()
        };
        out.push(GithubRepoRecord {
            id: if r.id.trim().is_empty() {
                name_with_owner.to_lowercase()
            } else {
                r.id.trim().to_owned()
            },
            name: r.name.trim().to_owned(),
            name_with_owner,
            description: r.description.unwrap_or_default().trim().to_owned(),
            url: r.url.trim().to_owned(),
            ssh_url: r.ssh_url.trim().to_owned(),
            homepage_url,
            is_private: r.is_private,
            is_fork: r.is_fork,
            is_archived: r.is_archived,
            is_template: r.is_template,
            parent_nwo,
            primary_language,
            topics,
            default_branch,
            disk_usage_bytes: r.disk_usage.saturating_mul(1024),
            stargazer_count: r.stargazer_count,
            fork_count: r.fork_count,
            created_at: parse_rfc3339_ms(r.created_at.as_deref()),
            updated_at: parse_rfc3339_ms(r.updated_at.as_deref()),
            pushed_at: parse_rfc3339_ms(r.pushed_at.as_deref()),
            local_project_ids: vec![],
            meta: ProjectMeta::default(),
            ai: None,
        });
    }
    Ok(out)
}

pub fn match_local_projects(
    repos: &mut [GithubRepoRecord],
    local_projects: &[ProjectRecord],
    my_owners: &[String],
) {
    let local_pairs: Vec<(&str, String, String)> = local_projects
        .iter()
        .filter_map(|p| {
            let norm = p.git.normalized_remote.as_deref()?;
            let (owner, repo_name) = git_inspector::extract_github_repo(norm)?;
            Some((p.id.as_str(), owner, repo_name))
        })
        .collect();

    for repo in repos.iter_mut() {
        repo.local_project_ids.clear();
        let mut seen = HashSet::new();
        for (pid, owner, rname) in &local_pairs {
            let nwo = format!("{owner}/{rname}");
            let exact = nwo.eq_ignore_ascii_case(&repo.name_with_owner);
            let renamed = !exact
                && my_owners.iter().any(|m| m.eq_ignore_ascii_case(owner))
                && rname.eq_ignore_ascii_case(&repo.name);
            if (exact || renamed) && seen.insert(*pid) {
                repo.local_project_ids.push((*pid).to_owned());
            }
        }
    }
}

pub fn inherit_metadata(new_repos: &mut [GithubRepoRecord], old: &GithubInventory) {
    let mut by_id: HashMap<&str, &GithubRepoRecord> = HashMap::new();
    let mut by_nwo: HashMap<String, &GithubRepoRecord> = HashMap::new();
    for r in &old.repos {
        if !r.id.is_empty() {
            by_id.insert(r.id.as_str(), r);
        }
        if !r.name_with_owner.is_empty() {
            by_nwo.insert(r.name_with_owner.to_lowercase(), r);
        }
    }
    for repo in new_repos.iter_mut() {
        let prev = by_id
            .get(repo.id.as_str())
            .copied()
            .or_else(|| by_nwo.get(&repo.name_with_owner.to_lowercase()).copied());
        if let Some(old_repo) = prev {
            repo.meta.clone_from(&old_repo.meta);
            repo.ai.clone_from(&old_repo.ai);
        }
    }
}

fn effective_owners(my_owners: &[String], login: &str) -> Vec<String> {
    let mut out = my_owners.to_vec();
    let trimmed = login.trim();
    if !trimmed.is_empty() && !out.iter().any(|m| m.eq_ignore_ascii_case(trimmed)) {
        out.push(trimmed.to_owned());
    }
    out
}

pub fn sync_repos(store: &Store) -> Result<GithubInventory> {
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;

    let mut login = String::new();
    if let Ok((ok, out, err)) = run_gh_raw(
        &gh,
        &["api", "user", "--jq", ".login"],
        Duration::from_secs(8),
    ) {
        if ok {
            login = out.trim().to_owned();
        } else if is_auth_error(&out, &err) {
            bail!(GH_UNAUTH_MSG);
        }
    }
    if login.is_empty() {
        if let Ok((_, out, err)) = run_gh_raw(&gh, &["auth", "status"], Duration::from_secs(8)) {
            if let Some(acct) = git_inspector::parse_gh_auth_accounts(&format!("{out}\n{err}"))
                .into_iter()
                .next()
            {
                login = acct;
            }
        }
    }

    let (ok, stdout, stderr) = run_gh_raw(
        &gh,
        &["repo", "list", "--limit", "500", "--json", GH_REPO_FIELDS],
        Duration::from_secs(25),
    )?;
    if !ok {
        if is_auth_error(&stdout, &stderr) {
            bail!(GH_UNAUTH_MSG);
        }
        let detail = stderr.trim();
        bail!(
            "同步 GitHub 仓库失败：{}",
            if detail.is_empty() {
                "请检查网络连接和 gh 登录状态"
            } else {
                detail
            }
        );
    }

    let mut repos = parse_gh_repos(&stdout)?;
    let old = store.github_cache()?;
    inherit_metadata(&mut repos, &old);

    let local_projects = store.cache().map(|r| r.projects).unwrap_or_default();
    let cfg_owners = store.config().map(|c| c.my_git_owners).unwrap_or_default();
    let owners = effective_owners(&cfg_owners, &login);
    match_local_projects(&mut repos, &local_projects, &owners);

    let inv = GithubInventory {
        login,
        repos,
        synced_at: now(),
    };
    store.save_github_cache(&inv)?;
    Ok(inv)
}

pub fn refresh_local_links(store: &Store, inv: &mut GithubInventory) {
    let local_projects = store.cache().map(|r| r.projects).unwrap_or_default();
    let cfg_owners = store.config().map(|c| c.my_git_owners).unwrap_or_default();
    let owners = effective_owners(&cfg_owners, &inv.login);
    match_local_projects(&mut inv.repos, &local_projects, &owners);
}

// Resolve regular files by immutable blob ID. The README endpoint can resolve
// symlinks before the caller has a chance to check the target or its name.
#[derive(Deserialize)]
pub(crate) struct RepoTree {
    tree: Vec<TreeItem>,
}

#[derive(Deserialize)]
struct TreeItem {
    path: String,
    mode: String,
    sha: String,
}

impl RepoTree {
    pub(crate) fn readme_blob(&self) -> Option<&str> {
        self.tree
            .iter()
            .filter(|item| {
                let path = &item.path;
                matches!(item.mode.as_str(), "100644" | "100755")
                    && !path.contains('/')
                    && ai::allowed_name(path)
                    && path.to_ascii_lowercase().starts_with("readme")
            })
            .min_by_key(|item| !item.path.eq_ignore_ascii_case("README.md"))
            .map(|item| item.sha.as_str())
    }
}

fn github_text(gh: &Path, endpoint: &str, raw: bool) -> Result<String> {
    let mut args = vec!["api", endpoint];
    if raw {
        args.extend(["-H", "Accept: application/vnd.github.raw+json"]);
    }
    let (ok, stdout, stderr) = run_gh_raw(gh, &args, Duration::from_secs(15))?;
    if !ok {
        let lower = format!("{stdout}\n{stderr}").to_lowercase();
        if lower.contains("404")
            || lower.contains("not found")
            || lower.contains("git repository is empty")
        {
            return Ok(String::new());
        }
        if is_auth_error(&stdout, &stderr) {
            bail!(GH_UNAUTH_MSG);
        }
        let detail = stderr.trim();
        bail!(
            "读取 README 失败：{}",
            if detail.is_empty() {
                "未知错误"
            } else {
                detail
            }
        );
    }
    Ok(stdout)
}

pub fn fetch_readme(nwo: &str) -> Result<String> {
    let (owner, repo) = validate_nwo(nwo)?;
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;
    let base = format!("repos/{owner}/{repo}/git");
    let tree = |sha: &str| -> Result<RepoTree> {
        let json = github_text(&gh, &format!("{base}/trees/{sha}"), false)?;
        if json.is_empty() {
            return Ok(RepoTree { tree: vec![] });
        }
        Ok(serde_json::from_str(&json)?)
    };
    let blob = |sha: &str| -> Result<String> {
        let raw = github_text(&gh, &format!("{base}/blobs/{sha}"), true)?;
        Ok(raw.chars().take(6000).collect())
    };
    let root = tree("HEAD")?;
    if let Some(sha) = root.readme_blob() {
        return blob(sha);
    }
    for dir in ["docs", ".github"] {
        if let Some(item) = root
            .tree
            .iter()
            .find(|e| e.mode == "040000" && e.path == dir)
        {
            if let Some(sha) = tree(&item.sha)?.readme_blob() {
                return blob(sha);
            }
        }
    }
    Ok(String::new())
}

pub fn build_brief(repo: &GithubRepoRecord, readme: &str) -> String {
    let clipped = |s: &str, max: usize| s.chars().take(max).collect::<String>();
    let visibility = if repo.is_private { "private" } else { "public" };
    let parent = repo.parent_nwo.as_deref().unwrap_or("-");
    let lang = repo.primary_language.as_deref().unwrap_or("-");
    let topics = if repo.topics.is_empty() {
        "-".into()
    } else {
        repo.topics.join(", ")
    };
    let local_state = if repo.local_project_ids.is_empty() {
        "仅云端"
    } else {
        "已克隆本地"
    };
    let readme = ai::redact(readme);
    let readme = if readme.trim().is_empty() || ai::is_template_readme(&readme) {
        "[README 缺失或为默认模板]"
    } else {
        &readme
    };
    let summary = format!(
        "GitHub 仓库 {}\n描述 {}\n语言 {} | Topics {} | 可见性 {} | Fork {} (Parent: {}) | 已归档 {} | 模板 {}\n最后推送时间戳 {} | 本地状态 {}\nREADME {}",
        clipped(&repo.name_with_owner, 140),
        clipped(&ai::redact(&repo.description), 400),
        clipped(lang, 64),
        clipped(&topics, 240),
        visibility,
        repo.is_fork,
        clipped(parent, 140),
        repo.is_archived,
        repo.is_template,
        repo.pushed_at,
        local_state,
        clipped(readme, 1500),
    );
    clipped(&ai::redact(&summary), 2800)
}

pub async fn analyze_repo(
    ai_cfg: &AiConfig,
    key: Option<&str>,
    repo: &GithubRepoRecord,
    readme: &str,
) -> Result<AiAssessment> {
    let brief = build_brief(repo, readme);
    let instruction = format!("{}\n{CLOUD_AI_INSTRUCTION}", ai::INSTRUCTION);
    ai::request_and_parse(ai_cfg, key, &instruction, &brief).await
}

pub fn set_archived(nwo: &str, archived: bool) -> Result<()> {
    validate_nwo(nwo)?;
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;
    let sub = if archived { "archive" } else { "unarchive" };
    let (ok, stdout, stderr) =
        run_gh_raw(&gh, &["repo", sub, nwo, "--yes"], Duration::from_secs(20))?;
    if !ok {
        if is_auth_error(&stdout, &stderr) {
            bail!(GH_UNAUTH_MSG);
        }
        let detail = stderr.trim();
        bail!(
            "{}仓库失败：{}",
            if archived { "归档" } else { "取消归档" },
            if detail.is_empty() {
                "请检查 gh 权限或网络"
            } else {
                detail
            }
        );
    }
    Ok(())
}

pub fn set_visibility(nwo: &str, is_private: bool) -> Result<()> {
    validate_nwo(nwo)?;
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;
    let vis = if is_private { "private" } else { "public" };
    let (ok, stdout, stderr) = run_gh_raw(
        &gh,
        &[
            "repo",
            "edit",
            nwo,
            "--visibility",
            vis,
            "--accept-visibility-change-consequences",
        ],
        Duration::from_secs(20),
    )?;
    if !ok {
        if is_auth_error(&stdout, &stderr) {
            bail!(GH_UNAUTH_MSG);
        }
        let detail = stderr.trim();
        bail!(
            "切换仓库可见性失败：{}",
            if detail.is_empty() {
                "请检查 gh 权限或网络"
            } else {
                detail
            }
        );
    }
    Ok(())
}

pub fn resolve_clone_dest(
    config: &AppConfig,
    nwo: &str,
    category: Category,
) -> Result<(PathBuf, PathBuf)> {
    let (_, repo_name) = validate_nwo(nwo)?;
    let dir = match category {
        Category::Active => config.target_dir.join("active"),
        Category::Lab => config.target_dir.join("lab"),
        Category::Refs => config.target_dir.join("refs"),
        Category::Archive => config
            .target_dir
            .join("archive")
            .join(chrono::Local::now().format("%Y").to_string()),
        Category::Cleanup => bail!("不允许克隆到 cleanup 分类目录"),
    };
    let dest = dir.join(repo_name);
    ensure!(
        dest.is_absolute() && !dest.components().any(|c| matches!(c, Component::ParentDir)),
        "克隆目标路径无效"
    );
    for ancestor in dest.ancestors() {
        match ancestor.symlink_metadata() {
            Ok(m) => ensure!(!m.is_symlink(), "拒绝克隆到符号链接路径"),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.into()),
        }
    }
    match dest.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok((dir, dest)),
        Ok(_) => bail!("目标目录已存在，拒绝覆盖：{}", dest.display()),
        Err(e) => Err(e.into()),
    }
}

pub fn clone_repo(store: &Store, nwo: &str, category: Category) -> Result<PathBuf> {
    let config = store.config()?;
    let (dir, dest) = resolve_clone_dest(&config, nwo, category)?;
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;
    fs::create_dir_all(&dir)?;
    let dest_str = dest.to_str().context("目标路径包含无效 UTF-8")?;
    let (ok, stdout, stderr) = run_gh_raw(
        &gh,
        &["repo", "clone", nwo, dest_str],
        Duration::from_secs(180),
    )?;
    if !ok {
        if is_auth_error(&stdout, &stderr) {
            bail!(GH_UNAUTH_MSG);
        }
        let detail = stderr.trim();
        bail!(
            "克隆仓库失败：{}",
            if detail.is_empty() {
                "请检查网络连接或仓库权限"
            } else {
                detail
            }
        );
    }
    Ok(dest)
}

// ---------- Phase 11: Local/Cloud Sync Diff & Safe Push ----------

pub fn validate_branch_name(branch: &str) -> Result<()> {
    let b = branch.trim();
    ensure!(!b.is_empty() && b == branch, "分支名不能为空或包含首尾空白");
    ensure!(b.len() <= 255, "分支名过长");
    ensure!(!b.starts_with('-'), "分支名不能以 - 开头");
    ensure!(
        !b.chars().any(|c| c.is_whitespace() || c.is_control()),
        "分支名不能包含空白或控制字符"
    );
    ensure!(
        !b.contains("..")
            && !b.contains("//")
            && !b.contains("@{")
            && !b.ends_with('/')
            && !b.ends_with('.')
            && !b.ends_with(".lock")
            && !b
                .chars()
                .any(|c| matches!(c, '\\' | '~' | '^' | ':' | '?' | '*' | '[')),
        "分支名包含非法字符：{b}"
    );
    Ok(())
}

fn run_git_raw(
    dir: &Path,
    args: &[&str],
    read_only: bool,
    timeout: Duration,
) -> Result<(bool, String, String)> {
    let mut cmd = Command::new("/usr/bin/git");
    cmd.arg("-C").arg(dir);
    if read_only {
        cmd.arg("--no-optional-locks");
    }
    cmd.args([
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.quotepath=false",
    ])
    .args(args)
    .env("GIT_TERMINAL_PROMPT", "0")
    .env("GH_PROMPT_DISABLED", "1")
    .env_remove("GIT_DIR")
    .env_remove("GIT_WORK_TREE")
    .env_remove("GIT_INDEX_FILE");
    if read_only {
        cmd.env("GIT_NO_LAZY_FETCH", "1");
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| anyhow!("无法启动 git 命令：{e}"))?;
    let mut out_pipe = child
        .stdout
        .take()
        .ok_or_else(|| anyhow!("无法读取 git 标准输出"))?;
    let mut err_pipe = child
        .stderr
        .take()
        .ok_or_else(|| anyhow!("无法读取 git 错误输出"))?;
    let out_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = out_pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let err_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = err_pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let Some(status) = child
        .wait_timeout(timeout)
        .map_err(|e| anyhow!("执行 git 命令失败：{e}"))?
    else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("Git 命令执行超时，请检查网络连接或仓库状态后重试");
    };
    let stdout = out_reader.join().unwrap_or_default();
    let stderr = err_reader.join().unwrap_or_default();
    Ok((status.success(), stdout, stderr))
}

fn validate_local_repo_path(path: &Path) -> Result<()> {
    ensure!(
        path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir)),
        "本地项目路径无效"
    );
    let meta = path
        .symlink_metadata()
        .context("本地项目目录不存在，请重新扫描磁盘")?;
    ensure!(!meta.is_symlink(), "拒绝操作符号链接目录");
    ensure!(meta.is_dir(), "本地项目路径不是目录");
    let canonical = path.canonicalize().context("无法解析本地项目路径")?;
    ensure!(canonical == path, "本地项目路径已发生变化，请重新扫描磁盘");
    let git_meta = path
        .join(".git")
        .symlink_metadata()
        .context("该目录不是有效的 Git 仓库（缺少 .git）")?;
    ensure!(!git_meta.is_symlink(), "拒绝操作 .git 符号链接仓库");
    Ok(())
}

fn parse_commit_briefs(raw: &str) -> Vec<CommitBrief> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let mut parts = line.splitn(3, '\t');
        let Some(hash) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let timestamp = parts
            .next()
            .and_then(|s| s.trim().parse::<i64>().ok())
            .and_then(|t| t.checked_mul(1000))
            .unwrap_or(0);
        let subject = parts
            .next()
            .unwrap_or_default()
            .chars()
            .take(240)
            .collect::<String>();
        out.push(CommitBrief {
            hash: hash.to_owned(),
            timestamp,
            subject,
        });
    }
    out
}

fn parse_changed_files(raw: &str) -> (usize, usize, Vec<String>) {
    let mut dirty_count = 0usize;
    let mut untracked_count = 0usize;
    let mut changed_files = Vec::new();
    for line in raw.lines() {
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("?? ") {
            untracked_count += 1;
            if changed_files.len() < 15 {
                changed_files.push(format!("?? {rest}"));
            }
        } else {
            dirty_count += 1;
            if changed_files.len() < 15 {
                if line.len() >= 3 {
                    let code = line[..2].trim();
                    let file = line[3..].trim();
                    changed_files.push(format!("{code} {file}"));
                } else {
                    changed_files.push(line.to_owned());
                }
            }
        }
    }
    (dirty_count, untracked_count, changed_files)
}

fn verify_project_matches_repo(
    repo: &GithubRepoRecord,
    project: &ProjectRecord,
    owners: &[String],
) -> bool {
    let mut probe = [repo.clone()];
    match_local_projects(&mut probe, std::slice::from_ref(project), owners);
    probe[0]
        .local_project_ids
        .iter()
        .any(|id| id == &project.id)
}

fn ref_exists(dir: &Path, r: &str) -> bool {
    run_git_raw(
        dir,
        &["rev-parse", "--verify", "--quiet", r],
        true,
        Duration::from_secs(5),
    )
    .is_ok_and(|(ok, _, _)| ok)
}

fn inspect_sync_diff_inner(
    repo: &GithubRepoRecord,
    project_id: &str,
    project_name: &str,
    project_path: &Path,
    do_fetch: bool,
    after_push: bool,
) -> Result<GithubSyncDiff> {
    validate_local_repo_path(project_path)?;

    if do_fetch {
        let (ok, stdout, stderr) = run_git_raw(
            project_path,
            &["fetch", "--prune", "--no-tags"],
            false,
            Duration::from_secs(30),
        )?;
        if !ok {
            let detail = stderr.trim();
            let detail = if detail.is_empty() {
                stdout.trim()
            } else {
                detail
            };
            bail!(
                "检查远端失败：{}",
                if detail.is_empty() {
                    "请检查网络连接或 Git 凭证"
                } else {
                    detail
                }
            );
        }
    }

    let ro = Duration::from_secs(5);
    let branch = run_git_raw(
        project_path,
        &["symbolic-ref", "--quiet", "--short", "HEAD"],
        true,
        ro,
    )
    .ok()
    .filter(|(ok, out, _)| *ok && !out.trim().is_empty())
    .map(|(_, out, _)| out.trim().to_owned());

    let upstream = run_git_raw(
        project_path,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        true,
        ro,
    )
    .ok()
    .filter(|(ok, out, _)| *ok && !out.trim().is_empty())
    .map(|(_, out, _)| out.trim().to_owned());

    let has_commits = ref_exists(project_path, "HEAD");
    let local_last_commit_at = if has_commits {
        run_git_raw(project_path, &["log", "-1", "--format=%ct"], true, ro)
            .ok()
            .filter(|(ok, _, _)| *ok)
            .and_then(|(_, out, _)| out.trim().parse::<i64>().ok())
            .and_then(|t| t.checked_mul(1000))
    } else {
        None
    };

    let compare_ref = if let Some(u) = upstream.clone() {
        Some(u)
    } else {
        let mut candidate = None;
        if let Some(b) = &branch {
            let r = format!("origin/{b}");
            if ref_exists(project_path, &r) {
                candidate = Some(r);
            }
        }
        if candidate.is_none() {
            if let Some(db) = &repo.default_branch {
                let r = format!("origin/{db}");
                if ref_exists(project_path, &r) {
                    candidate = Some(r);
                }
            }
        }
        candidate
    };

    let mut ahead_count = 0usize;
    let mut behind_count = 0usize;
    let mut ahead_commits = Vec::new();
    let mut behind_commits = Vec::new();

    if has_commits {
        if let Some(cmp_ref) = &compare_ref {
            let range = format!("HEAD...{cmp_ref}");
            if let Ok((true, out, _)) = run_git_raw(
                project_path,
                &["rev-list", "--left-right", "--count", &range],
                true,
                ro,
            ) {
                let mut parts = out.split_whitespace();
                ahead_count = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                behind_count = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            }
            if ahead_count > 0 {
                let ahead_range = format!("{cmp_ref}..HEAD");
                if let Ok((true, out, _)) = run_git_raw(
                    project_path,
                    &[
                        "log",
                        &ahead_range,
                        "--pretty=format:%h%x09%ct%x09%s",
                        "-n",
                        "10",
                    ],
                    true,
                    ro,
                ) {
                    ahead_commits = parse_commit_briefs(&out);
                }
            }
            if behind_count > 0 {
                let behind_range = format!("HEAD..{cmp_ref}");
                if let Ok((true, out, _)) = run_git_raw(
                    project_path,
                    &[
                        "log",
                        &behind_range,
                        "--pretty=format:%h%x09%ct%x09%s",
                        "-n",
                        "10",
                    ],
                    true,
                    ro,
                ) {
                    behind_commits = parse_commit_briefs(&out);
                }
            }
        } else {
            if let Ok((true, out, _)) =
                run_git_raw(project_path, &["rev-list", "--count", "HEAD"], true, ro)
            {
                ahead_count = out.trim().parse().unwrap_or(0);
            }
            if ahead_count > 0 {
                if let Ok((true, out, _)) = run_git_raw(
                    project_path,
                    &["log", "HEAD", "--pretty=format:%h%x09%ct%x09%s", "-n", "10"],
                    true,
                    ro,
                ) {
                    ahead_commits = parse_commit_briefs(&out);
                }
            }
        }
    }

    let status_out = run_git_raw(
        project_path,
        &["status", "--porcelain=v1", "-uall"],
        true,
        ro,
    )
    .map(|(ok, out, _)| if ok { out } else { String::new() })
    .unwrap_or_default();
    let (dirty_count, untracked_count, changed_files) = parse_changed_files(&status_out);

    let stash_count = run_git_raw(project_path, &["stash", "list", "--format=%H"], true, ro)
        .ok()
        .filter(|(ok, _, _)| *ok)
        .map(|(_, out, _)| out.lines().filter(|l| !l.is_empty()).count())
        .unwrap_or(0);

    let worktree_changes = dirty_count + untracked_count;
    let (status, summary, can_push, push_blocked_reason) = if branch.is_none() {
        (
            SyncStatus::DetachedHead,
            "当前处于游离 HEAD 状态，无法直接推送，请先切换到具体分支".to_owned(),
            false,
            Some("游离 HEAD 状态不支持推送，请先切换到具体分支".to_owned()),
        )
    } else if let Err(err) = validate_branch_name(branch.as_deref().unwrap_or_default()) {
        (
            SyncStatus::Error,
            format!("当前分支名非法，无法安全推送：{err}"),
            false,
            Some(err.to_string()),
        )
    } else {
        let b = branch.as_deref().unwrap_or_default();
        if ahead_count > 0 && behind_count > 0 {
            (
                SyncStatus::Diverged,
                format!(
                    "本地与云端已分叉（领先 {ahead_count} / 落后 {behind_count} 个提交），请先在终端合并或变基"
                ),
                false,
                Some("本地与云端已分叉，已阻断推送；请先在终端执行 git pull --rebase 或合并".to_owned()),
            )
        } else if behind_count > 0 && ahead_count == 0 {
            (
                SyncStatus::Behind,
                format!("本地落后云端 {behind_count} 个提交，建议先拉取更新"),
                false,
                Some(
                    "本地落后于云端，已阻断推送；请先在终端执行 git pull --rebase 或合并"
                        .to_owned(),
                ),
            )
        } else if ahead_count > 0 && behind_count == 0 {
            let mut msg = if upstream.is_some() {
                format!("本地 {b} 领先云端 {ahead_count} 个提交，可直接推送")
            } else {
                format!(
                    "本地分支 {b} 尚未推送到云端（共 {ahead_count} 个提交），推送时将自动建立上游追踪"
                )
            };
            if worktree_changes > 0 {
                msg.push_str(&format!("；工作区另有 {worktree_changes} 处未提交改动"));
            }
            if repo.is_archived {
                (
                    SyncStatus::Ahead,
                    msg,
                    false,
                    Some("该仓库在 GitHub 上已归档为只读，无法推送，请先取消归档".to_owned()),
                )
            } else {
                (SyncStatus::Ahead, msg, true, None)
            }
        } else if upstream.is_none() {
            if !has_commits {
                (
                    SyncStatus::NoUpstream,
                    format!("当前分支 {b} 尚无任何提交记录"),
                    false,
                    Some("当前仓库没有已提交的 commit，无法推送".to_owned()),
                )
            } else if repo.is_archived {
                (
                    SyncStatus::NoUpstream,
                    format!("当前分支 {b} 尚未关联上游追踪分支"),
                    false,
                    Some("该仓库在 GitHub 上已归档为只读，无法推送，请先取消归档".to_owned()),
                )
            } else {
                (
                    SyncStatus::NoUpstream,
                    format!("当前分支 {b} 尚未关联上游追踪分支"),
                    true,
                    None,
                )
            }
        } else if !do_fetch
            && !after_push
            && repo.pushed_at > local_last_commit_at.unwrap_or(0).saturating_add(60_000)
        {
            (
                SyncStatus::RemoteNewer,
                "云端最后推送晚于本地最新提交，建议先点「检查远端」确认是否有新提交".to_owned(),
                false,
                Some("云端可能已有新提交，请先点击「检查远端」确认后再操作".to_owned()),
            )
        } else if worktree_changes > 0 {
            (
                SyncStatus::DirtyOnly,
                format!("已提交代码与云端一致，但工作区有 {worktree_changes} 处未提交改动（请先 commit 再推送）"),
                false,
                Some("当前没有新的已提交 commit；请先在 IDE 或终端提交工作区改动后再推送".to_owned()),
            )
        } else {
            (
                SyncStatus::Synced,
                format!("本地 {b} 与云端完全同步，工作区干净"),
                false,
                Some("已是最新，无需推送".to_owned()),
            )
        }
    };

    Ok(GithubSyncDiff {
        repo_id: repo.id.clone(),
        project_id: project_id.to_owned(),
        project_name: project_name.to_owned(),
        project_path: project_path.to_path_buf(),
        status,
        summary,
        branch,
        default_branch: repo.default_branch.clone(),
        upstream,
        ahead_count,
        behind_count,
        dirty_count,
        untracked_count,
        stash_count,
        ahead_commits,
        behind_commits,
        changed_files,
        local_last_commit_at,
        remote_pushed_at: repo.pushed_at,
        fetched: do_fetch,
        can_push,
        push_blocked_reason,
        is_archived: repo.is_archived,
    })
}

pub fn inspect_sync_diff_at(
    repo: &GithubRepoRecord,
    project_id: &str,
    project_name: &str,
    project_path: &Path,
    do_fetch: bool,
) -> Result<GithubSyncDiff> {
    inspect_sync_diff_inner(
        repo,
        project_id,
        project_name,
        project_path,
        do_fetch,
        false,
    )
}

pub fn push_repo_at(
    repo: &GithubRepoRecord,
    project_id: &str,
    project_name: &str,
    project_path: &Path,
) -> Result<(String, GithubSyncDiff)> {
    let diff = inspect_sync_diff_at(repo, project_id, project_name, project_path, false)?;
    ensure!(
        !diff.is_archived,
        "该仓库在 GitHub 上已归档为只读，请先取消归档"
    );
    ensure!(
        diff.behind_count == 0,
        "本地落后于云端，已阻断推送；请先在终端执行 git pull --rebase 或合并"
    );
    ensure!(
        diff.can_push,
        "{}",
        diff.push_blocked_reason
            .unwrap_or_else(|| "当前状态不允许推送".to_owned())
    );
    let branch = diff
        .branch
        .as_deref()
        .context("当前处于游离 HEAD 状态，无法推送")?;
    validate_branch_name(branch)?;

    let push_args: Vec<&str> = if diff.upstream.is_some() {
        vec!["push"]
    } else {
        vec!["push", "-u", "origin", branch]
    };

    let (ok, stdout, stderr) =
        run_git_raw(project_path, &push_args, false, Duration::from_secs(60))?;
    let output = format!("{}\n{}", stdout.trim(), stderr.trim())
        .trim()
        .to_owned();
    if !ok {
        bail!(
            "推送到云端失败：{}",
            if output.is_empty() {
                "请检查网络连接或 Git 凭证"
            } else {
                &output
            }
        );
    }

    let updated_diff =
        inspect_sync_diff_inner(repo, project_id, project_name, project_path, false, true)?;
    Ok((output, updated_diff))
}

fn load_repo_and_project(
    store: &Store,
    repo_id: &str,
    project_id: &str,
) -> Result<(GithubInventory, ScanReport, AppConfig, usize, usize)> {
    let inv = store.github_cache()?;
    let report = store.cache()?;
    let cfg = store.config()?;
    let repo_idx = inv
        .repos
        .iter()
        .position(|r| r.id == repo_id)
        .context("仓库不在缓存中，请先同步 GitHub")?;
    let proj_idx = report
        .projects
        .iter()
        .position(|p| p.id == project_id)
        .context("本地项目不在缓存中，请重新扫描磁盘")?;
    let owners = effective_owners(&cfg.my_git_owners, &inv.login);
    ensure!(
        verify_project_matches_repo(&inv.repos[repo_idx], &report.projects[proj_idx], &owners),
        "该本地项目的远程地址与目标 GitHub 仓库不匹配"
    );
    Ok((inv, report, cfg, repo_idx, proj_idx))
}

pub fn inspect_sync_diff(
    store: &Store,
    repo_id: &str,
    project_id: &str,
    do_fetch: bool,
) -> Result<GithubSyncDiff> {
    let (inv, report, _cfg, repo_idx, proj_idx) =
        load_repo_and_project(store, repo_id, project_id)?;
    let repo = &inv.repos[repo_idx];
    let project = &report.projects[proj_idx];
    inspect_sync_diff_at(repo, &project.id, &project.name, &project.path, do_fetch)
}

pub fn push_github_repo(store: &Store, repo_id: &str, project_id: &str) -> Result<PushResult> {
    let (mut inv, mut report, cfg, repo_idx, proj_idx) =
        load_repo_and_project(store, repo_id, project_id)?;
    let repo_snapshot = inv.repos[repo_idx].clone();
    let project_snapshot = report.projects[proj_idx].clone();

    let outcome = push_repo_at(
        &repo_snapshot,
        &project_snapshot.id,
        &project_snapshot.name,
        &project_snapshot.path,
    );

    let (output, mut updated_diff, log) = match outcome {
        Ok((output, diff)) => {
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::GitPush,
                source: project_snapshot.path.clone(),
                destination: Some(PathBuf::from(&repo_snapshot.url)),
                freed_bytes: 0,
                status: Status::Success,
                undoable: false,
                error: None,
                undo_of: None,
                identity: Some(project_snapshot.identity.clone()).filter(|s| !s.is_empty()),
            };
            store.append(&log)?;
            (output, diff, log)
        }
        Err(err) => {
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::GitPush,
                source: project_snapshot.path.clone(),
                destination: Some(PathBuf::from(&repo_snapshot.url)),
                freed_bytes: 0,
                status: Status::Failed,
                undoable: false,
                error: Some(err.to_string()),
                undo_of: None,
                identity: Some(project_snapshot.identity.clone()).filter(|s| !s.is_empty()),
            };
            let _ = store.append(&log);
            return Err(err);
        }
    };

    // Refresh local project cache (git & risk_flags) while keeping meta/ai/ide_links.
    let local_id = git_inspector::read_local_identity();
    let root = ScanRoot {
        path: project_snapshot
            .path
            .parent()
            .unwrap_or(&project_snapshot.path)
            .to_path_buf(),
        label: project_snapshot.root_label.clone(),
        group: project_snapshot.source_group,
        enabled: true,
        depth: 1,
    };
    let (mut fresh, _) = scanner::measure(&project_snapshot.path, &root, &cfg, &local_id);
    fresh.meta.clone_from(&project_snapshot.meta);
    fresh.ai.clone_from(&project_snapshot.ai);
    fresh.ide_links.clone_from(&project_snapshot.ide_links);
    fresh
        .duplicate_group_id
        .clone_from(&project_snapshot.duplicate_group_id);
    if fresh.git.normalized_remote.is_some()
        && fresh.git.normalized_remote == project_snapshot.git.normalized_remote
    {
        fresh.git.github_fork = project_snapshot.git.github_fork;
        fresh
            .git
            .github_parent
            .clone_from(&project_snapshot.git.github_parent);
        if fresh.git.upstream_url.is_none() && project_snapshot.git.github_fork == Some(true) {
            fresh
                .git
                .upstream_url
                .clone_from(&project_snapshot.git.upstream_url);
        }
    }
    let (origin, reason) =
        git_inspector::classify_origin(&fresh.git, &cfg.my_git_owners, fresh.meta.origin_override);
    fresh.repo_origin = origin;
    fresh.origin_reason = reason;
    if fresh.ide_links.iter().any(|l| l.active_agents > 0)
        && !fresh.risk_flags.contains(&RiskFlag::HasActiveIdeSession)
    {
        fresh.risk_flags.push(RiskFlag::HasActiveIdeSession);
    }
    report.projects[proj_idx] = fresh.clone();
    store.update(&report)?;

    // Bump GitHub cache pushed_at to now() if it was earlier.
    let pushed_ts = now();
    if inv.repos[repo_idx].pushed_at < pushed_ts {
        inv.repos[repo_idx].pushed_at = pushed_ts;
    }
    let owners = effective_owners(&cfg.my_git_owners, &inv.login);
    match_local_projects(&mut inv.repos, &report.projects, &owners);
    let updated_repo = inv.repos[repo_idx].clone();
    updated_diff.remote_pushed_at = updated_repo.pushed_at;
    store.save_github_cache(&inv)?;

    Ok(PushResult {
        diff: updated_diff,
        project: fresh,
        repo: updated_repo,
        output,
        log,
    })
}

// ---------- Strong-Confirmation Remote Repository Deletion ----------

pub fn parse_gh_scopes(raw: &str) -> Vec<String> {
    let mut scopes = Vec::new();
    for line in raw.lines() {
        let lower = line.to_ascii_lowercase();
        let Some(pos) = lower.find("token scopes:") else {
            continue;
        };
        let rest = &line[pos + "token scopes:".len()..];
        for token in rest.split(',') {
            let cleaned = token
                .trim()
                .trim_matches(|c: char| matches!(c, '\'' | '"' | '`' | ' ' | '\t'))
                .to_ascii_lowercase();
            if !cleaned.is_empty() && !scopes.contains(&cleaned) {
                scopes.push(cleaned);
            }
        }
    }
    scopes
}

pub fn check_delete_repo_scope() -> Result<bool> {
    let gh = git_inspector::find_gh().ok_or_else(|| anyhow!(GH_MISSING_MSG))?;
    let (ok, stdout, stderr) = run_gh_raw(&gh, &["auth", "status"], Duration::from_secs(10))?;
    let combined = format!("{stdout}\n{stderr}");
    if !ok && is_auth_error(&stdout, &stderr) {
        bail!(GH_UNAUTH_MSG);
    }
    let scopes = parse_gh_scopes(&combined);
    Ok(scopes.iter().any(|s| s == "delete_repo"))
}

pub fn validate_delete_confirmation(
    repo: &GithubRepoRecord,
    confirm_nwo: &str,
    login: &str,
) -> Result<()> {
    let (owner, _name) = validate_nwo(&repo.name_with_owner)?;
    ensure!(
        confirm_nwo.trim() == repo.name_with_owner,
        "确认仓库名不匹配，请精确输入 {}",
        repo.name_with_owner
    );
    let login = login.trim();
    if !login.is_empty() {
        ensure!(
            owner.eq_ignore_ascii_case(login),
            "仅允许删除当前登录账号（@{login}）名下的仓库"
        );
    }
    Ok(())
}

fn is_missing_delete_scope_error(stdout: &str, stderr: &str) -> bool {
    let lower = format!("{stdout}\n{stderr}").to_lowercase();
    lower.contains("delete_repo")
        || lower.contains("missing required scope")
        || lower.contains("needs the")
        || lower.contains("http 403")
        || lower.contains("must have admin rights")
}

pub fn delete_repo(store: &Store, repo_id: &str, confirm_nwo: &str) -> Result<ActionLogEntry> {
    let mut inv = store.github_cache()?;
    let idx = inv
        .repos
        .iter()
        .position(|r| r.id == repo_id)
        .context("仓库不在缓存中，请先同步 GitHub")?;
    let repo = inv.repos[idx].clone();
    validate_delete_confirmation(&repo, confirm_nwo, &inv.login)?;

    let gh = match git_inspector::find_gh() {
        Some(p) => p,
        None => {
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::DeleteGithubRepo,
                source: PathBuf::from(&repo.url),
                destination: None,
                freed_bytes: 0,
                status: Status::Failed,
                undoable: false,
                error: Some(GH_MISSING_MSG.to_owned()),
                undo_of: None,
                identity: Some(repo.name_with_owner.clone()),
            };
            let _ = store.append(&log);
            bail!(GH_MISSING_MSG);
        }
    };

    let outcome = run_gh_raw(
        &gh,
        &["repo", "delete", &repo.name_with_owner, "--yes"],
        Duration::from_secs(25),
    );
    match outcome {
        Ok((true, _stdout, _stderr)) => {
            inv.repos.remove(idx);
            store.save_github_cache(&inv)?;
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::DeleteGithubRepo,
                source: PathBuf::from(&repo.url),
                destination: None,
                freed_bytes: 0,
                status: Status::Success,
                undoable: false,
                error: None,
                undo_of: None,
                identity: Some(repo.name_with_owner.clone()),
            };
            store.append(&log)?;
            Ok(log)
        }
        Ok((false, stdout, stderr)) => {
            let msg = if is_missing_delete_scope_error(&stdout, &stderr) {
                "缺少 delete_repo 权限，请先在终端运行：gh auth refresh -h github.com -s delete_repo"
                    .to_owned()
            } else if is_auth_error(&stdout, &stderr) {
                GH_UNAUTH_MSG.to_owned()
            } else {
                let detail = stderr.trim();
                let detail = if detail.is_empty() {
                    stdout.trim()
                } else {
                    detail
                };
                format!(
                    "删除云端仓库失败：{}",
                    if detail.is_empty() {
                        "请检查 gh 权限或网络"
                    } else {
                        detail
                    }
                )
            };
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::DeleteGithubRepo,
                source: PathBuf::from(&repo.url),
                destination: None,
                freed_bytes: 0,
                status: Status::Failed,
                undoable: false,
                error: Some(msg.clone()),
                undo_of: None,
                identity: Some(repo.name_with_owner.clone()),
            };
            let _ = store.append(&log);
            bail!("{msg}");
        }
        Err(err) => {
            let log = ActionLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: now(),
                action: Action::DeleteGithubRepo,
                source: PathBuf::from(&repo.url),
                destination: None,
                freed_bytes: 0,
                status: Status::Failed,
                undoable: false,
                error: Some(err.to_string()),
                undo_of: None,
                identity: Some(repo.name_with_owner.clone()),
            };
            let _ = store.append(&log);
            Err(err)
        }
    }
}
