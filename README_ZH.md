<div align="center">

# ProjTidy

**专为 macOS 开发者打造的原生三栏代码项目资产管家：多目录盘点、构建产物安全瘦身、AI 业务用途解析与 GitHub 云端协同工作台。**

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-111827?logo=apple&logoColor=white)](https://github.com/welkinlab/projtidy)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-Backend-DEA584?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E.svg)](./LICENSE)

[English](./README.md) · **简体中文** · [IPC 接口文档](./IPC.md)

</div>

---

开发者的 Mac 电脑里往往散落着几十甚至上百个代码目录：`~/Projects`、`~/Downloads`、JetBrains / Cursor / Orca 工作区、各种 AI 实验 Demo 和顺手 Clone 的开源仓库——一边默默吃掉 **50～150 GB** 的 `node_modules` / Rust `target` / `.venv` / `.next` 磁盘空间，一边让你对着一堆目录名发呆：**「这个项目半年前到底是干嘛的？还能不能删？」**

**ProjTidy** 采用高密度的原生三栏视觉资产库交互，底层基于 **Tauri v2 + Rust** 构建（安装包仅 ~18 MB），让你像管理数字资产一样优雅地盘点、理解、瘦身和归档本地与 GitHub 云端的所有代码项目。

<p align="center">
  <img src="./docs/screenshots/workbench-dark.png" alt="ProjTidy macOS 深色工作台" width="100%" />
</p>

---

## 核心特性

### 1. 原生三栏代码资产库（卡片 + 可排序列表）
- **零侵入式管理**：所有标签、星级、备注、分类与扫描缓存均保存在独立应用目录（`~/Library/Application Support/com.projtidy.desktop/`），**绝不向你的项目文件夹写入任何文件**，不破坏项目修改时间与 `git status`。
- **多维极速筛选**：按 **分类文件夹**（正式活跃 / 实验验证 / 参考学习 / 长期归档 / 建议清理）、**仓库归属**（我的项目 / 我的 Fork / 他人仓库）、**最后修改时间**（1 个月内～3 年以上）、**文件大小**（1 GB+～10 MB 以下）、**风险预警** 与 **自定义标签** 随时切片浏览。
- **高效交互细节**：可拖拽左右分栏宽度、卡片缩放滑块、多选批量检查器、拖拽改分类、`Space` 键 Quick Look 预览 `README.md`、深浅色与跟随系统主题。

<details>
<summary>查看浅色主题截图</summary>
<p align="center">
  <img src="./docs/screenshots/workbench-light.png" alt="ProjTidy macOS 浅色工作台" width="100%" />
</p>
</details>

### 2. AI 业务用途深度解析（不止识别技术栈）
- 不再只是机械复读「这是一个 React 项目」——后端自动采集业务线索（`index.html` 标题、Tauri/浏览器插件配置、Monorepo `apps/*`、核心业务依赖、跳过模板 README 自动寻找 `PRD.md` / `docs/` 与关键入口源码片段），并进行**行级敏感凭据脱敏**。
- 输出通俗中文**业务用途摘要** + **核心功能要点列表** + 整理/瘦身/归档建议。
- 支持 **DeepSeek**、**Gemini**、**任意 OpenAI 兼容接口** 与 **本机 Ollama（100% 离线）**，支持批量逐项实时刷新、底部状态栏进度条与停止、临时错误自动重试（最多 2 次）以及离线导出摘要 / 导入结果工作流。

### 3. 安全磁盘瘦身、IDE 关联检测与统一归档
- **一键释放几十 GB 空间**：自动识别可再生构建产物（`node_modules`、Rust `target`、`.next`、`.venv`、`dist`、`build` 等），直观展示源码与产物占比。
- **安全红线设计**：
  - **绝不 `rm -rf`**：所有产物清理与项目删除一律走 **macOS 废纸篓**，随时可恢复。
  - **风险预警与操作预演**：自动标记未提交改动、未推送提交、无远端分支、Stash、本地数据库与敏感文件名（仅检出文件名，绝不读取 `.env*` / 私钥内容）。
  - **IDE 关联感知与安全清理**：自动检测项目在 **Orca**、**JetBrains 全家桶**、**VS Code / Cursor / Trae / Windsurf** 中的关联记录；若存在活跃 Agent 会话则拦截删除，删除后可选同步清理 IDE 最近项目历史（操作前自动生成 `.projtidy.bak` 备份）。
  - **统一归档与可撤销日志**：支持归档至 `~/CodeWorkspace/{active,lab,refs,archive/<年份>}`，自动维护 `INDEX.md` 并记录可撤销的 JSONL 审计日志。

### 4. GitHub 云端仓库资产库与本地安全推送
- 复用本机 `gh` CLI 同步全部 GitHub 仓库，数据与本地磁盘统计/删除队列**完全隔离**。
- **本地 ↔ 云端双向联动**：自动匹配已克隆的本地项目（兼容曾改名的 GitHub 账号），一键查看本地与远端**版本差异**（领先/落后提交、未提交改动、未追踪文件），支持**安全 fast-forward 推送**（绝不 `--force`，绝不自动 `add/commit`）。
- 支持云端 README 预览与 AI 分析、按分类 Clone 到本地、切换归档/可见性，以及单仓库强确认删除。

<p align="center">
  <img src="./docs/screenshots/github-sync-dark.png" alt="ProjTidy GitHub 云端同步工作台" width="100%" />
</p>

---

## 隐私与安全承诺

- **零破坏性删除**：全程使用 macOS 废纸篓 API，无任何强制物理删除逻辑。
- **零目录污染**：独立存储配置与缓存，绝不在代码仓库内生成隐藏文件。
- **密钥与源码脱敏**：模型 API Key 以 `0600` 权限单独存放于 `secrets.json`；绝不读取 `.env*` 或私钥文件内容；发送给 AI 的源码片段与错误日志均经过正则脱敏。
- **防误弹 TCC 权限窗**：路径校验自动跳过无关的桌面/文档/下载等系统受保护目录。

---

## 下载与安装（macOS）

### 方式一：复制提示词交给 AI Agent 一键安装（推荐）

复制以下提示词发送给你的 AI 编程助手（**Claude Code / Cursor / Codex / Antigravity / OpenCode**）：

```text
请帮我在本机 Mac 上安装 ProjTidy（https://github.com/welkinlab/projtidy）：
1. 先检查当前系统与芯片架构（macOS arm64 对应 aarch64，x86_64 对应 x64）；若非 macOS 则停止并告知我。
2. 查询 welkinlab/projtidy 的最新 GitHub Release：若有对应架构的 .dmg，将其与 SHA256SUMS.txt 下载到临时目录，先完成 SHA-256 校验，再挂载 DMG 并将 ProjTidy.app 复制到 /Applications，卸载镜像后执行 `xattr -cr /Applications/ProjTidy.app` 清除开源自签名隔离属性。
3. 若当前 Release 暂无匹配我本机架构的预编译 DMG，先询问我是否改为本地源码编译安装（git clone + pnpm install + pnpm tauri build --bundles app）。
4. 清理临时文件，确认安装完成后帮我启动 ProjTidy。
```

### 方式二：直接下载安装包
1. 前往 [GitHub Releases](https://github.com/welkinlab/projtidy/releases/latest) 下载最新的 **`ProjTidy_0.1.0_aarch64.dmg`**（Apple Silicon）。
2. 双击打开 `.dmg`，将 **ProjTidy.app** 拖入 **应用程序（Applications）** 文件夹。
3. 由于当前开源版本暂未经过 Apple 开发者公证，如首次打开提示「已损坏」或「无法验证开发者」，在终端执行一次以下命令解除隔离属性即可：
   ```bash
   xattr -cr /Applications/ProjTidy.app
   ```

### 方式三：本地从源码构建（macOS）

### 环境要求
- macOS（Apple Silicon 或 Intel）
- [Rust 工具链](https://rustup.rs/)（`cargo` / `rustc`）
- [Node.js](https://nodejs.org/)（v20+）与 [pnpm](https://pnpm.io/)（`pnpm@10`）
- *（可选）* 已登录的 [GitHub CLI (`gh`)](https://cli.github.com/)（用于 GitHub 云端同步与 Fork 核验）

```bash
# 1. 克隆仓库
git clone https://github.com/welkinlab/projtidy.git
cd projtidy

# 2. 安装前端依赖
pnpm install

# 3. 启动开发模式
pnpm tauri dev

# 4. 运行测试与类型检查（含 67 项 Rust 单元测试）
(cd src-tauri && cargo test)
pnpm exec tsc --noEmit && pnpm run build

# 5. 构建 macOS Release 应用包
pnpm tauri build --bundles app
# 产物位置：src-tauri/target/release/bundle/macos/ProjTidy.app
```

> **签名提示**：本地打包的 `.app` 默认为未公证构建，可在本地执行 ad-hoc 签名以稳定运行：
> ```bash
> codesign --force --deep --sign - src-tauri/target/release/bundle/macos/ProjTidy.app
> ```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎提 Issue、讨论需求或提交 PR。
