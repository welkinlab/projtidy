use super::{clipped, database, metadata_text, private, ProjectRecord, Value};
use crate::i18n_err;
use anyhow::{ensure, Result};
use std::{collections::BTreeSet, fs, path::Path, sync::LazyLock};

const MODULES: [&str; 4] = ["apps", "packages", "services", "modules"];
const ENTRIES: &[&str] = &[
    "src/App.tsx",
    "src/App.jsx",
    "src/App.vue",
    "src/app/page.tsx",
    "src/app/layout.tsx",
    "app/page.tsx",
    "src/router/index.ts",
    "src/router/index.js",
    "src/routes/index.tsx",
    "src/pages/index.tsx",
    "src/pages/Home.tsx",
    "src/popup/App.tsx",
    "src/popup/App.vue",
    "src/popup/index.tsx",
    "src/content/index.ts",
    "src/background/index.ts",
    "src-tauri/src/lib.rs",
    "src/main.rs",
    "src/lib.rs",
    "main.py",
    "app.py",
    "server.py",
    "src/main.py",
    "server/index.ts",
    "server/app.ts",
    "src/server.ts",
    "src/index.ts",
    "index.ts",
    "index.js",
    "cmd/main.go",
    "main.go",
];

fn sensitive(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    [
        "api_key",
        "apikey",
        "secret",
        "password",
        "passwd",
        "access_token",
        "private_key",
        "bearer ",
        "sk-",
        "ghp_",
        "gho_",
        "-----begin",
    ]
    .iter()
    .any(|s| lower.contains(s))
}

pub(crate) fn redact(text: &str) -> String {
    text.lines()
        .filter(|line| !sensitive(line))
        .collect::<Vec<_>>()
        .join("\n")
}

pub(crate) fn allowed_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.starts_with('.')
        && !name.contains(char::is_control)
        && !private(name)
        && !database(name)
        && !sensitive(name)
        && !lower.contains("token")
        && !lower.contains("credentials")
        && !excluded_dir(&lower)
}

fn excluded_dir(lower: &str) -> bool {
    matches!(
        lower,
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | ".next"
            | ".nuxt"
            | ".venv"
            | "venv"
            | "build"
            | "__pycache__"
            | "deriveddata"
            | ".gradle"
            | ".turbo"
            | ".vite"
            | "coverage"
            | ".cache"
            | "tmp"
    )
}

// All probes, including fixed entry paths, must come through the same pruned walk.
struct Sources<'a> {
    root: &'a Path,
    files: BTreeSet<String>,
    modules: BTreeSet<String>,
}

impl<'a> Sources<'a> {
    fn collect(p: &'a ProjectRecord) -> Result<Self> {
        let root = p.path.as_path();
        // Validate ancestors from the filesystem root down, before probing children.
        let ancestors = root.ancestors().collect::<Vec<_>>();
        ensure!(
            root.is_absolute()
                && root
                    .file_name()
                    .and_then(|s| s.to_str())
                    .is_some_and(|name| !excluded_dir(&name.to_ascii_lowercase()))
                && ancestors
                    .iter()
                    .rev()
                    .all(|dir| {
                        dir.symlink_metadata()
                            .is_ok_and(|m| m.is_dir() && !crate::platform::is_symlink_or_reparse(&m))
                    })
                && crate::platform::canonicalize_clean(root)?
                    == crate::platform::strip_verbatim_prefix(root)
                && (p.identity.is_empty() || crate::models::identity(root)? == p.identity),
            "{}",
            i18n_err::msg("ai.projectPathChanged", "Project path changed; scan again")
        );
        let mut sources = Self {
            root,
            files: BTreeSet::new(),
            modules: BTreeSet::new(),
        };
        sources.visit(p, "", 3)?;
        Ok(sources)
    }

    fn visit(&mut self, p: &ProjectRecord, prefix: &str, remaining: usize) -> std::io::Result<()> {
        for entry in fs::read_dir(self.root.join(prefix))?.flatten() {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !allowed_name(&name) {
                continue;
            }
            let path = format!("{prefix}{name}");
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_file() {
                self.files.insert(path);
            } else if kind.is_dir()
                && remaining > 0
                && !p.artifacts.iter().any(|a| a.path == entry.path())
            {
                if MODULES.contains(&prefix.trim_end_matches('/')) {
                    self.modules.insert(path.clone());
                }
                // Monorepo containers add a prefix, e.g. apps/patient/src/views/Consult.vue.
                let depth = if MODULES.contains(&path.as_str()) {
                    remaining
                } else {
                    remaining - 1
                };
                let _ = self.visit(p, &format!("{path}/"), depth);
            }
        }
        Ok(())
    }

    fn read(&self, path: &str, limit: u64) -> Option<String> {
        if !self.files.contains(path) {
            return None;
        }
        let file = self.root.join(path);
        metadata_text(file.parent()?, file.file_name()?.to_str()?, limit)
            .filter(|s| !s.contains('\0'))
    }

    fn json(&self, path: &str) -> Option<Value> {
        serde_json::from_str(&self.read(path, 262144)?).ok()
    }

    fn toml(&self, path: &str) -> Option<toml::Value> {
        toml::from_str(&self.read(path, 131072)?).ok()
    }

    fn manifest_signals(&self) -> String {
        static TITLE: LazyLock<regex::Regex> =
            LazyLock::new(|| regex::Regex::new(r"(?is)<title\b[^>]*>(.*?)</title\s*>").unwrap());
        let mut out = Vec::new();
        let mut push = |s: &str| {
            let text = compact(&redact(s), 180);
            if !text.is_empty() && !out.contains(&text) {
                out.push(text);
            }
        };
        for path in ["index.html", "public/index.html"] {
            if let Some(html) = self.read(path, 65536) {
                if let Some(title) = TITLE.captures(&html) {
                    push(&title[1]);
                }
            }
        }
        for path in ["manifest.json", "public/manifest.json", "src/manifest.json"] {
            if let Some(v) = self.json(path) {
                for field in [&v["name"], &v["description"], &v["action"]["default_title"]] {
                    if let Some(s) = field.as_str() {
                        push(s);
                    }
                }
                for site in v["content_scripts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .flat_map(|script| script["matches"].as_array().into_iter().flatten())
                    .filter_map(Value::as_str)
                    .take(12)
                {
                    push(site);
                }
            }
        }
        if let Some(v) = self.json("src-tauri/tauri.conf.json") {
            if let Some(s) = v["productName"].as_str() {
                push(s);
            }
            for window in v["app"]["windows"].as_array().into_iter().flatten().take(8) {
                if let Some(s) = window["title"].as_str() {
                    push(s);
                }
            }
        }
        if let Some(v) = self.json("package.json") {
            for field in ["name", "description"] {
                if let Some(s) = v[field].as_str() {
                    push(s);
                }
            }
            if let Some(deps) = v["dependencies"].as_object() {
                for name in deps.keys().filter(|s| business_dependency(s)).take(20) {
                    push(name);
                }
            }
        }
        for path in ["pyproject.toml", "Cargo.toml"] {
            if let Some(v) = self.toml(path) {
                let sections = [
                    v.get("project"),
                    v.get("package"),
                    v.get("tool").and_then(|t| t.get("poetry")),
                ];
                for section in sections.into_iter().flatten() {
                    for field in ["name", "description"] {
                        if let Some(s) = section.get(field).and_then(toml::Value::as_str) {
                            push(s);
                        }
                    }
                }
                let mut deps = BTreeSet::new();
                for section in sections.into_iter().flatten().chain([&v]) {
                    match section.get("dependencies") {
                        Some(toml::Value::Table(t)) => deps.extend(t.keys().map(String::as_str)),
                        Some(toml::Value::Array(a)) => {
                            // PEP 508 requirements can include URLs or credentials after the name.
                            deps.extend(a.iter().filter_map(toml::Value::as_str).filter_map(|s| {
                                s.trim()
                                    .split(|c: char| {
                                        !c.is_ascii_alphanumeric() && !"-_.".contains(c)
                                    })
                                    .next()
                            }));
                        }
                        _ => {}
                    }
                }
                for name in deps.into_iter().filter(|s| *s != "python").take(16) {
                    push(name);
                }
            }
        }
        if let Some(xml) = self.read("pom.xml", 131072) {
            if let Ok(doc) = roxmltree::Document::parse(&xml) {
                for child in doc.root_element().children() {
                    match child.tag_name().name() {
                        "name" | "description" => push(child.text().unwrap_or_default()),
                        "dependencies" => {
                            for name in child
                                .children()
                                .filter(|e| e.tag_name().name() == "dependency")
                                .filter_map(|d| {
                                    d.children()
                                        .find(|e| e.tag_name().name() == "artifactId")?
                                        .text()
                                })
                                .take(16)
                            {
                                push(name);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        for module in self.modules.iter().take(12) {
            push(module);
            if let Some(v) = self.json(&format!("{module}/package.json")) {
                if let Some(s) = v["description"].as_str() {
                    push(s);
                }
            }
            if let Some(v) = self.toml(&format!("{module}/Cargo.toml")) {
                if let Some(s) = v
                    .get("package")
                    .and_then(|p| p.get("description"))
                    .and_then(toml::Value::as_str)
                {
                    push(s);
                }
            }
        }
        out.join(" | ")
    }

    fn source_tree(&self) -> Vec<&str> {
        let mut paths: Vec<_> = self
            .files
            .iter()
            .filter(|path| {
                matches!(
                    path.rsplit('.')
                        .next()
                        .unwrap_or_default()
                        .to_ascii_lowercase()
                        .as_str(),
                    "ts" | "tsx"
                        | "js"
                        | "jsx"
                        | "mjs"
                        | "cjs"
                        | "vue"
                        | "svelte"
                        | "astro"
                        | "html"
                        | "rs"
                        | "go"
                        | "py"
                        | "java"
                        | "kt"
                        | "swift"
                        | "rb"
                        | "php"
                        | "cs"
                        | "c"
                        | "cpp"
                        | "h"
                        | "dart"
                        | "sh"
                        | "scala"
                        | "sql"
                        | "graphql"
                        | "proto"
                        | "ex"
                        | "exs"
                        | "lua"
                        | "ipynb"
                        | "mdx"
                )
            })
            .collect();
        paths.sort_by_key(|p| {
            !p.split('/').any(|s| {
                matches!(
                    s,
                    "pages"
                        | "views"
                        | "screens"
                        | "routes"
                        | "router"
                        | "features"
                        | "api"
                        | "controllers"
                        | "handlers"
                        | "services"
                        | "app"
                        | "popup"
                )
            })
        });
        paths.into_iter().take(70).map(String::as_str).collect()
    }

    fn doc_signals(&self, locale: &str) -> String {
        let mut readmes: Vec<_> = self
            .files
            .iter()
            .filter(|p| !p.contains('/') && p.to_ascii_lowercase().starts_with("readme"))
            .collect();
        readmes.sort_by_key(|p| !p.eq_ignore_ascii_case("README.md"));
        for path in readmes.into_iter().take(8) {
            if let Some(text) = self.read(path, 16384) {
                let clean = redact(&text);
                if !clean.trim().is_empty() && !is_template_readme(&clean) {
                    return format!("README {}", clipped(&clean, 1200));
                }
            }
        }
        let mut docs = vec![if locale == "zh-CN" {
            "[README 缺失或为默认模板]".to_string()
        } else {
            "[README missing or default template]".to_string()
        }];
        let extra = self
            .files
            .iter()
            .filter_map(|p| {
                let file = p.strip_prefix("docs/")?;
                (!file.contains('/') && file.to_ascii_lowercase().ends_with(".md"))
                    .then_some(p.as_str())
            })
            .take(2);
        for path in ["PRD.md", "CLAUDE.md", "AGENTS.md", "DESIGN.md", "SPEC.md"]
            .into_iter()
            .chain(extra)
        {
            if let Some(text) = self.read(path, 12288) {
                docs.push(format!("{path} {}", clipped(&redact(&text), 500)));
            }
        }
        docs.join("\n")
    }

    fn entry_snippets(&self) -> String {
        ENTRIES
            .iter()
            .filter_map(|path| {
                let text = self.read(path, 12 * 1024)?;
                let snippet = compact(&redact(&text), 600);
                (!snippet.is_empty()).then(|| format!("{path} {snippet}"))
            })
            .take(3)
            .collect::<Vec<_>>()
            .join("\n")
    }
}

fn business_dependency(name: &str) -> bool {
    ![
        "@types/",
        "eslint",
        "prettier",
        "@eslint/",
        "@vitejs/",
        "@typescript-eslint/",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
        && !matches!(
            name,
            "typescript" | "tslib" | "postcss" | "autoprefixer" | "vite" | "webpack"
        )
}

fn compact(text: &str, limit: usize) -> String {
    clipped(
        &text.split_whitespace().collect::<Vec<_>>().join(" "),
        limit,
    )
}

pub(crate) fn is_template_readme(text: &str) -> bool {
    if text.chars().count() > 4000 {
        return false;
    }
    let lower = text.to_ascii_lowercase();
    // A template attribution in a product README is not enough to discard it.
    if [
        "核心功能",
        "功能介绍",
        "功能特性",
        "使用场景",
        "## features",
        "## key features",
    ]
    .iter()
    .any(|s| lower.contains(s))
    {
        return false;
    }
    [
        "react + typescript + vite",
        "react + vite",
        "this template should help get you started developing with vue 3 in vite",
        "create-next-app",
        "bootstrapped with create react app",
        "bootstrapped with [create react app]",
        "tauri + react + typescript",
    ]
    .iter()
    .any(|s| lower.contains(s))
}

#[cfg(test)]
pub(super) fn collect(p: &ProjectRecord) -> Result<String> {
    collect_for_locale(p, "zh-CN")
}

pub(super) fn collect_for_locale(p: &ProjectRecord, locale: &str) -> Result<String> {
    let zh = locale == "zh-CN";
    let sources = Sources::collect(p)?;
    let commits = p
        .git
        .recent_commit_subjects
        .iter()
        .take(10)
        .filter(|s| !sensitive(s))
        .map(|s| clipped(s, 64))
        .collect::<Vec<_>>()
        .join(" / ");
    let header = if zh {
        format!(
            "项目 {} 分组 {:?} 最近修改 {} Git 仓库 {} 未提交 {} 产物字节 {}\n提交 {}",
            clipped(&redact(&p.name), 100),
            p.source_group,
            p.source_last_modified,
            p.git.is_repo,
            p.git.dirty_count.saturating_add(p.git.untracked_count),
            p.artifact_bytes,
            commits
        )
    } else {
        format!(
            "Project {} group {:?} last modified {} Git repo {} uncommitted {} artifact bytes {}\ncommits {}",
            clipped(&redact(&p.name), 100),
            p.source_group,
            p.source_last_modified,
            p.git.is_repo,
            p.git.dirty_count.saturating_add(p.git.untracked_count),
            p.artifact_bytes,
            commits
        )
    };
    // Reserve space for each kind of evidence and redistribute unused capacity.
    let paths = sources.source_tree();
    let tree_reserve = paths
        .iter()
        .map(|path| path.chars().count() + 2)
        .sum::<usize>()
        .min(800);
    let sections = if zh {
        [
            ("应用与模块", sources.manifest_signals(), 680),
            ("文档", sources.doc_signals(locale), 1000),
            ("入口", sources.entry_snippets(), 1350),
        ]
    } else {
        [
            ("App & modules", sources.manifest_signals(), 680),
            ("Docs", sources.doc_signals(locale), 1000),
            ("Entry", sources.entry_snippets(), 1350),
        ]
    };
    let paths_label = if zh { "\n源码路径 " } else { "\nSource paths " };
    let mut spare = 4800usize.saturating_sub(
        header.chars().count()
            + tree_reserve
            + paths_label.chars().count()
            + sections
                .iter()
                .map(|(label, text, reserve)| {
                    label.chars().count() + 2 + text.chars().count().min(*reserve)
                })
                .sum::<usize>(),
    );
    let mut result = header;
    for (label, text, reserve) in sections {
        if text.is_empty() {
            continue;
        }
        let extra = spare.min(text.chars().count().saturating_sub(reserve));
        spare -= extra;
        result.push_str(&format!("\n{label} {}", clipped(&text, reserve + extra)));
    }
    // Fit business paths first, then sort for readability without cutting names.
    let mut remaining =
        4800usize.saturating_sub(result.chars().count() + paths_label.chars().count());
    let mut selected = Vec::new();
    for path in paths {
        let cost = path.chars().count() + if selected.is_empty() { 0 } else { 2 };
        if cost <= remaining {
            selected.push(path);
            remaining -= cost;
        }
    }
    if !selected.is_empty() {
        selected.sort_unstable();
        result.push_str(paths_label);
        result.push_str(&selected.join(", "));
    }
    Ok(clipped(&result, 4800))
}
