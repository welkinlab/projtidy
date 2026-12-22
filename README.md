<div align="center">

# ProjTidy

**A native 3-pane macOS desktop workbench for organizing local code projects, reclaiming gigabytes of build artifacts, understanding forgotten repos with AI, and syncing with GitHub.**

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-111827?logo=apple&logoColor=white)](https://github.com/welkinlab/projtidy)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-Backend-DEA584?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E.svg)](./LICENSE)

**English** · [简体中文](./README_ZH.md) · [IPC Reference](./IPC.md)

</div>

---

Every developer's Mac eventually turns into a graveyard of `~/Projects`, `~/Downloads`, IDE folders, half-finished AI experiments, and forgotten clones — silently hoarding **50–150 GB** of `node_modules`, Rust `target/`, `.venv`, and `.next` caches while leaving you wondering *"what on earth did I build in this folder 8 months ago?"*

**ProjTidy** turns your local code repositories into a crisp visual asset library, powered by a fast, safe **Rust + Tauri v2** core (~18 MB native app).

<p align="center">
  <img src="./docs/screenshots/workbench-dark.png" alt="ProjTidy macOS Dark Workbench" width="100%" />
</p>

---

## Key Features

### 1. Visual 3-Pane Asset Library (Cards + Sortable List)
- **Zero intrusion**: Reads your project folders without writing a single file inside them — all metadata, tags, notes, ratings, and caches live in `~/Library/Application Support/com.projtidy.desktop/` so your project `mtime` and `git status` stay untouched.
- **Multi-dimensional navigation**: Filter projects by **Category** (`Active`, `Lab`, `Refs`, `Archive`, `Cleanup`), **Repo Origin** (`Own`, `Fork`, `Third-party`), **Last Modified** (`<1m`, `1–6m`, `6m–1y`, `1–2y`, `2–3y`, `3y+`), **File Size** (`≥1 GB` down to `<10 MB`), **Smart Filters**, and **Custom Tags**.
- **Power-user workflow**: Zoomable cards, sortable list view, drag-and-drop categorization, multi-select inspector, `Space` Quick Look for `README.md`, and native Dark / Light / System themes.

<details>
<summary>View Light Theme Screenshot</summary>
<p align="center">
  <img src="./docs/screenshots/workbench-light.png" alt="ProjTidy macOS Light Workbench" width="100%" />
</p>
</details>

### 2. AI Functional Understanding (Not Just Tech Stacks)
- Instead of merely repeating *"this is a Next.js repo"*, ProjTidy extracts **business signals** (entry files, `index.html` title, Tauri/extension manifests, monorepo `apps/*`, key dependencies, and non-template docs) with **strict line-level secret redaction**.
- Summarizes **what the project actually does** in plain language + a **Core Features** bullet list + cleanup/archive recommendations.
- Supports **DeepSeek**, **Gemini**, **OpenAI-compatible endpoints**, and **local Ollama** (100% offline), with built-in automatic retry on transient errors, per-item live progress in the bottom status bar, and an offline Brief Export / Result Import workflow.

### 3. Safe Disk Slimming & Unified Archiving
- **Reclaim gigabytes in one click**: Detects regenerable build artifacts (`node_modules`, Rust `target`, `.next`, `.nuxt`, `.venv`, `dist`, `build`, Gradle/Xcode caches, etc.) and calculates exact reclaimable space per project.
- **Safety-first execution**:
  - **Never `rm -rf`** — every cleanup and project deletion moves files to **macOS Trash** so they stay recoverable.
  - **Dry-Run preview & risk gates** — flags uncommitted changes, unpushed commits, missing upstreams, stashes, sensitive filenames (`.env*`, keys — filenames only, never contents), and local databases.
  - **IDE link awareness** — detects active links in **Orca**, **JetBrains IDEs**, and **VS Code / Cursor / Trae / Windsurf**; blocks deletion if an active agent session is running, and optionally cleans stale IDE recent-project records (with `.projtidy.bak` backups).
  - **Unified archive workspace** — move projects into `~/CodeWorkspace/{active,lab,refs,archive/<year>}` with undoable audit logs (`actions-log.jsonl`) and auto-generated `INDEX.md`.

### 4. Built-in GitHub Cloud Asset Library & Safe Sync
- Syncs all your GitHub repositories via your local `gh` CLI — **completely isolated** from local disk stats and local trash queues.
- **Bidirectional local ↔ cloud linking**: Automatically matches cloned projects (including renamed GitHub usernames), inspects live **local vs. remote sync diff** (ahead/behind commits, dirty tree, untracked files), and supports **safe fast-forward `git push`** (never `--force`, never auto-commits).
- Manage cloud repos right from the desktop: AI README analysis, clone into workspace categories, toggle Archive / Visibility, or single-repo strong-confirmation deletion.

<p align="center">
  <img src="./docs/screenshots/github-sync-dark.png" alt="ProjTidy GitHub Cloud Sync Workbench" width="100%" />
</p>

---

## Privacy & Security Architecture

| Guarantee | How ProjTidy Enforces It |
| --- | --- |
| **No destructive deletes** | Uses macOS Trash API (`trash` crate); never invokes `rm -rf`. |
| **Zero project pollution** | Never creates `.projtidy` files inside your repos; preserves `mtime` and Git cleanliness. |
| **Secret protection** | API keys are stored in a `0600` private file (`secrets.json`), never in plain config or git. `.env*` / private key files are never read, and credential-like lines in snippets or error logs are redacted before leaving the process. |
| **Safe Git & GitHub ops** | `git push` strictly blocks force-push, diverged/behind branches, dirty trees, detached HEAD, and archived repos. Remote repo deletion requires exact `owner/repo` confirmation and is disabled in multi-select. |
| **TCC-friendly scanning** | Skips unrelated macOS protected folders (`Desktop`, `Documents`, `Downloads`) during path validation to avoid unnecessary permission popups. |

---

## Tech Stack

- **Desktop Shell & Backend**: [Tauri v2](https://v2.tauri.app/) + **Rust** (`rayon` parallel scanning, `rusqlite` read-only IDE inspection, `trash` macOS Trash integration, `reqwest` AI clients)
- **Frontend**: **React 19** + **TypeScript** + **Vite 7** + **Tailwind CSS v4** + **Lucide Icons** + **Recharts**
- **Testing**: 67 Rust unit/integration tests covering scanner, git origin classification, IDE link detection, TCC guard, safe push, AI redaction & tolerant JSON parsing.

---

## Download & Install (macOS)

### Option 1: Prebuilt Installer (Recommended)
1. Download the latest **`ProjTidy_0.1.0_aarch64.dmg`** from [GitHub Releases](https://github.com/welkinlab/projtidy/releases/latest).
2. Open the `.dmg` and drag **ProjTidy.app** into **Applications**.
3. Because this open-source release is currently ad-hoc signed (not Apple-notarized yet), if macOS reports that the app cannot be opened or is damaged, clear the quarantine attribute once:
   ```bash
   xattr -cr /Applications/ProjTidy.app
   ```

### Option 2: Build from Source (macOS)

### Prerequisites
- macOS (Apple Silicon or Intel)
- [Rust toolchain](https://rustup.rs/) (`cargo`, `rustc`)
- [Node.js](https://nodejs.org/) (v20+) & [pnpm](https://pnpm.io/) (`pnpm@10`)
- *(Optional)* [GitHub CLI (`gh`)](https://cli.github.com/) authenticated via `gh auth login` for GitHub Cloud features & fork verification

### Development & Release Build

```bash
# 1. Clone repository
git clone https://github.com/welkinlab/projtidy.git
cd projtidy

# 2. Install frontend dependencies
pnpm install

# 3. Run in development mode
pnpm tauri dev

# 4. Run Rust & TypeScript checks
(cd src-tauri && cargo test)
pnpm exec tsc --noEmit && pnpm run build

# 5. Build macOS .app bundle
pnpm tauri build --bundles app
# Output: src-tauri/target/release/bundle/macos/ProjTidy.app
```

> **Note on macOS Signing**: Local builds are unsigned / ad-hoc signed. If you build locally and macOS prompts about an unidentified developer, sign ad-hoc via:
> ```bash
> codesign --force --deep --sign - src-tauri/target/release/bundle/macos/ProjTidy.app
> ```

---

## Roadmap

- [ ] Signed & notarized universal macOS `.dmg` Releases + Homebrew Cask (`brew install --cask projtidy`)
- [ ] Full English & Chinese UI i18n toggle
- [ ] Custom build-artifact rules & scheduled background disk-usage alerts
- [ ] Monorepo sub-package breakdown & Docker/Homebrew cache insights

---

## Contributing & License

Issues, feature suggestions, and PRs are welcome! Please open an issue before making large architectural changes.

Licensed under the [MIT License](./LICENSE).
