use super::{
    ai_analyzer as ai, executor, git_inspector, ide_links,
    models::*,
    scanner,
    store::{self, Store},
};
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, UNIX_EPOCH},
};
use tempfile::{tempdir, TempDir};

struct Fixture {
    _temp: TempDir,
    s: Store,
    root: PathBuf,
    p: PathBuf,
    c: AppConfig,
}
impl Fixture {
    fn new() -> Self {
        let t = tempdir().unwrap();
        let home = t.path().canonicalize().unwrap();
        let root = home.join("IdeaProjects");
        let p = root.join("中文项目");
        fs::create_dir_all(&p).unwrap();
        fs::write(p.join("package.json"),r#"{"description":"简洁示例","scripts":{"start":"DO NOT INCLUDE"},"dependencies":{"react":"19"}}"#).unwrap();
        let s = Store {
            dir: home.join(".test-store"),
            home,
        };
        let c = store::defaults(&s.home);
        s.save(&c).unwrap();
        Self {
            _temp: t,
            s,
            root,
            p,
            c,
        }
    }
    fn scan(&self) -> ScanReport {
        scanner::scan(&self.c, &self.s.cache().unwrap(), |_| {})
    }
    fn plan(&self) -> PlannedAction {
        let report = self.scan();
        self.s.update(&report).unwrap();
        PlannedAction {
            project_id: id(&self.p),
            action: Action::MoveProject,
            category: Some(Category::Active),
            artifact_paths: vec![],
            risk_confirmed: true,
            clean_ide_links: false,
        }
    }
    fn dest(&self) -> PathBuf {
        self.c.target_dir.join("active/中文项目")
    }
}
fn mkdir(p: impl AsRef<Path>) {
    fs::create_dir_all(p).unwrap()
}
#[test]
fn protected_paths_traversal_and_symlinks() {
    let f = Fixture::new();
    for sub in [
        "",
        "IdeaProjects",
        "Desktop",
        "Downloads",
        "Documents",
        "CodeWorkspace",
        "CodeWorkspace/active",
        "CodeWorkspace/lab",
        "CodeWorkspace/refs",
        "CodeWorkspace/archive",
        "私人目录",
    ] {
        let p = f.s.home.join(sub);
        mkdir(&p);
        let mut c = f.c.clone();
        if sub == "私人目录" {
            c.scan_roots.push(ScanRoot {
                label: "custom".into(),
                path: p.clone(),
                depth: 1,
                enabled: false,
                group: Group::Custom,
            });
        }
        assert!(executor::guard(&f.s, &c, &p).is_err(), "{sub}");
    }
    for path in [
        PathBuf::from("/"),
        PathBuf::from("~"),
        f.p.join("../中文项目"),
    ] {
        assert!(executor::guard(&f.s, &f.c, &path).is_err());
    }
    let link = f.root.join("link");
    symlink(&f.p, &link).unwrap();
    assert!(executor::guard(&f.s, &f.c, &link).is_err());
    assert_eq!(f.scan().projects.len(), 1);
}

#[test]
fn defaults_system_roots_and_standalone_filter() {
    let f = Fixture::new();
    for name in [
        "Desktop",
        "Downloads",
        "Documents",
        "orca/projects",
        "CLionProjects",
        "Library",
        "CodeWorkspace",
        "单独",
        ".hidden",
    ] {
        let p = f.s.home.join(name);
        mkdir(&p);
        fs::write(p.join("go.mod"), "").unwrap();
    }
    let c = store::defaults(&f.s.home);
    assert_eq!(c.ai.provider, Provider::Deepseek);
    assert_eq!(c.ai.model, "deepseek-chat");
    assert_eq!(c.mode, Mode::Unified);
    assert!(c
        .scan_roots
        .iter()
        .any(|r| r.label == "Desktop" && r.enabled));
    assert_eq!(c.scan_roots.iter().filter(|r| !r.enabled).count(), 2);
    let report = scanner::scan(&c, &ScanReport::default(), |_| {});
    assert_eq!(report.projects.len(), 2);
    assert!(report.projects.iter().any(|p| p.name == "单独"));
}

#[test]
fn only_private_filenames_no_values() {
    let f = Fixture::new();
    for name in [
        ".env",
        ".env.dev",
        ".env.example",
        ".env.sample",
        ".env.template",
        "A.pem",
        "a.key",
        "b.p12",
        "db.sqlite",
        "c.sqlite3",
        "d.db",
    ] {
        fs::write(f.p.join(name), "MUST_STAY_PRIVATE").unwrap();
        if scanner::private(name) || scanner::database(name) {
            assert!(scanner::metadata_text(&f.p, name, 100).is_none());
        }
    }
    let report = f.scan();
    let p = &report.projects[0];
    assert_eq!(
        p.sensitive_files,
        [".env", ".env.dev", "A.pem", "a.key", "b.p12"]
    );
    assert_eq!(p.local_databases, ["c.sqlite3", "d.db", "db.sqlite"]);
    assert!(!serde_json::to_string(&report)
        .unwrap()
        .contains("MUST_STAY_PRIVATE"));
}

#[test]
fn artifacts_require_stack_and_nested_projects_stay_together() {
    let f = Fixture::new();
    for sub in ["plain", "rust", "maven", "gradle"] {
        let path = f.p.join(sub);
        for d in ["target", "build"] {
            mkdir(path.join(d));
            fs::write(path.join(d).join("x"), "abc").unwrap();
        }
        let file = match sub {
            "rust" => "Cargo.toml",
            "maven" => "pom.xml",
            "gradle" => "build.gradle.kts",
            _ => "package.json",
        };
        fs::write(path.join(file), "").unwrap();
    }
    mkdir(f.p.join("plain/.git"));
    symlink(&f.p, f.p.join("cycle")).unwrap();
    let report = f.scan();
    assert_eq!(report.projects.len(), 1);
    let p = &report.projects[0];
    assert!(p.risk_flags.contains(&RiskFlag::NestedGitRepo));
    assert_eq!(p.artifact_bytes, 12);
    assert_eq!(p.artifacts.len(), 4);
    assert_eq!(
        p.source_bytes,
        12 + fs::metadata(f.p.join("package.json")).unwrap().len()
    );
    assert!(p
        .artifacts
        .iter()
        .all(|a| !a.path.starts_with(f.p.join("plain"))));
}
#[test]
fn source_timestamp_and_ai_reuse() {
    let f = Fixture::new();
    let file = fs::File::open(f.p.join("package.json")).unwrap();
    file.set_modified(UNIX_EPOCH + Duration::from_secs(10000))
        .unwrap();
    let mut report = f.scan();
    report.projects[0].ai = Some(ai::parse(ANSWER, "test".into()).unwrap());
    f.s.update(&report).unwrap();
    mkdir(f.p.join("node_modules"));
    fs::write(f.p.join("node_modules/new"), "artifact").unwrap();
    mkdir(f.p.join("sub/.git"));
    fs::write(f.p.join("sub/.git/index"), "index").unwrap();
    let new = f.scan();
    assert_eq!(new.projects[0].source_last_modified, 10000000);
    assert_eq!(new.projects[0].artifact_bytes, 8);
    assert!(new.projects[0].ai.is_some());
    fs::write(f.p.join("source.ts"), "test").unwrap();
    assert!(f.scan().projects[0].ai.is_none());
}

#[test]
fn normalize_and_group_by_remote_or_suffix() {
    let f = Fixture::new();
    let remote = git_inspector::normalize("git@Example.com:org/app.git");
    assert_eq!(
        remote,
        git_inspector::normalize("https://example.com/org/app.git/")
    );
    assert_eq!(
        remote,
        git_inspector::normalize("ssh://git@example.com/org/app")
    );
    let mut ps = vec![f.scan().projects[0].clone(); 6];
    for (p, name) in
        ps.iter_mut()
            .zip(["one", "two", "two-v2", "two-copy", "two-backup-2", "other"])
    {
        p.name = name.into();
        p.id = name.into();
    }
    for p in &mut ps[..2] {
        p.git.normalized_remote = Some(remote.clone());
    }
    scanner::group(&mut ps);
    assert!(ps[0].duplicate_group_id.is_some());
    assert!(ps[..5]
        .iter()
        .all(|p| p.duplicate_group_id == ps[0].duplicate_group_id));
    assert!(ps[5].duplicate_group_id.is_none());
}

#[test]
fn git_status_no_index_lock_and_no_remote_credentials() {
    let f = Fixture::new();
    let git = |args: &[&str]| {
        assert!(Command::new("/usr/bin/git")
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgsign=false",
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.org"
            ])
            .args(args)
            .status()
            .unwrap()
            .success())
    };
    git(&["init", "-q"]);
    git(&[
        "remote",
        "add",
        "origin",
        "https://test:FAKE@example.org/user/repo.git",
    ]);
    git(&["add", "package.json"]);
    git(&["commit", "-qm", "测试标题"]);
    fs::write(f.p.join("package.json"), "{}").unwrap();
    fs::write(f.p.join("new.txt"), "new").unwrap();
    let g = git_inspector::inspect(&f.p, &git_inspector::LocalIdentity::default());
    assert!(!g.has_timeout_or_error, "{g:?}");
    assert_eq!(g.dirty_count, 1);
    assert_eq!(g.untracked_count, 1);
    assert!(!g.has_upstream);
    assert_eq!(g.recent_commit_subjects, ["测试标题"]);
    assert!(!serde_json::to_string(&g).unwrap().contains("FAKE"));
    assert!(!f.p.join(".git/index.lock").exists());
}

const ANSWER: &str = r#"{"summary":"示例","category":"lab","recommendedAction":"keep","reason":"用途明确","confidence":0.9}"#;
#[test]
fn limited_ai_brief_rejects_sensitive_readme_and_symlink() {
    let f = Fixture::new();
    for n in [".env", "README.db", "README.key"] {
        fs::write(f.p.join(n), "TOP_SECRET").unwrap();
    }
    symlink(f.p.join(".env"), f.p.join("README")).unwrap();
    fs::write(f.p.join("README.md"), "项目描述".repeat(900)).unwrap();
    let brief = ai::brief(&f.scan().projects[0]).unwrap().brief;
    assert!(brief.contains("简洁示例") && brief.contains("项目描述") && brief.contains("start"));
    assert!(
        !brief.contains("TOP_SECRET")
            && !brief.contains("DO NOT INCLUDE")
            && !brief.contains(".env")
    );
    assert!(brief.chars().count() <= 2500);
    assert_eq!(brief.matches("项目描述").count(), 300);
}
#[test]
fn ai_fenced_json_trailing_comma_and_import() {
    let f = Fixture::new();
    let wrapped = format!(
        "结果\n\x60\x60\x60json\n{}\n\x60\x60\x60",
        ANSWER.replace('}', ",}")
    );
    assert_eq!(
        ai::parse(&wrapped, "test".into()).unwrap().category,
        Category::Lab
    );
    assert!(ai::parse("}{", "test".into()).is_err());
    let mut v: serde_json::Value = serde_json::from_str(ANSWER).unwrap();
    v["projectId"] = id(&f.p).into();
    let file = f.s.home.join("analysis.json");
    fs::write(&file, serde_json::to_vec(&[v]).unwrap()).unwrap();
    let mut report = f.scan();
    ai::import(&mut report, &file).unwrap();
    assert_eq!(report.projects[0].ai.as_ref().unwrap().provider, "import");
}
#[test]
fn config_drops_plaintext_fields() {
    let f = Fixture::new();
    f.s.set_key(&f.c.ai, Some("FAKE_KEY".into())).unwrap();
    let present = f.s.key(&f.c.ai).unwrap().is_some();
    let mut v = serde_json::to_value(store::view(f.c.clone(), present)).unwrap();
    assert!(!v.to_string().contains("FAKE_KEY"));
    assert_eq!(v["ai"]["hasApiKey"], true);
    v["ai"]["apiKey"] = "FAKE_KEY".into();
    let config: AppConfig = serde_json::from_value(v).unwrap();
    f.s.save(&config).unwrap();
    let saved = fs::read_to_string(f.s.dir.join("config.json")).unwrap();
    assert!(!saved.contains("FAKE_KEY") && !saved.contains("hasApiKey"));
}

#[test]
fn secrets_are_private_and_isolated_by_provider_and_endpoint() {
    let f = Fixture::new();
    let path = f.s.dir.join("secrets.json");
    let service = |provider, url: &str| AiConfig {
        provider,
        base_url: url.into(),
        ..f.c.ai.clone()
    };
    let accounts = [
        f.c.ai.clone(),
        service(
            Provider::Gemini,
            "https://generativelanguage.googleapis.com/v1beta",
        ),
        service(Provider::OpenaiCompatible, "https://example.org/v1///"),
        service(Provider::OpenaiCompatible, "https://example.org/v2"),
    ];
    for (i, ai) in accounts.iter().enumerate() {
        assert_eq!(f.s.key(ai).unwrap(), None);
        f.s.set_key(ai, Some(format!(" fake-secret-{i} "))).unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let stored: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        stored,
        serde_json::json!({
            "deepseek": "fake-secret-0",
            "gemini": "fake-secret-1",
            "openai_compatible:https://example.org/v1": "fake-secret-2",
            "openai_compatible:https://example.org/v2": "fake-secret-3"
        })
    );
    let no_slash = service(Provider::OpenaiCompatible, "https://example.org/v1");
    assert_eq!(
        f.s.key(&no_slash).unwrap().as_deref(),
        Some("fake-secret-2")
    );
    for (i, ai) in accounts.iter().enumerate() {
        assert_eq!(f.s.key(ai).unwrap(), Some(format!("fake-secret-{i}")));
        f.s.set_key(ai, Some(format!("new-secret-{i}"))).unwrap();
    }
    f.s.save(&f.c).unwrap();
    assert!(!fs::read_to_string(f.s.dir.join("config.json"))
        .unwrap()
        .contains("secret-"));
    assert!(!f.s.dir.join("actions-log.jsonl").exists());
    assert!(!f.s.dir.join("inventory-cache.json").exists());
    for (i, ai) in accounts.iter().enumerate() {
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(f.s.key(ai).unwrap(), Some(format!("new-secret-{i}")));
        f.s.set_key(ai, None).unwrap();
        assert_eq!(f.s.key(ai).unwrap(), None);
    }
    f.s.set_key(&accounts[0], None).unwrap();
    assert!(!path.exists());
}

#[test]
fn secrets_reject_links_and_non_regular_files() {
    let f = Fixture::new();
    let path = f.s.dir.join("secrets.json");
    let target = f.s.home.join("other.json");
    let original = r#"{"deepseek":"other-key"}"#;
    let reject = || {
        assert!(f.s.key(&f.c.ai).is_err());
        assert!(f.s.set_key(&f.c.ai, Some("new-key".into())).is_err());
        assert!(f.s.set_key(&f.c.ai, None).is_err());
    };
    symlink(&target, &path).unwrap();
    reject();
    assert!(!target.exists());
    fs::write(&target, original).unwrap();
    reject();
    assert!(path.is_symlink());
    fs::remove_file(&path).unwrap();
    fs::hard_link(&target, &path).unwrap();
    reject();
    assert_eq!(fs::read_to_string(&target).unwrap(), original);
    fs::remove_file(&path).unwrap();
    mkdir(&path);
    reject();
}

#[test]
fn secrets_reject_invalid_input_without_leaking_or_overwriting_data() {
    let mut f = Fixture::new();
    let path = f.s.dir.join("secrets.json");
    assert!(f.s.set_key(&f.c.ai, Some("  ".into())).is_err());
    assert!(!path.exists());
    let invalid = r#""never-echo-this""#;
    fs::write(&path, invalid).unwrap();
    let error = f.s.key(&f.c.ai).unwrap_err();
    assert!(!error.to_string().contains("never-echo-this"));
    assert!(f.s.set_key(&f.c.ai, Some("replacement".into())).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), invalid);
    f.c.ai.provider = Provider::Ollama;
    assert_eq!(f.s.key(&f.c.ai).unwrap(), None);
    for value in [Some("unused".into()), None] {
        assert_eq!(
            f.s.set_key(&f.c.ai, value).unwrap_err().to_string(),
            "Ollama 无需 API Key"
        );
    }
}

#[test]
fn dry_run_and_risk_confirmation_are_side_effect_free() {
    let f = Fixture::new();
    mkdir(f.p.join("node_modules"));
    fs::write(f.p.join("node_modules/lib"), "1234").unwrap();
    let mut a = f.plan();
    a.risk_confirmed = false;
    a.artifact_paths.push(f.p.join("node_modules"));
    let before = fs::read(f.s.dir.join("inventory-cache.json")).unwrap();
    let item = &executor::execute(&f.s, &[a.clone()], true).unwrap().items[0];
    assert_eq!(item.destination, Some(f.dest()));
    assert_eq!(item.estimated_bytes, 4);
    assert!(item.requires_confirmation);
    assert!(executor::execute(&f.s, &[a], false).is_err());
    assert!(!f.c.target_dir.exists() && !f.s.dir.join("actions-log.jsonl").exists());
    assert!(f.p.join("node_modules/lib").exists());
    assert_eq!(
        before,
        fs::read(f.s.dir.join("inventory-cache.json")).unwrap()
    );
}
#[test]
fn conflict_prevents_clean_before_move() {
    let f = Fixture::new();
    mkdir(f.p.join("node_modules"));
    let mut a = f.plan();
    a.artifact_paths.push(f.p.join("node_modules"));
    mkdir(f.dest());
    let preview = executor::execute(&f.s, &[a.clone()], true).unwrap();
    assert!(preview.items[0].conflict.is_some());
    assert!(executor::execute(&f.s, &[a], false).is_err());
    assert!(f.p.join("node_modules").exists());
}
#[test]
fn move_undo_and_index_with_audit() {
    let f = Fixture::new();
    let report = executor::execute(&f.s, &[f.plan()], false).unwrap();
    assert!(f.dest().join("package.json").exists() && !f.p.exists());
    let log = &report.logs[0];
    assert!(log.undoable);
    let index = executor::index(&f.s).unwrap();
    assert_eq!(index, f.c.target_dir.join("INDEX.md"));
    assert!(fs::read_to_string(index)
        .unwrap()
        .contains("active/中文项目"));
    mkdir(&f.p);
    assert!(executor::undo(&f.s, &log.id).is_err());
    fs::rename(&f.p, f.root.join("占位")).unwrap();
    assert_eq!(
        executor::undo(&f.s, &log.id).unwrap().status,
        Status::Success
    );
    assert!(f.p.join("package.json").exists() && !f.dest().exists());
    assert!(executor::undo(&f.s, &log.id).is_err());
    let logs = f.s.logs().unwrap();
    assert_eq!(logs.len(), 2);
    assert!(!logs[0].undoable);
    assert_eq!(
        fs::read_to_string(f.s.dir.join("actions-log.jsonl"))
            .unwrap()
            .lines()
            .count(),
        2
    );
}
#[test]
fn disallow_arbitrary_artifacts_and_replaced_project() {
    let f = Fixture::new();
    let mut plan = f.plan();
    plan.artifact_paths.push(f.p.join("src"));
    mkdir(&plan.artifact_paths[0]);
    assert!(executor::execute(&f.s, &[plan.clone()], false).is_err());
    plan.artifact_paths.clear();
    fs::rename(&f.p, f.root.join("old")).unwrap();
    mkdir(&f.p);
    assert!(executor::execute(&f.s, &[plan], false).is_err());
}
#[test]
fn ignore_only_changes_app_state() {
    let mut f = Fixture::new();
    let mut a = f.plan();
    a.action = Action::Ignore;
    executor::execute(&f.s, &[a], false).unwrap();
    f.c = f.s.config().unwrap();
    assert!(f.p.is_dir() && f.scan().projects.is_empty());
}
#[test]
fn permission_denied_and_bad_root_do_not_hide_other_results() {
    let mut f = Fixture::new();
    let path = f.s.home.join("Desktop");
    let mut warnings = vec![];
    scanner::warn(
        &mut warnings,
        &path,
        std::io::Error::from_raw_os_error(libc::EPERM),
    );
    assert_eq!(warnings[0].kind, WarningKind::PermissionDenied);
    assert_eq!(warnings[0].path, path);
    f.c.scan_roots.push(ScanRoot {
        path,
        label: "Desktop".into(),
        group: Group::System,
        depth: 1,
        enabled: true,
    });
    let report = f.scan();
    assert!(!report.warnings.is_empty());
    assert_eq!(report.projects.len(), 1);
}
#[test]
fn cross_volume_copy_step_verifies_tree_without_trashing() {
    let f = Fixture::new();
    symlink("package.json", f.p.join("relative")).unwrap();
    let to = f.s.home.join("复制目标");
    executor::copy_verified(&f.p, &to).unwrap();
    assert_eq!(
        fs::read_link(to.join("relative")).unwrap(),
        Path::new("package.json")
    );
    assert!(f.p.exists() && to.join("package.json").is_file());
    assert!(executor::copy_verified(&f.p, &to).is_err());
}
#[test]
fn archive_in_place_and_duplicate_actions() {
    let mut f = Fixture::new();
    f.c.mode = Mode::InPlace;
    f.s.save(&f.c).unwrap();
    let mut a = f.plan();
    a.category = Some(Category::Archive);
    let preview = executor::execute(&f.s, &[a.clone(), a], true).unwrap();
    let to = f
        .root
        .join("archive")
        .join(chrono::Local::now().format("%Y").to_string())
        .join("中文项目");
    assert_eq!(preview.items[0].destination, Some(to));
    assert!(preview.items[1].conflict.is_some());
    assert!(!f.root.join("archive").exists());
}
#[test]
fn index_preserves_unrelated_markdown() {
    let f = Fixture::new();
    mkdir(&f.c.target_dir);
    let p = f.c.target_dir.join("INDEX.md");
    fs::write(&p, "原始内容").unwrap();
    assert!(executor::index(&f.s).is_err());
    assert_eq!(fs::read_to_string(p).unwrap(), "原始内容");
}

#[test]
fn manual_category_create_and_override_preserve_assessment() {
    let f = Fixture::new();
    let plan = f.plan();
    let set = |category| {
        super::commands::set_category(&f.s, &plan.project_id, category)
            .unwrap()
            .ai
            .unwrap()
    };
    let created = set(Category::Archive);
    assert_eq!(created.provider, "manual");
    assert_eq!(created.category, Category::Archive);
    assert_eq!(created.reason, "手动分类");
    assert_eq!(created.recommended_action, Recommendation::Keep);
    assert_eq!(created.confidence, 1.0);
    assert!(created.summary.is_empty());
    let mut report = f.s.cache().unwrap();
    assert_eq!(
        report.projects[0].ai.as_ref().unwrap().category,
        Category::Archive
    );
    let mut expected = ai::parse(ANSWER, "deepseek".into()).unwrap();
    report.projects[0].ai = Some(expected.clone());
    f.s.update(&report).unwrap();
    expected.category = Category::Active;
    let value = serde_json::to_value(expected).unwrap();
    assert_eq!(serde_json::to_value(set(Category::Active)).unwrap(), value);
    assert_eq!(
        serde_json::to_value(&f.s.cache().unwrap().projects[0].ai).unwrap(),
        value
    );
}

#[test]
fn meta_single_and_legacy_cache() {
    let f = Fixture::new();
    let mut legacy = serde_json::to_value(f.scan()).unwrap();
    legacy["projects"][0]
        .as_object_mut()
        .unwrap()
        .remove("meta");
    fs::write(f.s.dir.join("inventory-cache.json"), legacy.to_string()).unwrap();
    let pid = id(&f.p);
    assert_eq!(f.s.cache().unwrap().projects[0].meta.rating, 0);
    let patch=serde_json::from_str(r#"{"tags":[" 开发 ","","开发","试验"],"rating":5,"note":"中文 | 说明","category":"active"}"#).unwrap();
    let updated = super::commands::patch_one(&f.s, &pid, patch).unwrap();
    assert_eq!(updated.meta.tags, ["开发", "试验"]);
    assert_eq!(updated.ai.unwrap().category, Category::Active);
    let index = fs::read_to_string(executor::index(&f.s).unwrap()).unwrap();
    assert!(index.contains("★★★★★") && index.contains("#开发") && index.contains(r"中文 \| 说明"));
}
#[test]
fn meta_batch_add_remove_and_atomic_validation() {
    let f = Fixture::new();
    mkdir(f.root.join("second"));
    fs::write(f.root.join("second/go.mod"), "").unwrap();
    let report = f.scan();
    f.s.update(&report).unwrap();
    let ids: Vec<_> = report.projects.iter().map(|p| p.id.clone()).collect();
    assert_eq!(ids.len(), 2);
    let patch = |text| super::commands::patch_many(&f.s, &ids, serde_json::from_str(text).unwrap());
    patch(r#"{"tags":["A","B"]}"#).unwrap();
    let rows =
        patch(r#"{"addTags":["C","C"," D "],"removeTags":["B ","D"],"category":"lab","rating":3}"#)
            .unwrap();
    assert!(rows.iter().all(|p| p.meta.tags == ["A", "C"]
        && p.meta.rating == 3
        && p.ai.as_ref().unwrap().category == Category::Lab));
    let before = fs::read(f.s.dir.join("inventory-cache.json")).unwrap();
    assert!(patch(r#"{"rating":6}"#).is_err());
    for invalid in [
        MetaPatch {
            tags: Some(vec!["字".repeat(33)]),
            ..Default::default()
        },
        MetaPatch {
            add_tags: Some((0..30).map(|i| i.to_string()).collect()),
            ..Default::default()
        },
        MetaPatch {
            note: Some("文".repeat(4001)),
            ..Default::default()
        },
    ] {
        assert!(super::commands::patch_many(&f.s, &ids, invalid).is_err());
    }
    assert!(super::commands::patch_many(
        &f.s,
        &[ids[0].clone(), "missing".into()],
        MetaPatch {
            rating: Some(0),
            ..Default::default()
        }
    )
    .is_err());
    assert_eq!(
        before,
        fs::read(f.s.dir.join("inventory-cache.json")).unwrap()
    );
}
#[test]
fn rescan_keeps_meta_and_manual_classification() {
    let f = Fixture::new();
    let a = f.plan();
    super::commands::patch_one(
        &f.s,
        &a.project_id,
        MetaPatch {
            tags: Some(vec!["收藏".into()]),
            note: Some("项目背景".into()),
            rating: Some(4),
            category: Some(Category::Refs),
            ..Default::default()
        },
    )
    .unwrap();
    let file = fs::File::open(f.p.join("package.json")).unwrap();
    file.set_modified(UNIX_EPOCH + Duration::from_secs(20000))
        .unwrap();
    let changed = f.scan();
    let p = &changed.projects[0];
    assert_eq!(p.meta.note, "项目背景");
    assert_eq!(p.meta.rating, 4);
    assert_eq!(p.ai.as_ref().unwrap().category, Category::Refs);
    fs::rename(&f.p, f.root.join("renamed")).unwrap();
    assert_eq!(f.scan().projects[0].meta.tags, ["收藏"]);
}
#[test]
fn quick_look_readme_is_bounded_and_rejects_links() {
    let f = Fixture::new();
    let a = f.plan();
    let read = || super::commands::readme(&f.s, &a.project_id).unwrap();
    assert_eq!(read(), "");
    let secret = f.p.join(".env");
    fs::write(&secret, "PRIVATE").unwrap();
    symlink(&secret, f.p.join("README.md")).unwrap();
    fs::hard_link(&secret, f.p.join("README.txt")).unwrap();
    fs::write(f.p.join("README.key"), "PRIVATE").unwrap();
    assert_eq!(read(), "");
    fs::write(f.p.join("Readme.rst"), "你".repeat(8000)).unwrap();
    assert_eq!(read(), "你".repeat(6000));
}

#[test]
fn extract_owner_and_github_repo_formats() {
    for (url, expected) in [
        ("https://github.com/demo-old/projTidy.git", Some("demo-old")),
        (
            "https://user:token@github.com/Vercel/next.js.git?ref=main#x",
            Some("Vercel"),
        ),
        ("git@github.com:demo-old/projTidy.git", Some("demo-old")),
        (
            "ssh://git@gitlab.com:2222/group/sub/repo.git",
            Some("group"),
        ),
        ("https://gitee.com/myorg/demo", Some("myorg")),
        ("git@gitlab.company.io:team/sub/service", Some("team")),
        ("file:///tmp/repo.git", None),
        ("/Users/dev/repo", None),
        ("https://github.com/only-owner", None),
        ("", None),
    ] {
        assert_eq!(
            git_inspector::extract_owner(url).as_deref(),
            expected,
            "url={url}"
        );
    }
    assert_eq!(
        git_inspector::extract_github_repo("github.com/demo-old/projtidy"),
        Some(("demo-old".into(), "projtidy".into()))
    );
    assert_eq!(
        git_inspector::extract_github_repo("gitee.com/demo-old/projtidy"),
        None
    );
    assert_eq!(git_inspector::extract_github_repo("github.com/a/b/c"), None);
    assert_eq!(git_inspector::extract_github_repo("github.com/a\"/b"), None);
}

#[test]
fn classify_origin_all_branches() {
    let owners = vec!["demo-old".to_string()];

    // Non-git directory
    let non_git = GitHealth::default();
    assert_eq!(
        git_inspector::classify_origin(&non_git, &owners, None),
        (RepoOrigin::Own, "本地目录（无 Git）".into())
    );

    // Local git without remote
    let local_git = GitHealth {
        is_repo: true,
        ..Default::default()
    };
    assert_eq!(
        git_inspector::classify_origin(&local_git, &owners, None),
        (RepoOrigin::Own, "本地 Git 仓库（无远程）".into())
    );

    // Owner matches mine -> Own
    let mine = GitHealth {
        is_repo: true,
        remote_url: Some("https://github.com/Demo-Old/app.git".into()),
        remote_owner: Some("Demo-Old".into()),
        root_author_is_self: Some(true),
        author_match_ratio: Some(0.9),
        ..Default::default()
    };
    assert_eq!(
        git_inspector::classify_origin(&mine, &owners, None),
        (RepoOrigin::Own, "远程归属 Demo-Old".into())
    );

    // Owner matches mine but history is mostly external -> suspected Fork
    let suspected_fork = GitHealth {
        root_author_is_self: Some(false),
        author_match_ratio: Some(0.1),
        ..mine.clone()
    };
    let (origin, reason) = git_inspector::classify_origin(&suspected_fork, &owners, None);
    assert_eq!(origin, RepoOrigin::Fork);
    assert!(reason.contains("疑似 Fork"));

    // GitHub verified false overrides heuristic
    let verified_own = GitHealth {
        github_fork: Some(false),
        ..suspected_fork.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&verified_own, &owners, None),
        (RepoOrigin::Own, "GitHub 核验为自有仓库（Demo-Old）".into())
    );

    // GitHub verified true with parent
    let verified_fork = GitHealth {
        github_fork: Some(true),
        github_parent: Some("vuejs/core".into()),
        ..mine.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&verified_fork, &owners, None),
        (
            RepoOrigin::Fork,
            "GitHub 核验为 Fork（源自 vuejs/core）".into()
        )
    );

    // Upstream remote present -> Fork
    let with_upstream = GitHealth {
        upstream_url: Some("https://github.com/vuejs/core.git".into()),
        ..mine.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&with_upstream, &owners, None),
        (RepoOrigin::Fork, "检测到 upstream 上游仓库".into())
    );

    // External owner -> ThirdParty
    let third_party = GitHealth {
        is_repo: true,
        remote_url: Some("https://github.com/vercel/next.js.git".into()),
        remote_owner: Some("vercel".into()),
        ..Default::default()
    };
    assert_eq!(
        git_inspector::classify_origin(&third_party, &owners, None),
        (RepoOrigin::ThirdParty, "外部仓库（归属 vercel）".into())
    );

    // Empty my_owners fallbacks
    let self_commits = GitHealth {
        root_author_is_self: Some(true),
        author_match_ratio: Some(0.6),
        ..third_party.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&self_commits, &[], None).0,
        RepoOrigin::Own
    );
    let zero_self = GitHealth {
        root_author_is_self: Some(false),
        author_match_ratio: Some(0.0),
        ..third_party.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&zero_self, &[], None),
        (RepoOrigin::ThirdParty, "克隆自 vercel（非本机提交）".into())
    );
    let unknown = GitHealth {
        root_author_is_self: Some(false),
        author_match_ratio: Some(0.2),
        ..third_party.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&unknown, &[], None).0,
        RepoOrigin::Unknown
    );

    // Manual override always takes precedence
    assert_eq!(
        git_inspector::classify_origin(&verified_fork, &owners, Some(RepoOrigin::Own)),
        (RepoOrigin::Own, "手动标记".into())
    );
    assert_eq!(
        git_inspector::classify_origin(&mine, &owners, Some(RepoOrigin::ThirdParty)),
        (RepoOrigin::ThirdParty, "手动标记".into())
    );
}

#[test]
fn git_inspect_origin_owner_upstream_and_author_ratio() {
    let f = Fixture::new();
    let git = |name: &str, email: &str, args: &[&str]| {
        assert!(Command::new("/usr/bin/git")
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgsign=false",
                "-c",
                &format!("user.name={name}"),
                "-c",
                &format!("user.email={email}"),
            ])
            .args(args)
            .status()
            .unwrap()
            .success())
    };
    git("Other", "other@example.com", &["init", "-q"]);
    git(
        "Other",
        "other@example.com",
        &[
            "remote",
            "add",
            "origin",
            "https://tok:SECRET@github.com/demo-old/demo.git",
        ],
    );
    git(
        "Other",
        "other@example.com",
        &[
            "remote",
            "add",
            "upstream",
            "https://u:UPSECRET@github.com/org/demo.git",
        ],
    );
    git("Other", "other@example.com", &["add", "package.json"]);
    git("Other", "other@example.com", &["commit", "-qm", "init"]);
    fs::write(f.p.join("a.txt"), "1").unwrap();
    git("Me", "me@example.com", &["add", "a.txt"]);
    git("Me", "me@example.com", &["commit", "-qm", "self change"]);
    fs::write(f.p.join("b.txt"), "2").unwrap();
    git("Other", "other@example.com", &["add", "b.txt"]);
    git("Other", "other@example.com", &["commit", "-qm", "other 2"]);
    fs::write(f.p.join("c.txt"), "3").unwrap();
    git("Other", "other@example.com", &["add", "c.txt"]);
    git("Other", "other@example.com", &["commit", "-qm", "other 3"]);

    let local = git_inspector::LocalIdentity {
        names: vec!["me".into()],
        emails: vec!["me@example.com".into()],
    };
    let g = git_inspector::inspect(&f.p, &local);
    assert!(!g.has_timeout_or_error, "{g:?}");
    assert_eq!(g.remote_owner.as_deref(), Some("demo-old"));
    assert_eq!(
        g.upstream_url.as_deref(),
        Some("https://github.com/org/demo.git")
    );
    assert!(!g.upstream_url.as_deref().unwrap().contains("UPSECRET"));
    assert_eq!(g.root_author_is_self, Some(false));
    assert!((g.author_match_ratio.unwrap() - 0.25).abs() < 0.01);
    assert!(!f.p.join(".git/index.lock").exists());

    // Without upstream, owner=demo-old with root_author=false & ratio=0.25 (<0.3) -> suspected Fork
    let mut no_upstream = g.clone();
    no_upstream.upstream_url = None;
    let (origin, reason) = git_inspector::classify_origin(&no_upstream, &["demo-old".into()], None);
    assert_eq!(origin, RepoOrigin::Fork);
    assert!(reason.contains("疑似 Fork"));
}

#[test]
fn git_inspect_empty_local_identity_leaves_author_stats_none() {
    let f = Fixture::new();
    let git = |args: &[&str]| {
        assert!(Command::new("/usr/bin/git")
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgsign=false",
                "-c",
                "user.name=Someone",
                "-c",
                "user.email=s@example.com",
            ])
            .args(args)
            .status()
            .unwrap()
            .success())
    };
    git(&["init", "-q"]);
    git(&["add", "package.json"]);
    git(&["commit", "-qm", "init"]);
    let g = git_inspector::inspect(&f.p, &git_inspector::LocalIdentity::default());
    assert_eq!(g.author_match_ratio, None);
    assert_eq!(g.root_author_is_self, None);
}

#[test]
fn meta_origin_override_set_clear_and_rescan_keeps() {
    let f = Fixture::new();
    let a = f.plan();

    // Omitting originOverride leaves it untouched
    let omitted: MetaPatch = serde_json::from_str(r#"{"rating":2}"#).unwrap();
    assert_eq!(omitted.origin_override, None);

    // Setting originOverride persists and overrides origin
    let set_patch: MetaPatch = serde_json::from_str(r#"{"originOverride":"fork"}"#).unwrap();
    assert_eq!(set_patch.origin_override, Some(Some(RepoOrigin::Fork)));
    let updated = super::commands::patch_one(&f.s, &a.project_id, set_patch).unwrap();
    assert_eq!(updated.meta.origin_override, Some(RepoOrigin::Fork));
    assert_eq!(updated.repo_origin, RepoOrigin::Fork);
    assert_eq!(updated.origin_reason, "手动标记");

    // Omitting keeps existing override
    let keep = super::commands::patch_one(&f.s, &a.project_id, omitted).unwrap();
    assert_eq!(keep.meta.origin_override, Some(RepoOrigin::Fork));
    assert_eq!(keep.repo_origin, RepoOrigin::Fork);

    // Rescan keeps override
    let rescanned = f.scan();
    assert_eq!(
        rescanned.projects[0].meta.origin_override,
        Some(RepoOrigin::Fork)
    );
    assert_eq!(rescanned.projects[0].repo_origin, RepoOrigin::Fork);

    // Passing null clears override back to auto-detection
    let clear_patch: MetaPatch = serde_json::from_str(r#"{"originOverride":null}"#).unwrap();
    assert_eq!(clear_patch.origin_override, Some(None));
    let cleared = super::commands::patch_one(&f.s, &a.project_id, clear_patch).unwrap();
    assert_eq!(cleared.meta.origin_override, None);
    assert_eq!(cleared.repo_origin, RepoOrigin::Own);
    assert_eq!(cleared.origin_reason, "本地目录（无 Git）");
}

#[test]
fn rescan_inherits_github_fork_when_remote_matches() {
    let f = Fixture::new();
    let git = |args: &[&str]| {
        assert!(Command::new("/usr/bin/git")
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgsign=false"
            ])
            .args(args)
            .status()
            .unwrap()
            .success())
    };
    git(&["init", "-q"]);
    git(&[
        "remote",
        "add",
        "origin",
        "https://github.com/demo-old/my-fork.git",
    ]);

    let mut report = f.scan();
    report.projects[0].git.github_fork = Some(true);
    report.projects[0].git.github_parent = Some("upstream/original".into());
    report.projects[0].git.upstream_url = Some("https://github.com/upstream/original".into());
    f.s.update(&report).unwrap();

    // Same remote inherits github verification
    let next = f.scan();
    let p = &next.projects[0];
    assert_eq!(p.git.github_fork, Some(true));
    assert_eq!(p.git.github_parent.as_deref(), Some("upstream/original"));
    assert_eq!(p.repo_origin, RepoOrigin::Fork);
    assert!(p.origin_reason.contains("upstream/original"));

    // Changing remote drops cached github verification
    git(&[
        "remote",
        "set-url",
        "origin",
        "https://github.com/demo-old/brand-new.git",
    ]);
    let changed = f.scan();
    assert_eq!(changed.projects[0].git.github_fork, None);
    assert_eq!(changed.projects[0].git.github_parent, None);
}

#[test]
fn config_my_git_owners_legacy_compat_and_validation() {
    let f = Fixture::new();
    let mut legacy = serde_json::to_value(&f.c).unwrap();
    legacy.as_object_mut().unwrap().remove("myGitOwners");
    fs::write(f.s.dir.join("config.json"), legacy.to_string()).unwrap();
    assert!(f.s.config().unwrap().my_git_owners.is_empty());

    let cfg = store::defaults_with_owners(&f.s.home, vec!["demo-old".into()]);
    assert_eq!(cfg.my_git_owners, ["demo-old"]);

    assert_eq!(
        git_inspector::normalize_owners(&[
            "  Demo-Old ".into(),
            "demo-old".into(),
            "".into(),
            "MyOrg".into()
        ])
        .unwrap(),
        vec!["demo-old", "myorg"]
    );
    assert!(git_inspector::normalize_owners(&["bad name".into()]).is_err());
    let too_many: Vec<String> = (0..51).map(|i| format!("user{i}")).collect();
    assert!(git_inspector::normalize_owners(&too_many).is_err());
}

#[test]
fn reclassify_report_and_legacy_inventory_cache() {
    let f = Fixture::new();
    let mut legacy = serde_json::to_value(f.scan()).unwrap();
    let obj = legacy["projects"][0].as_object_mut().unwrap();
    obj.remove("repoOrigin");
    obj.remove("originReason");
    let git_obj = obj["git"].as_object_mut().unwrap();
    for k in [
        "remoteOwner",
        "upstreamUrl",
        "githubFork",
        "githubParent",
        "authorMatchRatio",
        "rootAuthorIsSelf",
    ] {
        git_obj.remove(k);
    }
    fs::write(f.s.dir.join("inventory-cache.json"), legacy.to_string()).unwrap();
    let mut report = f.s.cache().unwrap();
    assert_eq!(report.projects[0].repo_origin, RepoOrigin::Unknown);

    report.projects[0].git.is_repo = true;
    report.projects[0].git.remote_url = Some("https://github.com/demo-old/proj.git".into());
    report.projects[0].git.remote_owner = Some("demo-old".into());
    scanner::reclassify(&mut report, &["demo-old".into()]);
    assert_eq!(report.projects[0].repo_origin, RepoOrigin::Own);
    scanner::reclassify(&mut report, &["someone_else".into()]);
    assert_eq!(report.projects[0].repo_origin, RepoOrigin::ThirdParty);
}

#[test]
fn gh_auth_status_parsing_and_renamed_owner_support() {
    let status_out = "\
github.com
  ✓ Logged in to github.com account demo-old (keyring)
  - Active account: true
  - Git operations protocol: https
  ✓ Logged in to github.com as oldname (oauth_token)
";
    let accounts = git_inspector::parse_gh_auth_accounts(status_out);
    assert!(accounts.contains(&"demo-old".to_string()));
    assert!(accounts.contains(&"oldname".to_string()));

    // Both old (demo-old) and new (demo-new) owners classify as Own
    let owners = vec!["demo-new".to_string(), "demo-old".to_string()];
    let old_repo = GitHealth {
        is_repo: true,
        remote_url: Some("https://github.com/demo-old/legacy.git".into()),
        remote_owner: Some("demo-old".into()),
        ..Default::default()
    };
    let new_repo = GitHealth {
        is_repo: true,
        remote_url: Some("https://github.com/demo-new/fresh.git".into()),
        remote_owner: Some("demo-new".into()),
        ..Default::default()
    };
    assert_eq!(
        git_inspector::classify_origin(&old_repo, &owners, None).0,
        RepoOrigin::Own
    );
    assert_eq!(
        git_inspector::classify_origin(&new_repo, &owners, None).0,
        RepoOrigin::Own
    );
}

#[test]
fn jetbrains_xml_detect_strip_backup_and_running_skip() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let jb = home.join("Library/Application Support/JetBrains");
    let ws_opts = jb.join("WebStorm2026.2/options");
    mkdir(&ws_opts);
    let xml_path = ws_opts.join("recentProjects.xml");
    let target = home.join("WebstormProjects/中文项目");
    let other = home.join("WebstormProjects/keep-me");
    let xml = r#"<application>
  <component name="RecentProjectsManager">
    <option name="additionalInfo">
      <map>
        <entry key="$USER_HOME$/WebstormProjects/中文项目">
          <value>
            <RecentProjectMetaInfo frameTitle="中文项目" projectWorkspaceId="abc">
              <option name="activationTimestamp" value="1770968245093" />
            </RecentProjectMetaInfo>
          </value>
        </entry>
        <entry key="$USER_HOME$/WebstormProjects/keep-me">
          <value>
            <RecentProjectMetaInfo frameTitle="keep-me" projectWorkspaceId="def">
              <option name="activationTimestamp" value="1770968245099" />
            </RecentProjectMetaInfo>
          </value>
        </entry>
      </map>
    </option>
    <option name="lastOpenedProject" value="$USER_HOME$/WebstormProjects/中文项目" />
    <option name="lastProjectLocation" value="$USER_HOME$/WebstormProjects" />
  </component>
</application>
"#;
    fs::write(&xml_path, xml).unwrap();

    // Detection when not running
    let detected = ide_links::collect_jetbrains_from(&jb, home, |_, _| false);
    let norm_target = ide_links::norm_path_str(&target.to_string_lossy());
    let norm_other = ide_links::norm_path_str(&other.to_string_lossy());
    assert_eq!(detected[&norm_target].len(), 1);
    assert_eq!(detected[&norm_target][0].ide, "WebStorm 2026.2");
    assert_eq!(detected[&norm_target][0].kind, IdeKind::Jetbrains);
    assert!(detected[&norm_target][0].cleanable);
    assert!(!detected[&norm_target][0].running);
    assert_eq!(detected[&norm_other].len(), 1);

    // Running == true skips safely and never touches XML or creates backup
    let skipped =
        ide_links::cleanup_jetbrains_file(&xml_path, &target, home, true, "WebStorm 2026.2");
    assert_eq!(skipped.status, ide_links::IdeCleanupStatus::Skipped);
    assert!(skipped.message.contains("正在运行"));
    assert_eq!(fs::read_to_string(&xml_path).unwrap(), xml);
    assert!(!PathBuf::from(format!("{}.projtidy.bak", xml_path.to_string_lossy())).exists());

    // Running == false creates .projtidy.bak, strips target entries, preserves keep-me & valid XML
    let cleaned =
        ide_links::cleanup_jetbrains_file(&xml_path, &target, home, false, "WebStorm 2026.2");
    assert_eq!(cleaned.status, ide_links::IdeCleanupStatus::Cleaned);
    let backup = PathBuf::from(format!("{}.projtidy.bak", xml_path.to_string_lossy()));
    assert!(backup.is_file());
    assert_eq!(fs::read_to_string(&backup).unwrap(), xml);

    let after = fs::read_to_string(&xml_path).unwrap();
    roxmltree::Document::parse(&after).expect("updated XML must remain valid");
    assert!(!after.contains("中文项目"));
    assert!(!after.contains("lastOpenedProject"));
    assert!(after.contains("keep-me"));
    assert!(after.contains("projectWorkspaceId=\"def\""));
    assert!(after.contains("lastProjectLocation"));
}

#[test]
fn vscode_sqlite_detect_update_backup_and_running_skip() {
    let dir = tempfile::tempdir().unwrap();
    let db_dir = dir.path().join("Trae/User/globalStorage");
    mkdir(&db_dir);
    let db_path = db_dir.join("state.vscdb");
    let target = dir.path().join("projects/飞书工具");
    let keep = dir.path().join("projects/alpha-app");
    // URL-encoded UTF-8 for "飞书工具"
    let encoded_target = format!(
        "file://{}/projects/%E9%A3%9E%E4%B9%A6%E5%B7%A5%E5%85%B7",
        dir.path().to_string_lossy()
    );
    let keep_uri = format!("file://{}", keep.to_string_lossy());
    let payload = serde_json::json!({
        "entries": [
            { "folderUri": encoded_target },
            { "folderUri": keep_uri },
            { "fileUri": format!("file://{}/notes.md", dir.path().to_string_lossy()) }
        ]
    });
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute("CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB)", [])
            .unwrap();
        conn.execute(
            "INSERT INTO ItemTable (key, value) VALUES (?1, ?2)",
            [
                "history.recentlyOpenedPathsList",
                &serde_json::to_string(&payload).unwrap(),
            ],
        )
        .unwrap();
    }

    // Detection decodes percent-encoded Chinese folderUri accurately
    let detected = ide_links::collect_vscode_from("Trae", &db_path, false);
    let norm_target = ide_links::norm_path_str(&target.to_string_lossy());
    let norm_keep = ide_links::norm_path_str(&keep.to_string_lossy());
    assert!(detected.contains_key(&norm_target));
    assert!(detected.contains_key(&norm_keep));
    assert_eq!(detected[&norm_target].kind, IdeKind::VscodeFamily);
    assert!(detected[&norm_target].cleanable);

    // Running == true skips without altering DB or creating backup
    let skipped = ide_links::cleanup_vscode_file(&db_path, &target, true, "Trae");
    assert_eq!(skipped.status, ide_links::IdeCleanupStatus::Skipped);
    assert!(skipped.message.contains("正在运行"));
    let backup = PathBuf::from(format!("{}.projtidy.bak", db_path.to_string_lossy()));
    assert!(!backup.exists());

    // Running == false backs up DB and removes only the matching folderUri
    let cleaned = ide_links::cleanup_vscode_file(&db_path, &target, false, "Trae");
    assert_eq!(cleaned.status, ide_links::IdeCleanupStatus::Cleaned);
    assert!(backup.is_file());

    let conn =
        rusqlite::Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
    let raw: String = conn
        .query_row(
            "SELECT value FROM ItemTable WHERE key = 'history.recentlyOpenedPathsList'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let updated: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let entries = updated["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["folderUri"].as_str(), Some(keep_uri.as_str()));
    assert!(entries[1].get("fileUri").is_some());
}

#[test]
fn orca_json_parse_filters_hidden_and_flags_active_agents() {
    let repos_json = r#"{
      "ok": true,
      "result": {
        "repos": [
          { "id": "repo-active", "path": "/tmp/ws/live-proj/", "displayName": "live-proj", "hiddenAt": null },
          { "id": "repo-idle", "path": "/tmp/ws/idle-proj", "displayName": "idle-proj" },
          { "id": "repo-hidden", "path": "/tmp/ws/old-proj", "displayName": "old-proj", "hiddenAt": 1790000000000 }
        ]
      }
    }"#;
    let worktrees_json = r#"{
      "ok": true,
      "result": {
        "worktrees": [
          {
            "repoId": "repo-active",
            "isArchived": false,
            "agents": [
              { "state": "working" },
              { "state": "exited" },
              { "state": "closed" }
            ]
          },
          {
            "repoId": "repo-active",
            "isArchived": true,
            "agents": [ { "state": "working" } ]
          },
          {
            "repoId": "repo-idle",
            "isArchived": false,
            "agents": [ { "state": "closed" }, { "state": "done" } ]
          }
        ]
      }
    }"#;

    let map = ide_links::parse_orca_repos(repos_json, Some(worktrees_json));
    assert!(!map.contains_key("/tmp/ws/old-proj"));
    let live = &map["/tmp/ws/live-proj"];
    assert_eq!(live.kind, IdeKind::Orca);
    assert_eq!(live.record_id, "repo-active");
    assert_eq!(live.active_worktrees, 1);
    assert_eq!(live.active_agents, 1);
    assert!(!live.cleanable);
    assert!(live.note.contains("1 个活跃 Agent"));

    let idle = &map["/tmp/ws/idle-proj"];
    assert_eq!(idle.active_worktrees, 1);
    assert_eq!(idle.active_agents, 0);
    assert!(idle.cleanable);

    // Backwards-compatibility: old PlannedAction / ProjectRecord JSON without Phase 6 fields
    let old_planned: PlannedAction = serde_json::from_str(
        r#"{"projectId":"p1","action":"trash_project","category":null,"artifactPaths":[],"riskConfirmed":false}"#,
    )
    .unwrap();
    assert!(!old_planned.clean_ide_links);

    // Scanner flags HasActiveIdeSession when a matched Orca link has active_agents > 0
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let root_dir = base.join("projects");
    let proj_dir = root_dir.join("active-orca");
    mkdir(&proj_dir);
    fs::write(proj_dir.join("package.json"), r#"{"name":"active-orca"}"#).unwrap();
    let mut cfg = store::defaults(&base);
    cfg.scan_roots = vec![ScanRoot {
        path: root_dir,
        label: "test".into(),
        group: Group::Custom,
        enabled: true,
        depth: 1,
    }];
    let norm_proj = ide_links::norm_path_str(&proj_dir.to_string_lossy());
    let orca_repos = serde_json::json!({
        "ok": true,
        "result": { "repos": [ { "id": "r1", "path": norm_proj, "hiddenAt": null } ] }
    })
    .to_string();
    let orca_wt = serde_json::json!({
        "ok": true,
        "result": { "worktrees": [ { "repoId": "r1", "isArchived": false, "agents": [ { "state": "working" } ] } ] }
    })
    .to_string();
    let idx = ide_links::IdeIndex::from_orca_map(ide_links::parse_orca_repos(
        &orca_repos,
        Some(&orca_wt),
    ));
    let report = scanner::scan_with_ide_index(&cfg, &ScanReport::default(), &idx, |_| {});
    assert_eq!(report.projects.len(), 1);
    let p = &report.projects[0];
    assert_eq!(p.ide_links.len(), 1);
    assert!(p.risk_flags.contains(&RiskFlag::HasActiveIdeSession));
}
