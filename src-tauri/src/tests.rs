use super::{
    ai_analyzer as ai, executor, git_inspector, ide_links,
    models::*,
    platform, scanner,
    store::{self, Store},
};
#[cfg(unix)]
use std::os::unix::fs::{symlink, PermissionsExt};
use std::{
    fs,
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
        let home = platform::canonicalize_clean(t.path()).unwrap();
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
        self.c.target_dir.join("active").join("中文项目")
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
    #[cfg(unix)]
    for path in [
        PathBuf::from("/"),
        PathBuf::from("~"),
        f.p.join("../中文项目"),
    ] {
        assert!(executor::guard(&f.s, &f.c, &path).is_err());
    }
    #[cfg(windows)]
    for path in [
        PathBuf::from(r"C:\"),
        PathBuf::from(r"C:\Windows"),
        PathBuf::from(r"c:\windows"),
        PathBuf::from(r"C:\Program Files"),
        PathBuf::from(r"C:\Program Files (x86)"),
        PathBuf::from(r"C:\ProgramData"),
        PathBuf::from("~"),
        f.p.join("../中文项目"),
    ] {
        assert!(executor::guard(&f.s, &f.c, &path).is_err(), "{path:?}");
    }
    #[cfg(unix)]
    {
        let link = f.root.join("link");
        symlink(&f.p, &link).unwrap();
        assert!(executor::guard(&f.s, &f.c, &link).is_err());
    }
    assert_eq!(f.scan().projects.len(), 1);
}

#[cfg(unix)]
#[test]
fn guard_skips_unrelated_tcc_paths_even_when_configured() {
    let f = Fixture::new();
    let locked = ["Desktop", "Documents", "Downloads"].map(|name| f.s.home.join(name));
    for dir in &locked {
        mkdir(dir);
    }
    let mut c = store::defaults(&f.s.home);
    c.scan_roots.push(ScanRoot {
        path: locked[1].join("nested/root"),
        label: "nested".into(),
        group: Group::Custom,
        enabled: true,
        depth: 1,
    });
    c.target_dir = locked[2].join("archive");
    let original = locked
        .each_ref()
        .map(|dir| dir.metadata().unwrap().permissions());
    for dir in &locked {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o000)).unwrap();
    }

    let result = executor::guard(&f.s, &c, &f.p);
    // An ignored PermissionDenied would also return Ok. Record every resolution attempt.
    let mut probes = vec![];
    let traced = executor::guard_with_resolver(&f.s, &c, &f.p, |path| {
        probes.push(path.to_owned());
        path.canonicalize()
    });
    for (dir, permissions) in locked.iter().zip(original) {
        fs::set_permissions(dir, permissions).unwrap();
    }
    result.unwrap();
    traced.unwrap();
    assert!(probes.contains(&f.p));
    for name in [
        "Desktop",
        "Documents",
        "Downloads",
        "Pictures",
        "Movies",
        "Music",
        "Library",
    ] {
        let root = f.s.home.join(name);
        assert!(!probes.iter().any(|p| p.starts_with(&root)), "{name}");
    }
    for path in locked.iter().chain([&f.s.home, &PathBuf::from("/")]) {
        assert!(executor::guard(&f.s, &c, path).is_err(), "{path:?}");
    }
}

#[cfg(unix)]
#[test]
fn guard_preserves_custom_symlink_and_same_tcc_root_checks() {
    let mut f = Fixture::new();
    let docs = f.s.home.join("Documents");
    let project = docs.join("project");
    mkdir(&project);
    let alias = f.s.home.join("custom");
    symlink(&docs, &alias).unwrap();
    f.c.scan_roots.push(ScanRoot {
        path: alias.clone(),
        label: "custom".into(),
        group: Group::Custom,
        enabled: false,
        depth: 1,
    });
    assert!(executor::guard(&f.s, &f.c, &alias).is_err());
    assert!(executor::guard(&f.s, &f.c, &docs).is_err());

    // A protected root can point inside the project through a symlink.
    for (link, target) in [
        (f.s.home.join("external"), &f.p),
        (docs.join("local"), &project),
    ] {
        let nested = target.join("nested");
        mkdir(&nested);
        symlink(&nested, &link).unwrap();
        executor::guard(&f.s, &f.c, target).unwrap();
        f.c.scan_roots.last_mut().unwrap().path = link;
        assert!(executor::guard(&f.s, &f.c, target).is_err());
    }
}

#[cfg(unix)]
#[test]
fn guard_maps_protected_paths_under_a_symlinked_home() {
    let mut f = Fixture::new();
    let tmp = tempdir().unwrap();
    let alias = tmp.path().join("home");
    symlink(&f.s.home, &alias).unwrap();
    let docs = f.s.home.join("Documents");
    let parent = docs.join("parent");
    mkdir(&parent);
    f.s.home = alias;
    // The protected descendant need not exist for its parent to be protected.
    f.c.target_dir = f.s.home.join("Documents/parent/missing");
    assert!(executor::guard(&f.s, &f.c, &docs).is_err());
    assert!(executor::guard(&f.s, &f.c, &parent).is_err());
    executor::guard(&f.s, &f.c, &f.p).unwrap();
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
    #[cfg(unix)]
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
    {
        let file = fs::OpenOptions::new()
            .write(true)
            .open(f.p.join("package.json"))
            .unwrap();
        file.set_modified(UNIX_EPOCH + Duration::from_secs(10000))
            .unwrap();
    }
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
    let hooks_cfg = format!("core.hooksPath={}", platform::git_null_hooks_path());
    let git = |args: &[&str]| {
        assert!(Command::new(platform::find_git())
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                &hooks_cfg,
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
    #[cfg(unix)]
    symlink(f.p.join(".env"), f.p.join("README")).unwrap();
    fs::write(f.p.join("README.md"), "项目描述".repeat(900)).unwrap();
    let brief = ai::brief(&f.scan().projects[0]).unwrap().brief;
    assert!(brief.contains("简洁示例") && brief.contains("项目描述") && !brief.contains("start"));
    assert!(
        !brief.contains("TOP_SECRET")
            && !brief.contains("DO NOT INCLUDE")
            && !brief.contains(".env")
    );
    assert!(brief.chars().count() <= 4800);
    assert_eq!(brief.matches("项目描述").count(), 300);
}

#[test]
fn ai_business_signals_from_apps_manifests_and_sources() {
    let f = Fixture::new();
    let mut project = f.scan().projects.remove(0);
    for (file, content) in [
        ("index.html", "<TITLE lang='zh'>发票核验平台</TITLE>"),
        ("public/manifest.json", r#"{"name":"开票助手","description":"网页取票","action":{"default_title":"提取发票"},"content_scripts":[{"matches":["https://example.test/invoices/*"]}]}"#),
        ("src-tauri/tauri.conf.json",r#"{"productName":"票据桌面端","app":{"windows":[{"title":"验真结果"}]}}"#),
        ("package.json",r#"{"dependencies":{"tesseract.js":"1","@types/test":"2","eslint-plugin-test":"3","typescript":"4"}}"#),
        ("apps/patient/package.json",r#"{"description":"线上问诊"}"#),
        ("packages/wallet/Cargo.toml","[package]\ndescription='支付结算'"),
        ("apps/patient/src/views/Consult.vue",""),
        ("src/pages/InvoiceUpload.tsx",""),
        ("src/App.tsx","function    verifyInvoice() {}"),
        ("server/routes/ocr.ts",""),
        ("pyproject.toml","[project]\nname='发票导入'\ndependencies=['openpyxl>=3', 'docparser @ https://example.test/hidden']"),
        ("Cargo.toml","[package]\nname='票据导出'\n[dependencies]\nprintpdf='1'"),
        ("pom.xml","<project><name>归档</name><dependencies><dependency><artifactId>pdfbox</artifactId></dependency></dependencies></project>")
    ] {
        let path = f.p.join(file);
        mkdir(path.parent().unwrap());
        fs::write(path, content).unwrap();
    }
    project.git.recent_commit_subjects = (1..=11).map(|n| format!("提交第{n}次")).collect();
    let text = ai::brief(&project).unwrap().brief;
    for clue in [
        "发票核验平台",
        "开票助手",
        "网页取票",
        "提取发票",
        "example.test/invoices/*",
        "票据桌面端",
        "验真结果",
        "tesseract.js",
        "apps/patient",
        "线上问诊",
        "支付结算",
        "apps/patient/src/views/Consult.vue",
        "src/pages/InvoiceUpload.tsx",
        "server/routes/ocr.ts",
        "function verifyInvoice",
        "发票导入",
        "openpyxl",
        "docparser",
        "票据导出",
        "printpdf",
        "归档",
        "pdfbox",
        "提交第10次",
    ] {
        assert!(text.contains(clue), "{clue}: {text}");
    }
    for noise in [
        "@types/",
        "eslint",
        "typescript",
        "example.test/hidden",
        "提交第11次",
    ] {
        assert!(!text.contains(noise), "{noise}");
    }
}

#[test]
fn ai_template_readme_falls_back_to_redacted_design_docs() {
    let f = Fixture::new();
    let project = f.scan().projects.remove(0);
    mkdir(f.p.join("docs"));
    for (path, text) in [
        ("PRD.md", "问诊预约\nAPI_KEY=FILTER_ME"),
        ("CLAUDE.md", "医生排班"),
        ("docs/1.md", "支付挂号"),
        ("docs/2.md", "查看病历"),
        ("docs/3.md", "FILTER_ME"),
    ] {
        fs::write(f.p.join(path), text).unwrap();
    }
    for template in [
        "# React + TypeScript + Vite",
        "This is a Next.js project bootstrapped with create-next-app",
        "This template should help get you started developing with Vue 3 in Vite",
        "Bootstrapped with Create React App",
        "# Tauri + React + Typescript",
    ] {
        fs::write(f.p.join("README.md"), template).unwrap();
        let text = ai::brief(&project).unwrap().brief;
        for clue in [
            "[README 缺失或为默认模板]",
            "问诊预约",
            "医生排班",
            "支付挂号",
            "查看病历",
        ] {
            assert!(text.contains(clue), "{text}");
        }
        assert!(!text.contains("FILTER_ME") && !text.contains(template));
    }
}

#[test]
fn ai_rejects_artifacts_links_sensitive_files_and_credential_lines() {
    let f = Fixture::new();
    let project = f.scan().projects.remove(0);
    for dir in [
        ".git",
        "node_modules",
        "target",
        "dist",
        ".next",
        ".nuxt",
        ".venv",
        "venv",
        "build",
        "__pycache__",
        "DerivedData",
        ".gradle",
        ".turbo",
        ".vite",
        "coverage",
        ".cache",
        "tmp",
        "src/target",
        "src/.idea",
    ] {
        mkdir(f.p.join(dir));
        fs::write(f.p.join(dir).join("Forbidden.tsx"), "").unwrap();
    }
    for file in [
        ".env",
        "README.db",
        "README.sqlite",
        "README.key",
        "README.pem",
        "README.SECRET.md",
        "README-ToKeN.md",
        "credentials.ts",
        "src/privateToken.ts",
    ] {
        fs::write(f.p.join(file), "Forbidden").unwrap();
    }
    let outside = f.s.home.join("external");
    mkdir(&outside);
    for file in [
        "index.html",
        "App.tsx",
        "main.py",
        "Forbidden.tsx",
        "README.md",
    ] {
        fs::write(outside.join(file), "<title>Forbidden</title>").unwrap();
    }
    #[cfg(unix)]
    {
        symlink(&outside, f.p.join("public")).unwrap();
        symlink(&outside, f.p.join("src/popup")).unwrap();
        symlink(outside.join("main.py"), f.p.join("main.py")).unwrap();
    }
    fs::hard_link(outside.join("README.md"), f.p.join("README.md")).unwrap();
    let mut lines = String::from("上传凭证\n");
    for key in [
        "API_KEY",
        "apiKey",
        "SeCrEt",
        "password",
        "Passwd",
        "access_token",
        "private_key",
        "Bearer ",
        "sk-",
        "ghp_",
        "gho_",
        "-----BEGIN",
    ] {
        lines.push_str(&format!("Forbidden {key} placeholder\n"));
    }
    lines.push_str("下载凭证");
    fs::write(f.p.join("src/App.tsx"), lines).unwrap();
    let text = ai::brief(&project).unwrap().brief;
    assert!(text.contains("上传凭证 下载凭证"));
    for denied in [
        "Forbidden",
        "credentials.ts",
        "privateToken.ts",
        ".env",
        "src/popup",
        "main.py",
        "README.db",
    ] {
        assert!(!text.contains(denied), "{text}");
    }
}

#[test]
fn ai_feature_cleanup_and_legacy_assessments() {
    let f = Fixture::new();
    let mut json: serde_json::Value = serde_json::from_str(ANSWER).unwrap();
    let long = "核".repeat(60);
    json["features"] = serde_json::json!([
        " 验票 ",
        " ",
        "验票",
        format!("{long}一"),
        format!("{long}二"),
        "录入",
        "批量导出",
        "归档",
        "多余"
    ]);
    let ai = ai::parse(&json.to_string(), "test".into()).unwrap();
    assert_eq!(ai.features, ["验票", &long, "录入", "批量导出", "归档"]);
    assert!(ai::parse(ANSWER, "test".into())
        .unwrap()
        .features
        .is_empty());
    let mut cached = serde_json::to_value(ai).unwrap();
    cached.as_object_mut().unwrap().remove("features");
    let file = f.s.home.join("legacy.json");
    fs::write(&file, cached.to_string()).unwrap();
    let legacy: AiAssessment = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    assert!(legacy.features.is_empty());
}

#[test]
fn ai_budget_keeps_business_paths_and_three_short_entries() {
    let f = Fixture::new();
    let project = f.scan().projects.remove(0);
    mkdir(f.p.join("src/pages"));
    for n in 0..90 {
        fs::write(f.p.join(format!("a{n:02}.ts")), "").unwrap();
    }
    fs::write(f.p.join("src/pages/InvoiceUpload.tsx"), "").unwrap();
    let initial = ai::brief(&project).unwrap().brief;
    assert_eq!(
        initial
            .split("源码路径 ")
            .nth(1)
            .unwrap()
            .split(", ")
            .count(),
        70
    );
    assert!(initial.contains("src/pages/InvoiceUpload.tsx"));
    fs::write(f.p.join("README.md"), "文".repeat(1500)).unwrap();
    for (file, c) in [
        ("src/App.tsx", "甲"),
        ("src/App.vue", "乙"),
        ("app.py", "丙"),
        ("server.py", "丁"),
    ] {
        fs::write(f.p.join(file), c.repeat(900)).unwrap();
    }
    let text = ai::brief(&project).unwrap().brief;
    assert!(text.chars().count() <= 4800);
    for c in ['甲', '乙', '丙'] {
        assert_eq!(text.matches(c).count(), 600);
    }
    assert!(!text.contains('丁'));
}

#[test]
fn ai_cloud_readme_requires_regular_blob_and_redacts_credentials() {
    let f = Fixture::new();
    let file = f.s.home.join("tree.json");
    fs::write(
        &file,
        r#"{"tree":[
        {"path":"README.md","sha":"link","mode":"120000"},
        {"path":"README.key","sha":"key","mode":"100644"},
        {"path":"README.token.md","sha":"private","mode":"100644"},
        {"path":"README.sqlite","sha":"database","mode":"100644"},
        {"path":"README.txt","sha":"regular","mode":"100644"}
    ]}"#,
    )
    .unwrap();
    let tree: super::github_repos::RepoTree =
        serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    assert_eq!(tree.readme_blob(), Some("regular"));
    let repo=super::github_repos::parse_gh_repos(r#"[{"id":"R1","name":"app","nameWithOwner":"demo/app","url":"","sshUrl":"","description":"查询账单\nPASSWORD=Forbidden"}]"#).unwrap().remove(0);
    let text = super::github_repos::build_brief(
        &repo,
        "# React + TypeScript + Vite\n## 核心功能\n导出账单\nBEARER Forbidden",
    );
    assert!(text.contains("查询账单") && text.contains("导出账单") && !text.contains("Forbidden"));
    assert!(
        super::github_repos::build_brief(&repo, "# React + TypeScript + Vite").contains("默认模板")
    );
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
        #[cfg(unix)]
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
        #[cfg(unix)]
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
    #[cfg(unix)]
    {
        symlink(&target, &path).unwrap();
        reject();
        assert!(!target.exists());
        fs::write(&target, original).unwrap();
        reject();
        assert!(path.is_symlink());
        fs::remove_file(&path).unwrap();
    }
    #[cfg(not(unix))]
    fs::write(&target, original).unwrap();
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
            super::i18n_err::msg("store.ollamaNoKey", "Ollama does not need an API key")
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
    let expected_rel = Path::new("active").join("中文项目");
    assert!(fs::read_to_string(index)
        .unwrap()
        .contains(&*expected_rel.to_string_lossy()));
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
    #[cfg(unix)]
    let perm_err = std::io::Error::from_raw_os_error(libc::EPERM);
    #[cfg(windows)]
    let perm_err = std::io::Error::from_raw_os_error(5);
    scanner::warn(&mut warnings, &path, perm_err);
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
    mkdir(f.p.join("nested"));
    fs::write(f.p.join("nested/note.txt"), "hello").unwrap();
    #[cfg(unix)]
    symlink("package.json", f.p.join("relative")).unwrap();
    let to = f.s.home.join("复制目标");
    executor::copy_verified(&f.p, &to).unwrap();
    #[cfg(unix)]
    assert_eq!(
        fs::read_link(to.join("relative")).unwrap(),
        Path::new("package.json")
    );
    assert!(f.p.exists() && to.join("package.json").is_file() && to.join("nested/note.txt").is_file());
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
    assert_eq!(created.reason, "Manual category");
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
    {
        let file = fs::OpenOptions::new()
            .write(true)
            .open(f.p.join("package.json"))
            .unwrap();
        file.set_modified(UNIX_EPOCH + Duration::from_secs(20000))
            .unwrap();
    }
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
    #[cfg(unix)]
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
        (RepoOrigin::Own, "Local folder (no Git)".into())
    );

    // Local git without remote
    let local_git = GitHealth {
        is_repo: true,
        ..Default::default()
    };
    assert_eq!(
        git_inspector::classify_origin(&local_git, &owners, None),
        (RepoOrigin::Own, "Local Git repository (no remote)".into())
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
        (RepoOrigin::Own, "Remote owner Demo-Old".into())
    );

    // Owner matches mine but history is mostly external -> suspected Fork
    let suspected_fork = GitHealth {
        root_author_is_self: Some(false),
        author_match_ratio: Some(0.1),
        ..mine.clone()
    };
    let (origin, reason) = git_inspector::classify_origin(&suspected_fork, &owners, None);
    assert_eq!(origin, RepoOrigin::Fork);
    assert!(reason.contains("likely a fork"));

    // GitHub verified false overrides heuristic
    let verified_own = GitHealth {
        github_fork: Some(false),
        ..suspected_fork.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&verified_own, &owners, None),
        (RepoOrigin::Own, "GitHub verified as an owned repository (Demo-Old)".into())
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
            "GitHub verified as a fork (from vuejs/core)".into()
        )
    );

    // Upstream remote present -> Fork
    let with_upstream = GitHealth {
        upstream_url: Some("https://github.com/vuejs/core.git".into()),
        ..mine.clone()
    };
    assert_eq!(
        git_inspector::classify_origin(&with_upstream, &owners, None),
        (RepoOrigin::Fork, "Detected upstream repository".into())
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
        (RepoOrigin::ThirdParty, "Third-party repository (owned by vercel)".into())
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
        (RepoOrigin::ThirdParty, "Cloned from vercel (no local commits)".into())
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
        (RepoOrigin::Own, "Manually marked".into())
    );
    assert_eq!(
        git_inspector::classify_origin(&mine, &owners, Some(RepoOrigin::ThirdParty)),
        (RepoOrigin::ThirdParty, "Manually marked".into())
    );
}

#[test]
fn git_inspect_origin_owner_upstream_and_author_ratio() {
    let f = Fixture::new();
    let hooks_cfg = format!("core.hooksPath={}", platform::git_null_hooks_path());
    let git = |name: &str, email: &str, args: &[&str]| {
        assert!(Command::new(platform::find_git())
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                &hooks_cfg,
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
    assert!(reason.contains("likely a fork"));
}

#[test]
fn git_inspect_empty_local_identity_leaves_author_stats_none() {
    let f = Fixture::new();
    let hooks_cfg = format!("core.hooksPath={}", platform::git_null_hooks_path());
    let git = |args: &[&str]| {
        assert!(Command::new(platform::find_git())
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                &hooks_cfg,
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
    assert_eq!(updated.origin_reason, "Manually marked");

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
    assert_eq!(cleared.origin_reason, "Local folder (no Git)");
}

#[test]
fn rescan_inherits_github_fork_when_remote_matches() {
    let f = Fixture::new();
    let hooks_cfg = format!("core.hooksPath={}", platform::git_null_hooks_path());
    let git = |args: &[&str]| {
        assert!(Command::new(platform::find_git())
            .arg("-C")
            .arg(&f.p)
            .arg("--no-optional-locks")
            .args([
                "-c",
                &hooks_cfg,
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
    assert!(skipped.message.contains("is running"));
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
    assert!(skipped.message.contains("is running"));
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
    assert!(live.note.contains("1 active agent"));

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
    let base = platform::canonicalize_clean(dir.path()).unwrap();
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

#[test]
fn batch_trash_preflight_preserves_order_and_rejects_unconfirmed_risks() {
    let f = Fixture::new();
    let p2 = f.root.join("beta-cleanup");
    let p3 = f.root.join("gamma-cleanup");
    mkdir(&p2);
    mkdir(&p3);
    fs::write(p2.join("package.json"), r#"{"name":"beta"}"#).unwrap();
    fs::write(p3.join("package.json"), r#"{"name":"gamma"}"#).unwrap();
    let report = f.scan();
    f.s.update(&report).unwrap();
    let actions = vec![
        PlannedAction {
            project_id: id(&f.p),
            action: Action::TrashProject,
            category: None,
            artifact_paths: vec![],
            risk_confirmed: false,
            clean_ide_links: true,
        },
        PlannedAction {
            project_id: id(&p2),
            action: Action::TrashProject,
            category: None,
            artifact_paths: vec![],
            risk_confirmed: false,
            clean_ide_links: true,
        },
        PlannedAction {
            project_id: id(&p3),
            action: Action::TrashProject,
            category: None,
            artifact_paths: vec![],
            risk_confirmed: false,
            clean_ide_links: true,
        },
    ];
    let preview = executor::execute(&f.s, &actions, true).unwrap();
    assert!(preview.dry_run);
    assert_eq!(preview.items.len(), 3);
    assert_eq!(preview.items[0].project_id, id(&f.p));
    assert_eq!(preview.items[1].project_id, id(&p2));
    assert_eq!(preview.items[2].project_id, id(&p3));
    assert!(preview.items.iter().all(|i| i.conflict.is_none()));
    assert!(preview.items.iter().all(|i| i.requires_confirmation));
    // Unconfirmed risk must be blocked on real execute
    assert!(executor::execute(&f.s, &actions, false).is_err());
    assert!(f.p.is_dir() && p2.is_dir() && p3.is_dir());
}

// ---------- Phase 10: GitHub Cloud Repo Asset Library tests ----------

#[test]
fn github_parse_repos_handles_normal_fork_and_nulls() {
    let raw = r#"[
        {
            "id": "R_101",
            "name": "app-main",
            "nameWithOwner": "demo-new/app-main",
            "description": "Primary app",
            "url": "https://github.com/demo-new/app-main",
            "sshUrl": "git@github.com:demo-new/app-main.git",
            "homepageUrl": "https://example.com",
            "isPrivate": true,
            "isFork": false,
            "isArchived": false,
            "isTemplate": false,
            "parent": null,
            "primaryLanguage": { "name": "Rust" },
            "repositoryTopics": [{ "name": "tauri" }, { "name": "desktop" }],
            "defaultBranchRef": { "name": "main" },
            "diskUsage": 2048,
            "stargazerCount": 12,
            "forkCount": 3,
            "createdAt": "2024-01-02T03:04:05Z",
            "updatedAt": "2025-05-06T07:08:09Z",
            "pushedAt": "2025-06-07T08:09:10Z"
        },
        {
            "id": "R_102",
            "name": "forked-tool",
            "nameWithOwner": "demo-new/forked-tool",
            "description": null,
            "url": "https://github.com/demo-new/forked-tool",
            "sshUrl": "git@github.com:demo-new/forked-tool.git",
            "homepageUrl": "",
            "isPrivate": false,
            "isFork": true,
            "isArchived": true,
            "isTemplate": true,
            "parent": { "name": "forked-tool", "owner": { "login": "upstream-org" } },
            "primaryLanguage": null,
            "repositoryTopics": null,
            "defaultBranchRef": null,
            "diskUsage": 10,
            "stargazerCount": 0,
            "forkCount": 0,
            "createdAt": "",
            "updatedAt": "not-a-date",
            "pushedAt": null
        }
    ]"#;
    let repos = super::github_repos::parse_gh_repos(raw).unwrap();
    assert_eq!(repos.len(), 2);

    let r0 = &repos[0];
    assert_eq!(r0.id, "R_101");
    assert_eq!(r0.name_with_owner, "demo-new/app-main");
    assert!(r0.is_private && !r0.is_fork && !r0.is_archived);
    assert_eq!(r0.primary_language.as_deref(), Some("Rust"));
    assert_eq!(r0.topics, vec!["tauri", "desktop"]);
    assert_eq!(r0.default_branch.as_deref(), Some("main"));
    assert_eq!(r0.homepage_url.as_deref(), Some("https://example.com"));
    assert_eq!(r0.disk_usage_bytes, 2048 * 1024);
    assert!(r0.created_at > 0 && r0.updated_at > r0.created_at && r0.pushed_at > r0.updated_at);
    assert_eq!(r0.parent_nwo, None);

    let r1 = &repos[1];
    assert!(r1.is_fork && r1.is_archived && r1.is_template);
    assert_eq!(r1.description, "");
    assert_eq!(r1.homepage_url, None);
    assert_eq!(r1.parent_nwo.as_deref(), Some("upstream-org/forked-tool"));
    assert_eq!(r1.primary_language, None);
    assert!(r1.topics.is_empty());
    assert_eq!(r1.default_branch, None);
    assert_eq!(r1.disk_usage_bytes, 10 * 1024);
    assert_eq!(r1.created_at, 0);
    assert_eq!(r1.updated_at, 0);
    assert_eq!(r1.pushed_at, 0);
}

#[test]
fn github_match_local_projects_exact_rename_and_external() {
    let make_local = |pid: &str, remote: &str| ProjectRecord {
        meta: ProjectMeta::default(),
        id: pid.into(),
        identity: String::new(),
        name: pid.into(),
        path: PathBuf::from(format!("/tmp/{pid}")),
        root_label: "test".into(),
        source_group: Group::Custom,
        stacks: vec![],
        total_bytes: 0,
        source_bytes: 0,
        artifact_bytes: 0,
        artifacts: vec![],
        source_last_modified: 0,
        git: GitHealth {
            is_repo: true,
            normalized_remote: Some(remote.into()),
            ..Default::default()
        },
        risk_flags: vec![],
        sensitive_files: vec![],
        local_databases: vec![],
        duplicate_group_id: None,
        ai: None,
        repo_origin: RepoOrigin::Unknown,
        origin_reason: String::new(),
        ide_links: vec![],
    };
    let locals = vec![
        make_local("local-exact", "github.com/demo-new/exact-app"),
        make_local("local-renamed", "github.com/demo-old/renamed-app"),
        make_local("local-ext", "github.com/other-org/renamed-app"),
    ];
    let mut repos = super::github_repos::parse_gh_repos(
        r#"[
            {"id":"r1","name":"exact-app","nameWithOwner":"demo-new/exact-app","url":"https://github.com/demo-new/exact-app","sshUrl":""},
            {"id":"r2","name":"renamed-app","nameWithOwner":"demo-new/renamed-app","url":"https://github.com/demo-new/renamed-app","sshUrl":""},
            {"id":"r3","name":"cloud-only","nameWithOwner":"demo-new/cloud-only","url":"https://github.com/demo-new/cloud-only","sshUrl":""}
        ]"#,
    )
    .unwrap();
    let owners = vec!["demo-old".to_owned(), "demo-new".to_owned()];
    super::github_repos::match_local_projects(&mut repos, &locals, &owners);

    assert_eq!(repos[0].local_project_ids, vec!["local-exact"]);
    assert_eq!(repos[1].local_project_ids, vec!["local-renamed"]);
    assert!(repos[2].local_project_ids.is_empty());
}

#[test]
fn github_inherit_metadata_preserves_meta_and_ai() {
    let old = GithubInventory {
        login: "demo-new".into(),
        synced_at: 1000,
        repos: vec![GithubRepoRecord {
            id: "R_1".into(),
            name: "app".into(),
            name_with_owner: "demo-new/app".into(),
            description: "old desc".into(),
            url: "https://github.com/demo-new/app".into(),
            ssh_url: String::new(),
            homepage_url: None,
            is_private: true,
            is_fork: false,
            is_archived: false,
            is_template: false,
            parent_nwo: None,
            primary_language: None,
            topics: vec![],
            default_branch: None,
            disk_usage_bytes: 0,
            stargazer_count: 1,
            fork_count: 0,
            created_at: 0,
            updated_at: 0,
            pushed_at: 0,
            local_project_ids: vec![],
            meta: ProjectMeta {
                tags: vec!["core".into()],
                note: "保留备注".into(),
                rating: 5,
                origin_override: None,
            },
            ai: Some(AiAssessment {
                features: Vec::new(),
                summary: "保留摘要".into(),
                category: Category::Active,
                recommended_action: Recommendation::Keep,
                reason: "活跃项目".into(),
                confidence: 0.9,
                analyzed_at: 999,
                provider: "deepseek".into(),
                locale: None,
            }),
        }],
    };
    let mut fresh = super::github_repos::parse_gh_repos(
        r#"[{"id":"R_1","name":"app","nameWithOwner":"demo-new/app","description":"new desc","url":"https://github.com/demo-new/app","sshUrl":""}]"#,
    )
    .unwrap();
    super::github_repos::inherit_metadata(&mut fresh, &old);
    assert_eq!(fresh[0].description, "new desc");
    assert_eq!(fresh[0].meta.tags, vec!["core"]);
    assert_eq!(fresh[0].meta.note, "保留备注");
    assert_eq!(fresh[0].meta.rating, 5);
    assert_eq!(
        fresh[0].ai.as_ref().map(|a| a.summary.as_str()),
        Some("保留摘要")
    );
}

#[test]
fn github_validate_nwo_rejects_injection_and_traversal() {
    assert_eq!(
        super::github_repos::validate_nwo("demo-new/my_app.v2").unwrap(),
        ("demo-new", "my_app.v2")
    );
    for bad in [
        "",
        "only-one",
        "a/b/c",
        "../evil",
        "demo-new/..",
        "demo-new/.",
        "-flag/repo",
        "owner/-repo",
        "owner/repo;rm -rf /",
        "owner/repo name",
        "owner/repo?x=1",
        "owner/repo\n",
    ] {
        assert!(
            super::github_repos::validate_nwo(bad).is_err(),
            "expected error for {bad:?}"
        );
    }
}

#[test]
fn github_clone_dest_rejects_cleanup_existing_and_symlink() {
    let f = Fixture::new();
    // Cleanup rejected
    assert!(
        super::github_repos::resolve_clone_dest(&f.c, "demo-new/app", Category::Cleanup).is_err()
    );

    // Valid active path succeeds
    let (dir, dest) =
        super::github_repos::resolve_clone_dest(&f.c, "demo-new/app", Category::Active).unwrap();
    assert_eq!(dir, f.c.target_dir.join("active"));
    assert_eq!(dest, dir.join("app"));

    // Existing destination rejected
    mkdir(&dest);
    assert!(
        super::github_repos::resolve_clone_dest(&f.c, "demo-new/app", Category::Active).is_err()
    );

    // Symlink parent rejected
    #[cfg(unix)]
    {
        let real_lab = f.s.home.join("real-lab");
        mkdir(&real_lab);
        mkdir(&f.c.target_dir);
        symlink(&real_lab, f.c.target_dir.join("lab")).unwrap();
        assert!(
            super::github_repos::resolve_clone_dest(&f.c, "demo-new/other", Category::Lab).is_err()
        );
    }
}

#[test]
fn store_github_cache_defaults_empty_and_persists_atomically() {
    let f = Fixture::new();
    let empty = f.s.github_cache().unwrap();
    assert_eq!(empty.login, "");
    assert!(empty.repos.is_empty());
    assert_eq!(empty.synced_at, 0);

    let inv = GithubInventory {
        login: "demo-new".into(),
        synced_at: 123456789,
        repos: super::github_repos::parse_gh_repos(
            r#"[{"id":"R_9","name":"demo","nameWithOwner":"demo-new/demo","url":"https://github.com/demo-new/demo","sshUrl":"","diskUsage":4}]"#,
        )
        .unwrap(),
    };
    f.s.save_github_cache(&inv).unwrap();
    let loaded = f.s.github_cache().unwrap();
    assert_eq!(loaded.login, "demo-new");
    assert_eq!(loaded.synced_at, 123456789);
    assert_eq!(loaded.repos.len(), 1);
    assert_eq!(loaded.repos[0].disk_usage_bytes, 4096);
    assert!(f.s.dir.join("github-cache.json").is_file());
}

// ---------- Phase 11: Sync Diff & Safe Push (local bare repo only) ----------

fn run_git_ok(dir: &Path, args: &[&str]) -> String {
    let out = Command::new(platform::find_git())
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "demo-new")
        .env("GIT_AUTHOR_EMAIL", "demo-new@example.com")
        .env("GIT_COMMITTER_NAME", "demo-new")
        .env("GIT_COMMITTER_EMAIL", "demo-new@example.com")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .expect("git command should spawn");
    assert!(
        out.status.success(),
        "git {args:?} failed in {}\nstdout: {}\nstderr: {}",
        dir.display(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

fn setup_bare_and_clone() -> (TempDir, PathBuf, PathBuf, GithubRepoRecord) {
    let tmp = tempdir().unwrap();
    let base = platform::canonicalize_clean(tmp.path()).unwrap();
    let bare = base.join("remote.git");
    let work = base.join("demo-app");
    fs::create_dir_all(&bare).unwrap();
    run_git_ok(&bare, &["init", "--bare", "-b", "main"]);

    let clone_out = Command::new(platform::find_git())
        .args(["clone", bare.to_str().unwrap(), work.to_str().unwrap()])
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap();
    assert!(clone_out.status.success());

    run_git_ok(&work, &["checkout", "-B", "main"]);
    fs::write(work.join("README.md"), "# demo-app\n").unwrap();
    run_git_ok(&work, &["add", "README.md"]);
    run_git_ok(&work, &["commit", "-m", "initial commit"]);
    run_git_ok(&work, &["push", "-u", "origin", "main"]);

    let head_ts = run_git_ok(&work, &["log", "-1", "--format=%ct"])
        .parse::<i64>()
        .unwrap()
        * 1000;

    let repo = GithubRepoRecord {
        id: "R_demo".into(),
        name: "demo-app".into(),
        name_with_owner: "demo-new/demo-app".into(),
        description: "Demo repository".into(),
        url: "https://github.com/demo-new/demo-app".into(),
        ssh_url: "git@github.com:demo-new/demo-app.git".into(),
        homepage_url: None,
        is_private: true,
        is_fork: false,
        is_archived: false,
        is_template: false,
        parent_nwo: None,
        primary_language: Some("Rust".into()),
        topics: vec![],
        default_branch: Some("main".into()),
        disk_usage_bytes: 2048,
        stargazer_count: 0,
        fork_count: 0,
        created_at: head_ts,
        updated_at: head_ts,
        pushed_at: head_ts,
        local_project_ids: vec!["local-1".into()],
        meta: ProjectMeta::default(),
        ai: None,
    };
    (tmp, bare, work, repo)
}

#[test]
fn github_sync_synced_and_cannot_push() {
    let (_tmp, _bare, work, repo) = setup_bare_and_clone();
    let diff =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(diff.status, SyncStatus::Synced);
    assert_eq!(diff.ahead_count, 0);
    assert_eq!(diff.behind_count, 0);
    assert_eq!(diff.dirty_count, 0);
    assert_eq!(diff.untracked_count, 0);
    assert_eq!(diff.branch.as_deref(), Some("main"));
    assert_eq!(diff.upstream.as_deref(), Some("origin/main"));
    assert!(!diff.can_push);
    assert!(diff.push_blocked_reason.is_some());
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());
}

#[test]
fn github_sync_ahead_and_push_to_bare_remote() {
    let (_tmp, bare, work, repo) = setup_bare_and_clone();
    fs::write(work.join("feature.txt"), "hello").unwrap();
    run_git_ok(&work, &["add", "feature.txt"]);
    run_git_ok(&work, &["commit", "-m", "feat: add feature"]);

    fs::write(work.join("docs.md"), "notes").unwrap();
    run_git_ok(&work, &["add", "docs.md"]);
    run_git_ok(&work, &["commit", "-m", "docs: add notes"]);

    let diff =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(diff.status, SyncStatus::Ahead);
    assert_eq!(diff.ahead_count, 2);
    assert_eq!(diff.behind_count, 0);
    assert_eq!(diff.ahead_commits.len(), 2);
    assert_eq!(diff.ahead_commits[0].subject, "docs: add notes");
    assert_eq!(diff.ahead_commits[1].subject, "feat: add feature");
    assert!(diff.can_push);
    assert!(diff.push_blocked_reason.is_none());

    let (_out, after) =
        super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).unwrap();
    assert_eq!(after.status, SyncStatus::Synced);
    assert_eq!(after.ahead_count, 0);
    assert!(!after.can_push);

    let local_head = run_git_ok(&work, &["rev-parse", "HEAD"]);
    let remote_head = run_git_ok(&bare, &["rev-parse", "refs/heads/main"]);
    assert_eq!(local_head, remote_head);
}

#[test]
fn github_sync_no_upstream_first_push_sets_tracking() {
    let (_tmp, bare, work, repo) = setup_bare_and_clone();
    run_git_ok(&work, &["checkout", "-b", "feat-demo"]);
    fs::write(work.join("branch.txt"), "branch content").unwrap();
    run_git_ok(&work, &["add", "branch.txt"]);
    run_git_ok(&work, &["commit", "-m", "feat: branch commit"]);

    let diff =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(diff.status, SyncStatus::Ahead);
    assert_eq!(diff.branch.as_deref(), Some("feat-demo"));
    assert!(diff.upstream.is_none());
    assert_eq!(diff.ahead_count, 1);
    assert!(diff.summary.contains("upstream tracking"));
    assert!(diff.can_push);

    let (_out, after) =
        super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).unwrap();
    assert_eq!(after.status, SyncStatus::Synced);
    assert_eq!(after.upstream.as_deref(), Some("origin/feat-demo"));

    let remote_ref = run_git_ok(&bare, &["rev-parse", "refs/heads/feat-demo"]);
    let local_ref = run_git_ok(&work, &["rev-parse", "HEAD"]);
    assert_eq!(local_ref, remote_ref);
}

#[test]
fn github_sync_behind_and_diverged_block_push() {
    let (tmp, bare, work, repo) = setup_bare_and_clone();
    let other = platform::canonicalize_clean(tmp.path()).unwrap().join("other-clone");
    let clone_out = Command::new(platform::find_git())
        .args(["clone", bare.to_str().unwrap(), other.to_str().unwrap()])
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap();
    assert!(clone_out.status.success());

    fs::write(other.join("remote-update.txt"), "from cloud").unwrap();
    run_git_ok(&other, &["add", "remote-update.txt"]);
    run_git_ok(&other, &["commit", "-m", "chore: cloud update"]);
    run_git_ok(&other, &["push", "origin", "main"]);

    // Fetch updates remote-tracking refs without modifying worktree
    let behind =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, true)
            .unwrap();
    assert!(behind.fetched);
    assert_eq!(behind.status, SyncStatus::Behind);
    assert_eq!(behind.ahead_count, 0);
    assert_eq!(behind.behind_count, 1);
    assert_eq!(behind.behind_commits.len(), 1);
    assert_eq!(behind.behind_commits[0].subject, "chore: cloud update");
    assert!(!behind.can_push);
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());

    // Now make a local commit to diverge
    fs::write(work.join("local-update.txt"), "from local").unwrap();
    run_git_ok(&work, &["add", "local-update.txt"]);
    run_git_ok(&work, &["commit", "-m", "feat: local diverge"]);

    let diverged =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(diverged.status, SyncStatus::Diverged);
    assert_eq!(diverged.ahead_count, 1);
    assert_eq!(diverged.behind_count, 1);
    assert!(!diverged.can_push);
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());
}

#[test]
fn github_sync_dirty_only_and_archived_block_push() {
    let (_tmp, _bare, work, mut repo) = setup_bare_and_clone();
    // Uncommitted edits only
    fs::write(work.join("README.md"), "# modified\n").unwrap();
    fs::write(work.join("draft.txt"), "wip").unwrap();

    let dirty =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(dirty.status, SyncStatus::DirtyOnly);
    assert_eq!(dirty.dirty_count, 1);
    assert_eq!(dirty.untracked_count, 1);
    assert_eq!(dirty.changed_files.len(), 2);
    assert!(!dirty.can_push);
    assert!(dirty
        .push_blocked_reason
        .as_deref()
        .unwrap()
        .contains("commit"));
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());

    // Commit the change, but mark repo as archived
    run_git_ok(&work, &["add", "README.md", "draft.txt"]);
    run_git_ok(&work, &["commit", "-m", "feat: commit work"]);
    repo.is_archived = true;

    let archived =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(archived.status, SyncStatus::Ahead);
    assert_eq!(archived.ahead_count, 1);
    assert!(!archived.can_push);
    assert!(archived
        .push_blocked_reason
        .as_deref()
        .unwrap()
        .contains("archived"));
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());
}

#[test]
fn github_sync_detached_head_and_invalid_branch_names_rejected() {
    let (_tmp, _bare, work, repo) = setup_bare_and_clone();
    let head = run_git_ok(&work, &["rev-parse", "HEAD"]);
    run_git_ok(&work, &["checkout", "--detach", &head]);

    let diff =
        super::github_repos::inspect_sync_diff_at(&repo, "local-1", "demo-app", &work, false)
            .unwrap();
    assert_eq!(diff.status, SyncStatus::DetachedHead);
    assert!(!diff.can_push);
    assert!(super::github_repos::push_repo_at(&repo, "local-1", "demo-app", &work).is_err());

    for bad in [
        "",
        " main",
        "main ",
        "-force",
        "a..b",
        "feat branch",
        "bad@{0}",
        "bad/",
        "bad.lock",
    ] {
        assert!(
            super::github_repos::validate_branch_name(bad).is_err(),
            "expected invalid branch error for {bad:?}"
        );
    }
    assert!(super::github_repos::validate_branch_name("feat/sync-push_v2").is_ok());
}

#[test]
fn github_push_updates_store_caches_and_logs() {
    let f = Fixture::new();
    let bare = f.s.home.join("remote-store.git");
    let work = f.root.join("demo-app");
    fs::create_dir_all(&bare).unwrap();
    run_git_ok(&bare, &["init", "--bare", "-b", "main"]);
    let clone_out = Command::new(platform::find_git())
        .args(["clone", bare.to_str().unwrap(), work.to_str().unwrap()])
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap();
    assert!(clone_out.status.success());
    run_git_ok(&work, &["checkout", "-B", "main"]);
    fs::write(work.join("package.json"), r#"{"name":"demo-app"}"#).unwrap();
    run_git_ok(&work, &["add", "package.json"]);
    run_git_ok(&work, &["commit", "-m", "init"]);
    run_git_ok(&work, &["push", "-u", "origin", "main"]);

    // Scan local project and pretend its normalized_remote matches demo-new/demo-app
    let mut report = f.scan();
    let proj_idx = report
        .projects
        .iter()
        .position(|p| p.path == work)
        .expect("demo-app scanned");
    let project_id = report.projects[proj_idx].id.clone();

    // Create a local commit ahead of bare remote
    fs::write(work.join("index.js"), "console.log('hi')").unwrap();
    run_git_ok(&work, &["add", "index.js"]);
    run_git_ok(&work, &["commit", "-m", "feat: index"]);

    // Update cached record so match_local_projects matches demo-new/demo-app
    report.projects[proj_idx].git.normalized_remote = Some("github.com/demo-new/demo-app".into());
    report.projects[proj_idx].git.ahead_count = 1;
    f.s.update(&report).unwrap();

    let inv = GithubInventory {
        login: "demo-new".into(),
        synced_at: 1000,
        repos: vec![GithubRepoRecord {
            id: "R_store".into(),
            name: "demo-app".into(),
            name_with_owner: "demo-new/demo-app".into(),
            description: "demo".into(),
            url: "https://github.com/demo-new/demo-app".into(),
            ssh_url: String::new(),
            homepage_url: None,
            is_private: true,
            is_fork: false,
            is_archived: false,
            is_template: false,
            parent_nwo: None,
            primary_language: Some("JavaScript".into()),
            topics: vec![],
            default_branch: Some("main".into()),
            disk_usage_bytes: 1024,
            stargazer_count: 0,
            fork_count: 0,
            created_at: 1000,
            updated_at: 1000,
            pushed_at: 1000,
            local_project_ids: vec![project_id.clone()],
            meta: ProjectMeta::default(),
            ai: None,
        }],
    };
    f.s.save_github_cache(&inv).unwrap();

    let res = super::github_repos::push_github_repo(&f.s, "R_store", &project_id).unwrap();
    assert_eq!(res.diff.status, SyncStatus::Synced);
    assert_eq!(res.log.action, Action::GitPush);
    assert_eq!(res.log.status, Status::Success);
    assert_eq!(res.project.git.ahead_count, 0);
    assert!(res.repo.pushed_at > 1000);

    let logs = f.s.logs().unwrap();
    assert!(logs
        .iter()
        .any(|l| l.action == Action::GitPush && l.status == Status::Success));
    let saved_inv = f.s.github_cache().unwrap();
    assert_eq!(saved_inv.repos[0].pushed_at, res.repo.pushed_at);
}

#[test]
fn github_parse_gh_scopes_extracts_delete_repo() {
    let without_delete = r#"github.com
  ✓ Logged in to github.com account demo-new (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token scopes: 'gist', 'read:org', 'repo'
"#;
    let scopes = super::github_repos::parse_gh_scopes(without_delete);
    assert_eq!(scopes, vec!["gist", "read:org", "repo"]);
    assert!(!scopes.iter().any(|s| s == "delete_repo"));

    let with_delete = r#"github.com
  ✓ Logged in to github.com account demo-new (keyring)
  - Token scopes: 'gist', 'read:org', 'repo', 'delete_repo', 'workflow'
"#;
    let scopes2 = super::github_repos::parse_gh_scopes(with_delete);
    assert!(scopes2.iter().any(|s| s == "delete_repo"));
    assert_eq!(
        scopes2,
        vec!["gist", "read:org", "repo", "delete_repo", "workflow"]
    );
}

#[test]
fn github_validate_delete_confirmation_enforces_exact_match_and_owner() {
    let repo = GithubRepoRecord {
        id: "R_del".into(),
        name: "demo-app".into(),
        name_with_owner: "demo-new/demo-app".into(),
        description: String::new(),
        url: "https://github.com/demo-new/demo-app".into(),
        ssh_url: String::new(),
        homepage_url: None,
        is_private: true,
        is_fork: false,
        is_archived: false,
        is_template: false,
        parent_nwo: None,
        primary_language: None,
        topics: vec![],
        default_branch: Some("main".into()),
        disk_usage_bytes: 0,
        stargazer_count: 0,
        fork_count: 0,
        created_at: 0,
        updated_at: 0,
        pushed_at: 0,
        local_project_ids: vec![],
        meta: ProjectMeta::default(),
        ai: None,
    };

    assert!(super::github_repos::validate_delete_confirmation(
        &repo,
        "demo-new/demo-app",
        "demo-new"
    )
    .is_ok());
    assert!(super::github_repos::validate_delete_confirmation(
        &repo,
        " demo-new/demo-app ",
        "DEMO-NEW"
    )
    .is_ok());
    // Exact case-sensitive match required
    assert!(super::github_repos::validate_delete_confirmation(
        &repo,
        "Demo-New/demo-app",
        "demo-new"
    )
    .is_err());
    assert!(
        super::github_repos::validate_delete_confirmation(&repo, "demo-app", "demo-new").is_err()
    );
    assert!(super::github_repos::validate_delete_confirmation(&repo, "", "demo-new").is_err());
    // Owner mismatch against logged-in user rejected
    assert!(super::github_repos::validate_delete_confirmation(
        &repo,
        "demo-new/demo-app",
        "demo-old"
    )
    .is_err());
}

fn ipc_payload(text: &str) -> serde_json::Value {
    serde_json::from_str(text.strip_prefix(super::i18n_err::PREFIX).unwrap()).unwrap()
}

#[test]
fn model_http_error_reports_provider_detail() {
    for body in [
        r#"{"error":{"message":"Rate limit reached","type":"requests"},"message":"other"}"#,
        r#"{"error":{"code":429,"message":"Rate limit reached","status":"RESOURCE_EXHAUSTED"}}"#,
        r#"{"message":"Rate limit reached"}"#,
        r#"{"error":"Rate limit reached"}"#,
        "  Rate\nlimit \t reached  ",
    ] {
        let payload = ipc_payload(&ai::format_http_error(429, body));
        assert_eq!(payload["code"], "ai.httpError");
        assert_eq!(payload["fallback"], "Model service HTTP 429 · Rate limit reached");
        assert_eq!(payload["params"]["status"], 429);
        assert_eq!(payload["params"]["detail"], "Rate limit reached");
    }
    let payload = ipc_payload(&ai::format_http_error(502, "  "));
    assert_eq!(payload["fallback"], "Model service HTTP 502");
}

#[test]
fn model_http_error_masks_credentials_before_clipping() {
    let body = format!(
        "拒绝 sk-proj-private Bearer private AIzaprivate ghp_private https://host/?key=private Authorization: Bearer private {}",
        "错".repeat(300)
    );
    let payload = ipc_payload(&ai::format_http_error(401, &body));
    let detail = payload["params"]["detail"].as_str().unwrap();
    assert!(!detail.contains("private"));
    assert_eq!(detail.matches("[redacted]").count(), 6);
    assert_eq!(detail.chars().count(), 160);
}

#[test]
fn ai_parse_tolerates_nulls_casing_synonyms_and_array_trailing_commas() {
    let raw = r#"```json
    {
      "summary": "用于团队内部发票识别与报销汇总工具。",
      "features": null,
      "category": "Active",
      "recommendedAction": "cleanArtifacts",
      "reason": null,
      "confidence": "88%"
    }
    ```"#;
    let parsed = ai::parse(raw, "deepseek".into()).unwrap();
    assert_eq!(parsed.category, Category::Active);
    assert_eq!(parsed.recommended_action, Recommendation::CleanArtifacts);
    assert!(parsed.features.is_empty());
    assert!((parsed.confidence - 0.88).abs() < 1e-6);

    let trailing_arr = r#"{
      "summary": "演示工具",
      "features": ["功能一", "功能二",],
      "category": "demo",
      "recommended_action": "delete",
      "confidence": 0.9,
    }"#;
    let parsed2 = ai::parse(trailing_arr, "deepseek".into()).unwrap();
    assert_eq!(parsed2.category, Category::Lab);
    assert_eq!(parsed2.recommended_action, Recommendation::Trash);
    assert_eq!(parsed2.features, vec!["功能一", "功能二"]);

    assert!(ai::is_retryable_error(&ai::format_http_error(
        429,
        r#"{"message":"Rate limit"}"#
    )));
    assert!(ai::is_retryable_error(&super::i18n_err::msg(
        "ai.timeout",
        "Timed out connecting to the model service"
    )));
    assert!(!ai::is_retryable_error(&ai::format_http_error(
        402,
        r#"{"message":"Insufficient Balance"}"#
    )));
    assert!(!ai::is_retryable_error(&ai::format_http_error(
        401,
        r#"{"message":"Invalid API key"}"#
    )));
}

#[test]
fn locale_defaults_and_legacy_config_cache_compat() {
    assert_eq!(Locale::default(), Locale::System);
    assert_eq!(Locale::System.resolved(), "en");
    assert_eq!(Locale::En.resolved(), "en");
    assert_eq!(Locale::ZhCn.resolved(), "zh-CN");
    assert_eq!(serde_json::to_string(&Locale::System).unwrap(), "\"system\"");
    assert_eq!(serde_json::to_string(&Locale::En).unwrap(), "\"en\"");
    assert_eq!(serde_json::to_string(&Locale::ZhCn).unwrap(), "\"zh-CN\"");
    assert_eq!(normalize_locale(Some("zh-CN")), Some("zh-CN"));
    assert_eq!(normalize_locale(Some("zh")), Some("zh-CN"));
    assert_eq!(normalize_locale(Some("en-US")), Some("en"));
    assert_eq!(normalize_locale(Some("  ")), None);

    let legacy_config: AppConfig = serde_json::from_str(
        r#"{"scanRoots":[],"targetDir":"/tmp/out","mode":"unified","artifactRules":[],"ignoredPaths":[],"ai":{"provider":"deepseek","baseUrl":"https://api.deepseek.com","model":"deepseek-chat","models":[]}}"#,
    )
    .unwrap();
    assert_eq!(legacy_config.locale, Locale::System);

    let legacy_assessment: AiAssessment = serde_json::from_str(
        r#"{"summary":"Legacy","category":"active","recommendedAction":"keep","reason":"ok","confidence":0.8,"analyzedAt":1,"provider":"deepseek"}"#,
    )
    .unwrap();
    assert_eq!(legacy_assessment.locale, None);
}

#[test]
fn providers_include_overseas_presets_and_keep_existing_serde() {
    assert_eq!(serde_json::to_string(&Provider::Deepseek).unwrap(), "\"deepseek\"");
    assert_eq!(serde_json::to_string(&Provider::OpenaiCompatible).unwrap(), "\"openai_compatible\"");
    assert_eq!(serde_json::to_string(&Provider::Gemini).unwrap(), "\"gemini\"");
    assert_eq!(serde_json::to_string(&Provider::Ollama).unwrap(), "\"ollama\"");
    assert_eq!(serde_json::to_string(&Provider::Openai).unwrap(), "\"openai\"");
    assert_eq!(serde_json::to_string(&Provider::Anthropic).unwrap(), "\"anthropic\"");
    assert_eq!(serde_json::to_string(&Provider::Openrouter).unwrap(), "\"openrouter\"");

    let f = Fixture::new();
    for (provider, account) in [
        (Provider::Openai, "openai"),
        (Provider::Anthropic, "anthropic"),
        (Provider::Openrouter, "openrouter"),
    ] {
        let ai = AiConfig {
            provider,
            base_url: "https://example.org/v1".into(),
            model: "model".into(),
            models: vec![],
        };
        f.s.set_key(&ai, Some(format!("key-{account}"))).unwrap();
        assert_eq!(f.s.key(&ai).unwrap(), Some(format!("key-{account}")));
        f.s.set_key(&ai, None).unwrap();
    }
}

#[test]
fn bilingual_instructions_and_localized_parse_persist_locale() {
    assert!(ai::instruction("en").contains("20–45 words"));
    assert!(ai::instruction("zh-CN").contains("35–90 字"));
    let parsed = ai::parse_localized(ANSWER, "openai".into(), "zh-CN").unwrap();
    assert_eq!(parsed.locale.as_deref(), Some("zh-CN"));
    let parsed_en = ai::parse_localized(ANSWER, "anthropic".into(), "en").unwrap();
    assert_eq!(parsed_en.locale.as_deref(), Some("en"));
    let brief_en = ai::brief_for_locale(
        &Fixture::new().scan().projects.remove(0),
        "en",
    )
    .unwrap()
    .brief;
    assert!(brief_en.contains("Source paths") || brief_en.contains("App & modules"));
}

#[test]
fn structured_ipc_errors_round_trip_and_extract_outer_context() {
    let raw = super::i18n_err::msg_with(
        "github.syncFailed",
        "Failed to sync GitHub repos: rate limited",
        &[("detail", serde_json::json!("rate limited"))],
    );
    assert!(raw.starts_with(super::i18n_err::PREFIX));
    let payload: serde_json::Value =
        serde_json::from_str(raw.strip_prefix(super::i18n_err::PREFIX).unwrap()).unwrap();
    assert_eq!(payload["code"], "github.syncFailed");
    assert_eq!(payload["params"]["detail"], "rate limited");
    assert_eq!(payload["fallback"], "Failed to sync GitHub repos: rate limited");

    let wrapped = anyhow::anyhow!("outer context: {raw}: underlying io error").to_string();
    assert_eq!(super::i18n_err::extract(&wrapped), raw);
    assert_eq!(super::i18n_err::extract("plain error"), "plain error");
}

#[test]
fn platform_helpers_verbatim_hooks_and_path_normalization() {
    assert_eq!(
        platform::strip_verbatim_prefix_str(r"\\?\C:\Users\Alice\Projects\demo"),
        r"C:\Users\Alice\Projects\demo"
    );
    assert_eq!(
        platform::strip_verbatim_prefix_str(r"\\?\UNC\srv\share\Projects\demo"),
        r"\\srv\share\Projects\demo"
    );
    assert_eq!(
        platform::strip_verbatim_prefix_str("/Users/alice/Projects/demo"),
        "/Users/alice/Projects/demo"
    );

    #[cfg(windows)]
    {
        assert_eq!(platform::git_null_hooks_path(), "NUL");
        assert_eq!(
            platform::strip_verbatim_prefix(Path::new(r"\\?\C:\Users\Alice\demo")),
            PathBuf::from(r"C:\Users\Alice\demo")
        );
    }
    #[cfg(not(windows))]
    {
        assert_eq!(platform::git_null_hooks_path(), "/dev/null");
        assert_eq!(
            platform::strip_verbatim_prefix(Path::new("/Users/alice/demo")),
            PathBuf::from("/Users/alice/demo")
        );
    }

    assert!(!platform::find_git().as_os_str().is_empty());
    let home = Path::new("/Users/alice");
    let app_dir = platform::app_data_dir(home, "com.projtidy.desktop");
    assert!(app_dir.to_string_lossy().contains("com.projtidy.desktop"));

    // Cross-platform norm_path_str and decode_file_uri checks
    assert_eq!(ide_links::norm_path_str("/"), "/");
    assert_eq!(ide_links::norm_path_str("/tmp/ws/live-proj/"), "/tmp/ws/live-proj");
    assert_eq!(
        ide_links::norm_path_str(r"\\?\c:\Users\Alice\Projects\demo\"),
        "C:/Users/Alice/Projects/demo"
    );
    assert_eq!(
        ide_links::norm_path_str(r"C:\"),
        "C:/"
    );
    assert_eq!(
        ide_links::norm_path_str(r"\\?\UNC\server\share\repo\"),
        "//server/share/repo"
    );
    assert_eq!(
        ide_links::decode_file_uri("file:///c%3A/Users/Alice/Projects/%E4%B8%AD%E6%96%87/"),
        Some("C:/Users/Alice/Projects/中文".into())
    );
    assert_eq!(
        ide_links::decode_file_uri("file:///C:/Users/Alice/Projects/demo"),
        Some("C:/Users/Alice/Projects/demo".into())
    );
    assert_eq!(
        ide_links::decode_file_uri("file:///Users/alice/Projects/demo/"),
        Some("/Users/alice/Projects/demo".into())
    );

    let procs = ide_links::parse_tasklist_csv(
        "\"Code.exe\",\"1024\",\"Console\",\"1\",\"120,000 K\"\r\n\"webstorm64.exe\",\"2048\",\"Console\",\"1\",\"850,000 K\"\r\n",
    );
    assert!(procs.contains("code.exe"));
    assert!(procs.contains("webstorm64.exe"));
}
