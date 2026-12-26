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

Every developer's Mac eventually turns into a graveyard of `~/Projects`, `~/Downloads`, IDE workspaces, half-finished AI experiments, and forgotten clones — silently hoarding **50–150 GB** of `node_modules`, Rust `target/`, `.venv`, and `.next` caches while leaving you wondering *"what on earth did I build in this folder 8 months ago?"*

**ProjTidy** turns your local code repositories into a crisp visual asset library, powered by a fast, safe **Rust + Tauri v2** core (~18 MB native app) with instant **English & Simplified Chinese** UI switching.

<p align="center">
  <img src="./docs/screenshots/workbench-dark-en.png" alt="ProjTidy macOS Dark Workbench" width="100%" />
</p>

---

## Key Features

### 1. Visual 3-Pane Asset Library (Cards + Sortable List)
- **Zero intrusion**: Reads your project folders without writing a single file inside them — all metadata, tags, notes, ratings, and caches live in `~/Library/Application Support/com.projtidy.desktop/` so your project `mtime` and `git status` stay untouched.
- **Multi-dimensional navigation**: Filter projects by **Category** (`Active`, `Experimental`, `Reference`, `Archived`, `Needs cleanup`), **Repository Ownership** (`My projects`, `My forks`, `Third-party repos`), **Last Modified** (`<1m`, `1–6m`, `6–12m`, `1–2y`, `2–3y`, `3y+`), **File Size** (`1 GB+` down to `Under 10 MB`), **Smart Folders**, and **Custom Tags**.
- **Power-user workflow**: Resizable side panels, zoomable cards, sortable list view, drag-and-drop categorization, multi-select bulk inspector, `Space` Quick Look for `README.md`, native Dark / Light / System themes, and instant **English / 简体中文 / System** language hot-switching.

<details>
<summary>View Light Theme Screenshot</summary>
<p align="center">
  <img src="./docs/screenshots/workbench-light-en.png" alt="ProjTidy macOS Light Workbench" width="100%" />
</p>
</details>

### 2. Bilingual AI Functional Understanding (Not Just Tech Stacks)
- Instead of merely repeating *"this is a Next.js repo"*, ProjTidy extracts **business signals** (entry files, `index.html` title, Tauri/extension manifests, monorepo `apps/*`, key dependencies, and non-template docs) with **strict line-level secret redaction**.
- Summarizes **who the project was built for and what concrete problem it solves** in plain English or Simplified Chinese + a **Core Features** bullet list + cleanup/archive recommendations, while non-destructively preserving cached summaries across UI language switches.
- First-class provider presets for **local Ollama** (100% offline), **LM Studio** (local preset), **OpenAI**, **Anthropic (Claude)**, **Gemini**, **OpenRouter**, **DeepSeek**, and any **OpenAI-compatible** endpoint — plus automatic retry on transient errors, live bottom-bar batch progress, and a zero-config offline Redacted Brief JSON Export / Result Import workflow.

### 3. Safe Artifact Cleanup & Unified Archiving
- **Reclaim gigabytes in one click**: Detects regenerable build artifacts (`node_modules`, Rust `target`, `.next`, `.nuxt`, `.venv`, `dist`, `build`, `DerivedData`, Gradle caches, etc.) and calculates exact reclaimable space per project.
- **Safety-first execution**:
  - **Never `rm -rf`** — every artifact cleanup and project removal moves items to **macOS Trash** so they stay recoverable via Finder *Put Back*.
  - **Dry-Run preview & risk gates** — flags uncommitted changes, unpushed commits, missing upstreams, stashes, sensitive filenames (`.env*`, keys — filenames only, never contents), and local databases.
  - **IDE link awareness** — detects linked projects in **Orca**, **JetBrains IDEs**, and **VS Code / Cursor / Trae / Windsurf**; skips projects with active agent sessions, and optionally cleans stale IDE recent-project records (creating `.projtidy.bak` backups first).
  - **Unified archive workspace** — organize projects into `~/CodeWorkspace/{active,lab,refs,archive/<year>}` with undoable audit logs (`actions-log.jsonl`) and auto-generated `INDEX.md`.

### 4. Built-in GitHub Cloud Asset Library & Safe Sync
- Syncs your GitHub repositories via your local `gh` CLI — **completely isolated** from local disk stats and local trash queues.
- **Bidirectional local ↔ cloud linking**: Automatically matches cloned projects (including renamed GitHub usernames), inspects live **local vs. remote sync diff** (ahead/behind commits, dirty tree, untracked files), and supports **safe fast-forward `git push`** (never `--force`, never auto-commits).
- Manage cloud repos right from the desktop: AI README analysis, clone into workspace categories, toggle Archive / Visibility, or single-repo strong-confirmation deletion.

<p align="center">
  <img src="./docs/screenshots/github-sync-dark-en.png" alt="ProjTidy GitHub Cloud Sync Workbench" width="100%" />
</p>

---

## Privacy & Security Architecture

| Guarantee | How ProjTidy Enforces It |
| --- | --- |
| **No destructive deletes** | Uses macOS Trash API (`trash` crate); never invokes `rm -rf`. |
| **Zero project pollution** | Never creates `.projtidy` files inside your repos; preserves `mtime` and Git cleanliness. |
| **Secret protection** | API keys are stored in a `0600` private file (`secrets.json`), never in `config.json` or git. `.env*` / private key files are never read, and credential-like lines in snippets or error logs are redacted before leaving the process. |
| **Safe Git & GitHub ops** | `git push` strictly blocks force-push, diverged/behind branches, dirty-only trees, detached HEAD, and archived repos. Remote repo deletion requires exact `owner/repo` confirmation and is disabled in multi-select. |
| **TCC-friendly scanning** | Skips unrelated macOS protected folders (`Desktop`, `Documents`, `Downloads`) during path validation to avoid unnecessary permission popups. |

---

## Tech Stack

- **Desktop Shell & Backend**: [Tauri v2](https://v2.tauri.app/) + **Rust** (`rayon` parallel scanning, `rusqlite` read-only IDE inspection, `trash` macOS Trash integration, `reqwest` AI clients)
- **Frontend**: **React 19** + **TypeScript** + **Vite 7** + **Tailwind CSS v4** + **`i18next` / `react-i18next`** + **Lucide Icons** + **Recharts**
- **Testing**: 71 Rust unit/integration tests + 13 Vitest frontend parity/formatter/component tests covering scanner, git origin classification, IDE link detection, TCC guard, safe push, bilingual i18n key parity, AI redaction, and tolerant JSON parsing.

---

## Download & Install (macOS)

### Option 1: One-Click Install via Your AI Agent (Recommended)

Copy and paste this prompt into your AI coding agent (**Claude Code, Cursor, Codex, Antigravity, OpenCode**):

```text
Install ProjTidy (https://github.com/welkinlab/projtidy) on my Mac:
1. Check my macOS architecture (arm64 -> aarch64, x86_64 -> x64). If not macOS, stop and let me know.
2. Query the latest GitHub Release (welkinlab/projtidy). If a matching .dmg exists, download it with SHA256SUMS.txt to a temp folder, verify the SHA-256 checksum first, mount the DMG, copy ProjTidy.app to /Applications, detach the DMG, and clear the ad-hoc Gatekeeper quarantine flag with `xattr -cr /Applications/ProjTidy.app`.
3. If no prebuilt .dmg matches my Mac architecture yet, ask if I want to build locally from source (`git clone`, `pnpm install`, `pnpm tauri build --bundles app`) and install to /Applications.
4. Clean up temp files, verify ProjTidy.app is installed, and launch it.
```

### Option 2: Prebuilt DMG from GitHub Releases
1. Download the `.dmg` for your Mac (`ProjTidy_<version>_aarch64.dmg` for Apple Silicon or `ProjTidy_<version>_x64.dmg` for Intel) alongside `SHA256SUMS.txt` from [GitHub Releases](https://github.com/welkinlab/projtidy/releases/latest).
2. *(Recommended)* Verify the installer checksum before mounting:
   ```bash
   cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt --ignore-missing
   ```
3. Open the `.dmg` and drag **ProjTidy.app** into **Applications**.

> **Transparent note on macOS Gatekeeper**: ProjTidy is an independent open-source project built transparently in [GitHub Actions](./.github/workflows/release.yml). Until Apple Developer ID notarization is enrolled, prebuilt release binaries are ad-hoc signed, which causes macOS Gatekeeper to quarantine downloaded `.dmg` apps on first launch. After verifying `SHA256SUMS.txt`, you can either clear the quarantine flag once:
> ```bash
> xattr -cr /Applications/ProjTidy.app
> ```
> or **build locally from source in ~2 minutes** using Option 3 below (local builds run natively on your Mac without internet quarantine flags).

### Option 3: Build from Source in ~2 Minutes (macOS)

#### Prerequisites
- macOS 13+ (Apple Silicon or Intel)
- [Rust toolchain](https://rustup.rs/) (`cargo`, `rustc`)
- [Node.js](https://nodejs.org/) (v20+) & [pnpm](https://pnpm.io/) (`pnpm@10`)
- *(Optional)* [GitHub CLI (`gh`)](https://cli.github.com/) authenticated via `gh auth login` for GitHub Cloud features & fork verification

#### Development & Release Build

```bash
# 1. Clone repository
git clone https://github.com/welkinlab/projtidy.git
cd projtidy

# 2. Install frontend dependencies
pnpm install

# 3. Run in development mode
pnpm tauri dev

# 4. Run frontend & Rust test suites
pnpm test && pnpm build
cargo test --manifest-path src-tauri/Cargo.toml

# 5. Build native macOS .app bundle
pnpm tauri build --bundles app
# Output: src-tauri/target/release/bundle/macos/ProjTidy.app
```

> **Local ad-hoc signing tip**: If you move a locally built `.app` into `/Applications`, ad-hoc sign it cleanly with:
> ```bash
> codesign --force --deep --sign - src-tauri/target/release/bundle/macos/ProjTidy.app
> ```

---

## Roadmap

- [x] Full English & Simplified Chinese UI i18n hot-switch + bilingual AI analysis & overseas provider presets
- [ ] Publish official Homebrew Tap (`welkinlab/homebrew-tap`; Cask template ready in [`packaging/homebrew/`](./packaging/homebrew/))
- [ ] Apple Developer ID signing & notarization for zero-friction `.dmg` and Homebrew Cask installs
- [ ] Custom build-artifact rules & scheduled background disk-usage alerts
- [ ] Monorepo sub-package breakdown & Docker/Homebrew cache insights

---

## Contributing & License

Issues, feature suggestions, and PRs are welcome! Please open an issue before making large architectural changes.

Licensed under the [MIT License](./LICENSE).
