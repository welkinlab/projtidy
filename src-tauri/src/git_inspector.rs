use crate::models::{GitHealth, RepoOrigin};
use crate::i18n_err;
use anyhow::{anyhow, ensure, Result};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
use wait_timeout::ChildExt;

#[derive(Debug, Clone, Default)]
pub struct LocalIdentity {
    pub names: Vec<String>,
    pub emails: Vec<String>,
}

impl LocalIdentity {
    pub fn is_empty(&self) -> bool {
        self.names.is_empty() && self.emails.is_empty()
    }

    fn matches(&self, email: &str, name: &str) -> bool {
        let email = email.trim();
        let name = name.trim();
        (!email.is_empty() && self.emails.iter().any(|e| e.eq_ignore_ascii_case(email)))
            || (!name.is_empty() && self.names.iter().any(|n| n.eq_ignore_ascii_case(name)))
    }
}

pub fn normalize(remote: &str) -> String {
    let s = remote
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/');
    let bare = s.split_once("://").map_or(s, |(_, s)| s);
    let bare = bare.rsplit('@').next().unwrap_or_default();
    let bare = if !s.contains("://") {
        bare.replacen(':', "/", 1)
    } else {
        bare.to_owned()
    };
    bare.to_lowercase().trim_end_matches(".git").to_owned()
}

pub fn sanitized(remote: &str) -> String {
    let raw = remote.split(['?', '#']).next().unwrap_or_default();
    if let Some((scheme, rest)) = raw.split_once("://") {
        format!("{scheme}://{}", rest.rsplit('@').next().unwrap_or_default())
    } else {
        raw.rsplit('@').next().unwrap_or_default().to_owned()
    }
}

pub fn extract_owner(remote: &str) -> Option<String> {
    let trimmed = remote.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.starts_with('.')
        || trimmed.starts_with("file://")
    {
        return None;
    }
    let s = trimmed
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/');
    let bare = if let Some((_, rest)) = s.split_once("://") {
        rest.rsplit('@').next().unwrap_or_default().to_owned()
    } else {
        s.rsplit('@')
            .next()
            .unwrap_or_default()
            .replacen(':', "/", 1)
    };
    let mut parts = bare.split('/').filter(|p| !p.is_empty());
    let host = parts.next()?;
    if !host.contains('.') && !host.contains(':') && !s.contains("://") && !s.contains('@') {
        return None;
    }
    let owner = parts.next()?.trim();
    let _repo = parts.next()?.trim();
    if owner.is_empty() {
        None
    } else {
        Some(owner.to_owned())
    }
}

pub fn extract_github_repo(normalized_remote: &str) -> Option<(String, String)> {
    let rest = normalized_remote.strip_prefix("github.com/")?;
    let mut parts = rest.split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    if parts.next().is_some() || !is_github_ident(owner) || !is_github_ident(repo) {
        return None;
    }
    Some((owner.to_owned(), repo.to_owned()))
}

fn is_github_ident(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub fn normalize_owners(owners: &[String]) -> Result<Vec<String>> {
    let mut out: Vec<String> = vec![];
    for raw in owners {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        ensure!(
            trimmed.chars().count() <= 100
                && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control()),
            "{}",
            i18n_err::msg(
                "git.ownerInvalid",
                "Git account names cannot contain whitespace or exceed 100 characters"
            )
        );
        let lower = trimmed.to_lowercase();
        if !out.contains(&lower) {
            out.push(lower);
        }
    }
    ensure!(
        out.len() <= 50,
        "{}",
        i18n_err::msg("git.tooManyOwners", "At most 50 Git account names")
    );
    Ok(out)
}

fn run_command(mut cmd: Command, timeout: Duration, allow_one: bool) -> Option<(String, String)> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let mut out_pipe = child.stdout.take()?;
    let mut err_pipe = child.stderr.take()?;
    let out_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        out_pipe.read_to_end(&mut bytes).ok()?;
        Some(String::from_utf8_lossy(&bytes).trim_end().to_string())
    });
    let err_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        err_pipe.read_to_end(&mut bytes).ok()?;
        Some(String::from_utf8_lossy(&bytes).trim_end().to_string())
    });
    let Some(status) = child.wait_timeout(timeout).ok().flatten() else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    if !status.success() && !(allow_one && status.code() == Some(1)) {
        return None;
    }
    let stdout = out_reader.join().ok()??;
    let stderr = err_reader.join().ok()??;
    Some((stdout, stderr))
}

fn run(dir: &Path, args: &[&str], allow_one: bool) -> Option<String> {
    let mut cmd = Command::new("/usr/bin/git");
    cmd.arg("-C")
        .arg(dir)
        .arg("--no-optional-locks")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "diff.renames=false",
        ])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE");
    run_command(cmd, Duration::from_secs(5), allow_one).map(|(out, _)| out)
}

fn run_global_git(args: &[&str]) -> Option<String> {
    let mut cmd = Command::new("/usr/bin/git");
    cmd.arg("--no-optional-locks")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE");
    run_command(cmd, Duration::from_secs(3), true).map(|(out, _)| out)
}

pub fn read_local_identity() -> LocalIdentity {
    let parse = |raw: Option<String>| -> Vec<String> {
        let mut items = vec![];
        for line in raw.unwrap_or_default().lines() {
            let v = line.trim().to_lowercase();
            if !v.is_empty() && !items.contains(&v) {
                items.push(v);
            }
        }
        items
    };
    LocalIdentity {
        names: parse(run_global_git(&[
            "config",
            "--global",
            "--get-all",
            "user.name",
        ])),
        emails: parse(run_global_git(&[
            "config",
            "--global",
            "--get-all",
            "user.email",
        ])),
    }
}

pub fn find_gh() -> Option<PathBuf> {
    for candidate in ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] {
        let p = Path::new(candidate);
        if p.is_file() {
            return Some(p.to_path_buf());
        }
    }
    let mut cmd = Command::new("/usr/bin/which");
    cmd.arg("gh");
    let (out, _) = run_command(cmd, Duration::from_secs(2), false)?;
    let p = PathBuf::from(out.trim());
    p.is_file().then_some(p)
}

pub(crate) fn parse_gh_auth_accounts(text: &str) -> Vec<String> {
    let mut out = vec![];
    for line in text.lines() {
        let lower = line.to_lowercase();
        if !lower.contains("logged in to") {
            continue;
        }
        let rest = line
            .split_once("account ")
            .map(|(_, r)| r)
            .or_else(|| line.split_once(" as ").map(|(_, r)| r));
        if let Some(rest) = rest {
            let name = rest
                .split(|c: char| c.is_whitespace() || c == '(' || c == ')')
                .next()
                .unwrap_or_default()
                .trim()
                .to_lowercase();
            if !name.is_empty() && !out.contains(&name) {
                out.push(name);
            }
        }
    }
    out
}

pub fn detect_default_owners() -> Vec<String> {
    let mut owners = vec![];
    if let Some(raw) = run_global_git(&["config", "--global", "--get", "github.user"]) {
        for line in raw.lines() {
            let v = line.trim().to_lowercase();
            if !v.is_empty() && !owners.contains(&v) {
                owners.push(v);
            }
        }
    }
    if let Some(gh) = find_gh() {
        let mut api_cmd = Command::new(&gh);
        api_cmd
            .args(["api", "user", "--jq", ".login"])
            .env("GH_PROMPT_DISABLED", "1");
        if let Some((out, _)) = run_command(api_cmd, Duration::from_secs(3), false) {
            let login = out.trim().to_lowercase();
            if !login.is_empty() && !owners.contains(&login) {
                owners.push(login);
            }
        }
        let mut status_cmd = Command::new(&gh);
        status_cmd
            .args(["auth", "status"])
            .env("GH_PROMPT_DISABLED", "1");
        if let Some((out, err)) = run_command(status_cmd, Duration::from_secs(3), false) {
            for acct in parse_gh_auth_accounts(&format!("{out}\n{err}")) {
                if !owners.contains(&acct) {
                    owners.push(acct);
                }
            }
        }
    }
    normalize_owners(&owners).unwrap_or_default()
}

pub struct GithubForkInfo {
    pub is_fork: bool,
    pub parent_nwo: Option<String>,
    pub parent_url: Option<String>,
    pub owner_login: Option<String>,
}

pub fn query_github_forks(repos: &[(String, String)]) -> Result<Vec<Option<GithubForkInfo>>> {
    let gh = find_gh().ok_or_else(|| {
        anyhow!(i18n_err::msg(
            "gh.missingOrUnauthed",
            "GitHub CLI (gh) is not installed or not logged in; run gh auth login or configure account names in Settings for offline detection"
        ))
    })?;
    let mut results = Vec::with_capacity(repos.len());
    for chunk in repos.chunks(40) {
        let mut query = String::from("query {");
        for (i, (owner, repo)) in chunk.iter().enumerate() {
            ensure!(
                is_github_ident(owner) && is_github_ident(repo),
                "{}",
                i18n_err::msg("git.invalidRepoName", "Invalid GitHub repository name")
            );
            query.push_str(&format!(
                " r{i}: repository(owner: \"{owner}\", name: \"{repo}\") {{ isFork owner {{ login }} parent {{ nameWithOwner url }} }}"
            ));
        }
        query.push_str(" }");

        let mut child = Command::new(&gh)
            .args(["api", "graphql", "-f", &format!("query={query}")])
            .env("GH_PROMPT_DISABLED", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| {
                anyhow!(i18n_err::msg(
                    "gh.missingOrUnauthed",
                    "GitHub CLI (gh) is not installed or not logged in; run gh auth login or configure account names in Settings for offline detection"
                ))
            })?;
        let mut out_pipe = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!(i18n_err::msg("gh.readOutput", "Unable to read gh output")))?;
        let mut err_pipe = child
            .stderr
            .take()
            .ok_or_else(|| anyhow!(i18n_err::msg("gh.readError", "Unable to read gh error output")))?;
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
            .wait_timeout(Duration::from_secs(15))
            .map_err(|e| {
                anyhow!(i18n_err::msg_with(
                    "gh.execFailed",
                    format!("Failed to run gh: {e}"),
                    &[("error", serde_json::json!(e.to_string()))]
                ))
            })?
        else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(anyhow!(i18n_err::msg(
                "gh.verifyTimeout",
                "GitHub verification timed out; check the network connection and retry"
            )));
        };
        let stdout = out_reader.join().unwrap_or_default();
        let stderr = err_reader.join().unwrap_or_default();
        let parsed: Option<serde_json::Value> = serde_json::from_str(&stdout).ok();
        let data = parsed
            .as_ref()
            .and_then(|v| v.get("data"))
            .and_then(|v| v.as_object());
        if data.is_none() {
            if !status.success() {
                let err_lower = format!("{stdout}\n{stderr}").to_lowercase();
                if err_lower.contains("auth login")
                    || err_lower.contains("not logged")
                    || err_lower.contains("bad credentials")
                    || err_lower.contains("401")
                    || err_lower.contains("gh_token")
                    || err_lower.contains("http 401")
                {
                    return Err(anyhow!(i18n_err::msg(
                        "gh.missingOrUnauthed",
                        "GitHub CLI (gh) is not installed or not logged in; run gh auth login or configure account names in Settings for offline detection"
                    )));
                }
                let detail = stderr.trim();
                let fallback = if detail.is_empty() {
                    "GitHub verification failed; check gh login status and network".to_owned()
                } else {
                    format!("GitHub verification failed: {detail}")
                };
                return Err(anyhow!(i18n_err::msg_with(
                    "gh.verifyFailed",
                    fallback,
                    &[("detail", serde_json::json!(detail))]
                )));
            }
            return Err(anyhow!(i18n_err::msg(
                "gh.invalidResponse",
                "GitHub returned an unexpected result format"
            )));
        }
        let data = data.unwrap();
        for i in 0..chunk.len() {
            let alias = format!("r{i}");
            let item = data
                .get(&alias)
                .and_then(|v| v.as_object())
                .and_then(|obj| {
                    let is_fork = obj.get("isFork")?.as_bool()?;
                    let owner_login = obj
                        .get("owner")
                        .and_then(|o| o.get("login"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_owned());
                    let parent_nwo = obj
                        .get("parent")
                        .and_then(|p| p.get("nameWithOwner"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_owned());
                    let parent_url = obj
                        .get("parent")
                        .and_then(|p| p.get("url"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_owned());
                    Some(GithubForkInfo {
                        is_fork,
                        parent_nwo,
                        parent_url,
                        owner_login,
                    })
                });
            results.push(item);
        }
    }
    Ok(results)
}

pub fn classify_origin(
    git: &GitHealth,
    my_owners: &[String],
    override_val: Option<RepoOrigin>,
) -> (RepoOrigin, String) {
    if let Some(ov) = override_val {
        return (ov, "Manually marked".into());
    }
    if !git.is_repo {
        return (RepoOrigin::Own, "Local folder (no Git)".into());
    }
    if git.github_fork == Some(true) {
        let suffix = git
            .github_parent
            .as_ref()
            .map(|p| format!(" (from {p})"))
            .unwrap_or_default();
        return (RepoOrigin::Fork, format!("GitHub verified as a fork{suffix}"));
    }
    if git.upstream_url.is_some() {
        return (RepoOrigin::Fork, "Detected upstream repository".into());
    }
    if git.remote_url.is_none() {
        return (RepoOrigin::Own, "Local Git repository (no remote)".into());
    }
    let owner = git.remote_owner.as_deref().unwrap_or("unknown");
    let owner_is_mine = git
        .remote_owner
        .as_deref()
        .is_some_and(|o| my_owners.iter().any(|m| m.eq_ignore_ascii_case(o)));
    if !my_owners.is_empty() {
        if owner_is_mine {
            if git.github_fork == Some(false) {
                (RepoOrigin::Own, format!("GitHub verified as an owned repository ({owner})"))
            } else if git.root_author_is_self == Some(false)
                && git.author_match_ratio.is_some_and(|r| r < 0.3)
            {
                (
                    RepoOrigin::Fork,
                    format!("Remote owner {owner}, but history is mostly from others (likely a fork)"),
                )
            } else {
                (RepoOrigin::Own, format!("Remote owner {owner}"))
            }
        } else {
            (RepoOrigin::ThirdParty, format!("Third-party repository (owned by {owner})"))
        }
    } else if git.root_author_is_self == Some(true)
        || git.author_match_ratio.is_some_and(|r| r >= 0.5)
    {
        (RepoOrigin::Own, "Commit authors are mostly this machine's user".into())
    } else if git.root_author_is_self == Some(false)
        && git.author_match_ratio.is_some_and(|r| r == 0.0)
    {
        (
            RepoOrigin::ThirdParty,
            format!("Cloned from {owner} (no local commits)"),
        )
    } else {
        (
            RepoOrigin::Unknown,
            "Add your Git account names in Settings for precise detection".into(),
        )
    }
}

pub fn inspect(dir: &Path, local: &LocalIdentity) -> GitHealth {
    let mut git = GitHealth::default();
    let Ok(m) = dir.join(".git").symlink_metadata() else {
        return git;
    };
    if m.is_symlink() {
        git.has_timeout_or_error = true;
        return git;
    }
    git.is_repo = true;
    let mut get = |args: &[&str], missing_ok: bool| {
        run(dir, args, missing_ok).unwrap_or_else(|| {
            git.has_timeout_or_error = true;
            String::new()
        })
    };
    let remote = get(&["config", "--get", "remote.origin.url"], true);
    if !remote.is_empty() {
        git.remote_url = Some(sanitized(&remote));
        git.normalized_remote = Some(normalize(&remote));
        git.remote_owner = extract_owner(&remote);
    }
    let upstream = get(&["config", "--get", "remote.upstream.url"], true);
    if !upstream.is_empty() {
        git.upstream_url = Some(sanitized(&upstream));
    }
    // Exclude private paths from worktree comparisons as well as from our own metadata reader.
    let mut args = vec![
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=all",
        "--ignore-submodules=all",
        "--no-renames",
        "--",
        ".",
    ];
    args.extend([
        ":(exclude,icase).env*",
        ":(exclude,icase)*.pem",
        ":(exclude,icase)*.key",
        ":(exclude,icase)*.p12",
        ":(exclude,icase)*.db",
        ":(exclude,icase)*.sqlite",
        ":(exclude,icase)*.sqlite3",
    ]);
    let status = get(&args, false);
    for line in status.split('\0') {
        if let Some(branch) = line.strip_prefix("# branch.head ") {
            git.branch = Some(branch.into())
        } else if line.starts_with("# branch.upstream ") {
            git.has_upstream = true;
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut counts = ab
                .split_whitespace()
                .map(|v| v.trim_start_matches(['+', '-']).parse().unwrap_or(0));
            git.ahead_count = counts.next().unwrap_or(0);
            git.behind_count = counts.next().unwrap_or(0);
        } else if line.starts_with("? ") {
            git.untracked_count += 1;
        } else if ["1 ", "2 ", "u "].iter().any(|s| line.starts_with(s)) {
            git.dirty_count += 1;
        }
    }
    git.stash_count = get(&["stash", "list", "--format=%H"], false)
        .lines()
        .count();
    if !status.contains("branch.oid (initial)") {
        let log = get(
            &["log", "-10", "--no-show-signature", "--format=%ct%x00%s"],
            false,
        );
        for line in log.lines() {
            if let Some((ts, title)) = line.split_once('\0') {
                if git.last_commit_at.is_none() {
                    git.last_commit_at = ts.parse::<i64>().ok().and_then(|t| t.checked_mul(1000));
                }
                git.recent_commit_subjects
                    .push(title.chars().take(240).collect());
            }
        }
        if !local.is_empty() && git.last_commit_at.is_some() {
            let authors = get(
                &["log", "-20", "--no-show-signature", "--format=%ae%x00%an"],
                false,
            );
            let mut total = 0usize;
            let mut matched = 0usize;
            for line in authors.lines() {
                if let Some((email, name)) = line.split_once('\0') {
                    total += 1;
                    if local.matches(email, name) {
                        matched += 1;
                    }
                }
            }
            if total > 0 {
                git.author_match_ratio = Some(matched as f32 / total as f32);
            }
            let root_log = get(
                &[
                    "log",
                    "--reverse",
                    "--max-parents=0",
                    "-1",
                    "--no-show-signature",
                    "--format=%ae%x00%an",
                ],
                false,
            );
            if let Some((email, name)) = root_log.lines().next().and_then(|l| l.split_once('\0')) {
                git.root_author_is_self = Some(local.matches(email, name));
            }
        }
    }
    git
}
