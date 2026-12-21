import { useState, useEffect, type KeyboardEvent } from 'react'
import {
  Archive,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GitFork,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Download,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { byGroup, entries, groups, providers } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import type { AiConfig, AppConfig, Provider, ScanRoot } from '../types'
import { Select } from './Select'

type SettingsTab = 'ai' | 'github' | 'scan' | 'archive'

const TAB_META: Record<SettingsTab, { label: string; desc: string }> = {
  ai: {
    label: 'AI 分析',
    desc: '配置本地或云端模型服务，或通过脱敏 JSON 离线分析。',
  },
  github: {
    label: 'GitHub 与归属',
    desc: '区分我的项目、我的 Fork 与他人仓库，按需核验上游关系。',
  },
  scan: {
    label: '扫描范围',
    desc: '管理只读盘点的根目录、遍历深度与已忽略项目。',
  },
  archive: {
    label: '归档与清理',
    desc: '设置代码归档目录结构与可安全清理的构建产物规则。',
  },
}

const TAB_ORDER: SettingsTab[] = ['ai', 'github', 'scan', 'archive']

function tabFromTarget(id?: string): SettingsTab {
  if (id === 'origin-settings') return 'github'
  if (id === 'ai-settings') return 'ai'
  return 'ai'
}

const defaults: Record<Provider, AiConfig> = {
  deepseek: {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  ollama: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'llama3.2', models: [] },
  openai_compatible: {
    provider: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    models: [],
  },
  gemini: {
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
}

const builtin = [
  'node_modules',
  '.next',
  '.nuxt',
  '.turbo',
  'dist',
  '.vite',
  'coverage',
  'target',
  '.gradle',
  'build',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.cache',
  'DerivedData',
  'tmp',
]

const example = [
  {
    projectId: '使用导出的项目 ID',
    summary: '图表交互演示',
    features: ['按日期筛选销售数据', '切换折线图和柱状图'],
    category: 'lab',
    recommendedAction: 'keep',
    reason: '用于验证交互',
    confidence: 0.92,
  },
]

const names = {
  deepseek: '默认 · 云端',
  ollama: '本机运行',
  openai_compatible: '自定义服务',
  gemini: 'Google',
}

export function SettingsView() {
  const {
    target,
    config: current,
    setConfig,
    dirty,
    setDirty,
    notify,
    run,
    ask,
    busy,
    projects,
    exportBriefs,
    update,
    refresh,
  } = useWorkspace()
  const config = current!
  const [tab, setTab] = useState<SettingsTab>(() => tabFromTarget(target.id))
  const [draft, setDraft] = useState<AppConfig>(config)
  const [key, setKey] = useState('')
  const [rule, setRule] = useState('')
  const [ownerInput, setOwnerInput] = useState('')
  const [modelList, setModels] = useState<string[]>([])
  const [connection, setConnection] = useState('')
  const [verifyNote, setVerifyNote] = useState('')

  useEffect(() => {
    if (target.id === 'origin-settings') setTab('github')
    else if (target.id === 'ai-settings') setTab('ai')
  }, [target.id])

  const ai = draft.ai
  const changed = JSON.stringify(draft) !== JSON.stringify(config)
  const provider = ai.provider
  const hasKey =
    config.ai.provider === provider && config.ai.baseUrl === ai.baseUrl && config.ai.hasApiKey
  const aiReady = provider === 'ollama' || hasKey
  const enabledRoots = draft.scanRoots.filter((r) => r.enabled).length
  const enabledRules = draft.artifactRules.filter((r) => r.enabled).length

  useEffect(() => {
    setDirty(changed || !!key)
  }, [changed, key, setDirty])

  function patch(part: Partial<AppConfig>) {
    setDraft((d) => ({ ...d, ...part }))
    setConnection('')
  }
  function model(part: Partial<AiConfig>) {
    patch({ ai: { ...ai, ...part } })
  }
  function chooseProvider(p: Provider) {
    if (provider === p) return
    setKey('')
    setModels([])
    patch({ ai: p === config.ai.provider ? config.ai : defaults[p] })
  }
  function rebase(saved: typeof config) {
    setConfig(saved)
    setDraft(saved)
  }
  async function save() {
    const { provider, baseUrl, model, models } = draft.ai
    const ownersChanged =
      JSON.stringify(draft.myGitOwners) !== JSON.stringify(config.myGitOwners)
    const saved = await api.saveConfig({
      ...draft,
      ai: { provider, baseUrl: baseUrl.trim(), model: model.trim(), models },
    })
    rebase(saved)
    if (ownersChanged) await refresh()
  }
  function addOwner() {
    const val = ownerInput.trim().toLowerCase()
    if (!val) return
    if (/\s/.test(val) || val.length > 100) {
      notify({ bad: true, text: 'Git 账号名不能包含空白或超过 100 个字符' })
      return
    }
    if (draft.myGitOwners.includes(val)) {
      setOwnerInput('')
      return
    }
    if (draft.myGitOwners.length >= 50) {
      notify({ bad: true, text: '最多配置 50 个 Git 账号名' })
      return
    }
    patch({ myGitOwners: [...draft.myGitOwners, val] })
    setOwnerInput('')
  }
  function detectOwners() {
    void run('探测本机 Git 账号', async () => {
      const detected = await api.detectGitOwners()
      if (!detected.length) {
        notify({ text: '未探测到本机 GitHub 账号，请手动添加或运行 gh auth login' })
        return
      }
      const merged = [...draft.myGitOwners]
      let added = 0
      for (const name of detected) {
        const lower = name.toLowerCase()
        if (!merged.includes(lower)) {
          merged.push(lower)
          added++
        }
      }
      if (added > 0) patch({ myGitOwners: merged })
      notify({
        text: added
          ? '已探测并添加 ' + added + ' 个账号：' + detected.join('、') + '（请点击保存配置生效）'
          : '已包含全部探测到的账号：' + detected.join('、'),
      })
    })
  }
  function verifyForks() {
    void run('核验 GitHub Fork', async () => {
      setVerifyNote('')
      const rows = await api.verifyGithubForks()
      if (!rows.length) {
        const msg = '当前缓存中没有可核验的 GitHub 仓库'
        setVerifyNote(msg)
        notify({ text: msg })
        return
      }
      update(rows)
      const forks = rows.filter((r) => r.git.githubFork === true).length
      const msg = '已完成核验：共 ' + rows.length + ' 个 GitHub 项目，发现 ' + forks + ' 个 Fork'
      setVerifyNote(msg)
      notify({ text: msg })
    })
  }
  async function credential(clear: boolean) {
    await save()
    if (clear) await api.clearKey()
    else await api.setKey(key.trim())
    setKey('')
    const fresh = await api.config()
    rebase(fresh)
    notify({
      text: clear
        ? '已清除密钥'
        : fresh.ai.hasApiKey
          ? '已保存密钥到本机私有文件'
          : '暂时无法确认密钥是否已保存',
    })
  }
  function editRoot(r: ScanRoot, part: Partial<ScanRoot>) {
    patch({ scanRoots: draft.scanRoots.map((x) => (x === r ? { ...x, ...part } : x)) })
  }
  function directory(isTarget: boolean) {
    void run('选择目录', async () => {
      const path = await api.directory()
      if (!path) return
      if (isTarget) {
        patch({ targetDir: path })
        return
      }
      if (draft.scanRoots.some((r) => r.path === path)) {
        notify({ text: '该扫描目录已存在' })
        return
      }
      patch({
        scanRoots: [
          ...draft.scanRoots,
          { path, label: path.split('/').pop() || path, group: 'custom', depth: 1, enabled: true },
        ],
      })
    })
  }
  function addRule() {
    const name = rule.trim()
    if (
      !name ||
      name.includes('/') ||
      ['.', '..', '.git'].includes(name.toLowerCase()) ||
      draft.artifactRules.some((a) => a.name === name)
    ) {
      notify({ bad: true, text: '请填写不重复的单个目录名' })
      return
    }
    patch({ artifactRules: [...draft.artifactRules, { name, enabled: true }] })
    setRule('')
  }
  function loadModels() {
    void run('探测 Ollama', async () => {
      const choices = await api.ollama()
      setModels(choices)
      if (!choices.length) {
        notify({ text: '未找到本机模型，请在 Ollama 中安装模型' })
        return
      }
      model({ models: choices, model: choices.includes(ai.model) ? ai.model : choices[0] })
    })
  }
  function onNavKeyDown(e: KeyboardEvent<HTMLButtonElement>, currentTab: SettingsTab) {
    const idx = TAB_ORDER.indexOf(currentTab)
    let nextIdx = -1
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1
    if (nextIdx === -1) return
    e.preventDefault()
    const nextTab = TAB_ORDER[nextIdx]
    setTab(nextTab)
    e.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-settings-tab="${nextTab}"]`)
      ?.focus()
  }

  const models = provider === 'ollama' && modelList.length ? modelList : ai.models
  const meta = TAB_META[tab]

  return (
    <div className="settings-hub">
      <header className="settings-header row spread">
        <div className="settings-title-group">
          <div className="row settings-title-row">
            <h2>{meta.label}</h2>
            {changed ? (
              <span className="settings-dirty-badge">有未保存的修改</span>
            ) : (
              key && <span className="settings-dirty-badge">密钥尚未提交</span>
            )}
          </div>
          <small className="ellipsis">{meta.desc}</small>
        </div>
        <div className="row settings-actions">
          <button
            disabled={!dirty || !!busy}
            onClick={() => {
              setDraft(config)
              setKey('')
              setModels([])
              setConnection('')
            }}
          >
            撤销修改
          </button>
          <button
            className="primary"
            disabled={!changed || !!busy}
            onClick={() =>
              run('保存设置', async () => {
                await save()
                notify({
                  text: key
                    ? '配置已保存，请单独保存密钥'
                    : JSON.stringify(draft.myGitOwners) !== JSON.stringify(config.myGitOwners)
                      ? '设置已保存，所有项目归属已立即刷新'
                      : '设置已保存，扫描范围和规则在下次扫描时生效',
                })
              })
            }
          >
            <Save />
            保存配置
          </button>
        </div>
      </header>

      <div className="settings-body">
        <nav className="settings-nav" aria-label="设置分组">
          <button
            type="button"
            data-settings-tab="ai"
            aria-current={tab === 'ai' ? 'page' : undefined}
            onClick={() => setTab('ai')}
            onKeyDown={(e) => onNavKeyDown(e, 'ai')}
          >
            <Sparkles />
            <span className="grow ellipsis">AI 分析</span>
            <span className={'settings-nav-status ' + (aiReady ? 'ready' : 'idle')}>
              <i />
              {aiReady ? '已就绪' : '未配置'}
            </span>
          </button>

          <button
            type="button"
            data-settings-tab="github"
            aria-current={tab === 'github' ? 'page' : undefined}
            onClick={() => setTab('github')}
            onKeyDown={(e) => onNavKeyDown(e, 'github')}
          >
            <GitFork />
            <span className="grow ellipsis">GitHub 与归属</span>
            <b className="settings-nav-count">{draft.myGitOwners.length}</b>
          </button>

          <button
            type="button"
            data-settings-tab="scan"
            aria-current={tab === 'scan' ? 'page' : undefined}
            onClick={() => setTab('scan')}
            onKeyDown={(e) => onNavKeyDown(e, 'scan')}
          >
            <FolderSearch />
            <span className="grow ellipsis">扫描范围</span>
            <b className="settings-nav-count">
              {enabledRoots}/{draft.scanRoots.length}
            </b>
          </button>

          <button
            type="button"
            data-settings-tab="archive"
            aria-current={tab === 'archive' ? 'page' : undefined}
            onClick={() => setTab('archive')}
            onKeyDown={(e) => onNavKeyDown(e, 'archive')}
          >
            <Archive />
            <span className="grow ellipsis">归档与清理</span>
            <b className="settings-nav-count">{enabledRules}</b>
          </button>
        </nav>

        <div className="settings-pane scroll">
          <fieldset className="settings-stack" disabled={!!busy}>
            {tab === 'ai' && (
              <>
                <section className="panel" id="ai-settings">
                  <div className="row spread">
                    <h3>
                      <Sparkles />
                      AI 模型服务
                    </h3>
                    <span className={'settings-pill ' + (aiReady ? 'green' : 'muted')}>
                      {aiReady ? (provider === 'ollama' ? '本机模式' : '密钥已就绪') : '待配置密钥'}
                    </span>
                  </div>
                  <p className="muted">
                    本地项目分析会将文档、源码路径及最多 3 个入口源码片段等发送给所选模型。系统会过滤疑似凭据行，敏感项目建议使用本机模型。
                  </p>
                  <div className="providers">
                    {entries(providers).map(([p, label]) => (
                      <button
                        type="button"
                        className={p === provider ? 'chosen' : ''}
                        key={p}
                        onClick={() => chooseProvider(p)}
                      >
                        <strong>{label}</strong>
                        <small>{names[p]}</small>
                      </button>
                    ))}
                  </div>
                  {provider === 'openai_compatible' ? (
                    <label className="settings-field">
                      <span>Base URL</span>
                      <input
                        className="grow"
                        type="url"
                        placeholder="https://openrouter.ai/api/v1"
                        value={ai.baseUrl}
                        onChange={(e) => {
                          setKey('')
                          model({ baseUrl: e.target.value })
                        }}
                      />
                    </label>
                  ) : (
                    <div className="settings-endpoint row spread">
                      <small>服务地址</small>
                      <code>{defaults[provider].baseUrl}</code>
                    </div>
                  )}
                  <div className="row wrap settings-model-row">
                    <label className="settings-field grow">
                      <span>模型</span>
                      <input
                        className="grow"
                        placeholder="模型名称"
                        value={ai.model}
                        onChange={(e) => model({ model: e.target.value })}
                      />
                    </label>
                    {!!models.length && (
                      <Select
                        ariaLabel="快速切换模型"
                        placeholder="自定义模型"
                        value={models.includes(ai.model) ? ai.model : ''}
                        onChange={(v) => model({ model: v })}
                        options={models.map((m) => ({
                          value: m,
                          label: m,
                          hint:
                            m === 'deepseek-chat'
                              ? '推荐，性价比高'
                              : m === 'deepseek-reasoner'
                                ? '深度推理'
                                : undefined,
                        }))}
                      />
                    )}
                    {provider === 'ollama' && (
                      <button type="button" onClick={loadModels}>
                        <RefreshCw />
                        刷新本机模型
                      </button>
                    )}
                  </div>
                  {provider !== 'ollama' && (
                    <div className="settings-key-box">
                      <div className="row spread">
                        <h4 className="row">
                          <KeyRound />
                          API Key
                        </h4>
                        <small className={hasKey ? 'green' : 'muted'}>
                          {hasKey ? '已保存在本机私有文件（0600）' : '尚未配置密钥'}
                        </small>
                      </div>
                      <div className="row wrap">
                        <input
                          className="grow"
                          type="password"
                          autoComplete="new-password"
                          value={key}
                          onChange={(e) => setKey(e.target.value)}
                          placeholder="输入新密钥，不会显示已有密钥"
                        />
                        <button
                          type="button"
                          disabled={changed || !key.trim()}
                          onClick={() => run('保存密钥', () => credential(false))}
                        >
                          {hasKey ? '更新密钥' : '保存密钥'}
                        </button>
                        <button
                          type="button"
                          className="red"
                          disabled={changed || !hasKey}
                          onClick={() =>
                            ask({
                              title: '清除密钥？',
                              detail:
                                '将从本机私有文件中移除 ' +
                                providers[provider] +
                                ' 当前服务的密钥。',
                              label: '清除密钥',
                              accept: () => void run('清除密钥', () => credential(true)),
                            })
                          }
                        >
                          清除密钥
                        </button>
                      </div>
                      <small>
                        先保存配置，再单独保存或清除密钥。密钥保存在独立文件 secrets.json（权限
                        0600），不会写入 config.json，也无需输入系统密码。
                      </small>
                    </div>
                  )}
                  <div className="row wrap settings-test-row">
                    <button
                      type="button"
                      disabled={changed || !!key}
                      onClick={() =>
                        run('测试连接', async () => {
                          setConnection('')
                          setConnection((await api.test()) ? '连接成功' : '模型未返回内容')
                        })
                      }
                    >
                      测试连接
                    </button>
                    <small>将向当前模型发送一条虚拟测试请求。</small>
                    {connection && <strong className="green">{connection}</strong>}
                  </div>
                </section>

                <section className="panel">
                  <h3>
                    <ShieldCheck />
                    零配置 JSON 导入导出
                  </h3>
                  <p className="muted">
                    无需配置密钥。导出脱敏摘要交给任意 AI 工具分析后，再导入结果；请在分享前检查
                    文档与源码节选、相对路径、清单描述和提交标题。
                  </p>
                  <div className="row wrap">
                    <button
                      type="button"
                      disabled={!projects.length}
                      onClick={() => exportBriefs()}
                    >
                      <Download />
                      导出脱敏摘要 JSON
                    </button>
                    <button
                      type="button"
                      disabled={!projects.length}
                      onClick={() =>
                        run('选择分析文件', async () => {
                          const file = await api.openJson()
                          if (file)
                            ask({
                              title: '导入分析结果？',
                              detail: '将覆盖文件中匹配项目的评估和手动分类。\n' + file,
                              label: '确认导入',
                              accept: () =>
                                void run('导入分析', async () => {
                                  const rows = await api.importResults(file)
                                  update(rows)
                                  notify({ text: '已导入 ' + rows.length + ' 条分析结果' })
                                }),
                            })
                        })
                      }
                    >
                      <Upload />
                      导入 AI 分析结果 JSON
                    </button>
                  </div>
                  <details className="settings-example">
                    <summary>查看分析结果 JSON 示例</summary>
                    <pre className="code-box">{JSON.stringify(example, null, 2)}</pre>
                  </details>
                </section>
              </>
            )}

            {tab === 'github' && (
              <>
                <section className="panel" id="origin-settings">
                  <div className="row spread wrap">
                    <h3>
                      <GitFork />
                      我的 Git 账号与组织
                    </h3>
                    <button type="button" onClick={detectOwners}>
                      <ScanSearch />
                      自动探测本机账号
                    </button>
                  </div>
                  <p className="muted">
                    配置你自己的 Git 账号或组织名（忽略大小写），用于离线区分「我的项目」、「我的
                    Fork」与「他人仓库」。保存后立即生效，无需重新扫描磁盘。
                  </p>
                  <div className="tag-editor owner-editor row wrap">
                    {draft.myGitOwners.map((owner) => (
                      <button
                        key={owner}
                        type="button"
                        aria-label={'移除账号 ' + owner}
                        onClick={() =>
                          patch({ myGitOwners: draft.myGitOwners.filter((x) => x !== owner) })
                        }
                      >
                        {owner}
                        <X />
                      </button>
                    ))}
                    <input
                      placeholder="输入 GitHub / GitLab 用户名或组织名，按 Enter 添加"
                      aria-label="添加 Git 账号名"
                      value={ownerInput}
                      onChange={(e) => setOwnerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          addOwner()
                        }
                      }}
                    />
                    {ownerInput.trim() && (
                      <button type="button" onClick={addOwner}>
                        <Plus />
                        添加
                      </button>
                    )}
                  </div>
                  {!draft.myGitOwners.length && (
                    <div className="settings-callout amber">
                      尚未配置账号名，当前仅按提交作者做基础推断；建议点击「自动探测本机账号」或手动添加。
                    </div>
                  )}
                </section>

                <section className="panel">
                  <div className="row spread wrap">
                    <h3>
                      <ShieldCheck />
                      GitHub Fork 精准核验
                    </h3>
                    <button
                      type="button"
                      disabled={!projects.length || changed}
                      onClick={verifyForks}
                    >
                      <GitFork />
                      一键核验 GitHub Fork
                    </button>
                  </div>
                  <p className="muted">
                    仅在点击时通过本机已登录的 <code>gh</code> 只读查询 GitHub 仓库是否为 Fork
                    及上游父仓库信息。日常扫描与刷新保持完全离线、零网络耗时。
                  </p>
                  {changed && (
                    <small className="amber">请先保存当前未保存的配置后再执行核验。</small>
                  )}
                  {verifyNote && <div className="settings-callout green">{verifyNote}</div>}
                </section>
              </>
            )}

            {tab === 'scan' && (
              <>
                <section className="panel">
                  <div className="row spread wrap">
                    <h3>
                      <FolderSearch />
                      扫描根目录
                    </h3>
                    <button type="button" onClick={() => directory(false)}>
                      <FolderPlus />
                      添加扫描目录
                    </button>
                  </div>
                  <p className="muted">
                    关闭开关可保留预设，重新开启即可恢复。已删除的目录可通过「添加扫描目录」重新加入。
                  </p>
                  <div className="root-groups">
                    {byGroup(draft.scanRoots, (r) => r.group).map(([groupKey, items]) => (
                      <div className="root-group" key={groupKey}>
                        <h4>{groups[items[0].group]}</h4>
                        {items.map((r) => (
                          <div className="row setting-line" key={r.path}>
                            <label className="grow">
                              <input
                                type="checkbox"
                                role="switch"
                                checked={r.enabled}
                                onChange={(e) => editRoot(r, { enabled: e.target.checked })}
                              />
                              <code className="ellipsis" title={r.path}>
                                {r.path}
                              </code>
                            </label>
                            <Select
                              ariaLabel={r.label + ' 深度'}
                              value={String(r.depth)}
                              disabled={r.group === 'standalone'}
                              align="end"
                              options={[1, 2, 3, 4].map((d) => ({
                                value: String(d),
                                label: `深度 ${d}`,
                              }))}
                              onChange={(v) => editRoot(r, { depth: Number(v) })}
                            />
                            <button
                              type="button"
                              className="icon"
                              title="移除扫描目录"
                              onClick={() =>
                                patch({ scanRoots: draft.scanRoots.filter((x) => x !== r) })
                              }
                            >
                              <Trash2 />
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </section>

                <section className="panel">
                  <div className="row spread">
                    <h3>
                      <Undo2 />
                      已忽略项目
                    </h3>
                    <span className="settings-pill muted">{draft.ignoredPaths.length} 项</span>
                  </div>
                  {draft.ignoredPaths.length ? (
                    <div className="ignored-list">
                      {draft.ignoredPaths.map((p) => (
                        <div className="row spread setting-line" key={p}>
                          <code className="grow ellipsis" title={p}>
                            {p}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              patch({ ignoredPaths: draft.ignoredPaths.filter((x) => x !== p) })
                            }
                          >
                            <Undo2 />
                            恢复扫描
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="settings-empty-box">暂无已忽略项目</div>
                  )}
                </section>
              </>
            )}

            {tab === 'archive' && (
              <>
                <section className="panel">
                  <h3>
                    <Archive />
                    代码归档目标
                  </h3>
                  <div className="row spread settings-dir-bar">
                    <code className="grow ellipsis" title={draft.targetDir}>
                      {draft.targetDir}
                    </code>
                    <button type="button" onClick={() => directory(true)}>
                      <FolderOpen />
                      选择目录
                    </button>
                  </div>
                  <div className="mode-cards">
                    {(
                      entries({
                        unified: '统一归拢到代码工作区',
                        in_place: '原地子目录',
                      }) as ['unified' | 'in_place', string][]
                    ).map(([k, v]) => (
                      <label
                        key={k}
                        className={'mode-card ' + (draft.mode === k ? 'chosen' : '')}
                      >
                        <input
                          name="mode"
                          type="radio"
                          checked={draft.mode === k}
                          onChange={() => patch({ mode: k })}
                        />
                        <div className="mode-card-copy">
                          <strong>{v}</strong>
                          <small>
                            {k === 'unified'
                              ? '将归档项目集中移动到统一工作区目录下'
                              : '在各项目原父目录下按分类建子目录存放'}
                          </small>
                        </div>
                      </label>
                    ))}
                  </div>
                  <div className="code-box">
                    {['active', 'lab', 'refs', 'archive/' + new Date().getFullYear()].map((x) => (
                      <code key={x}>
                        {draft.mode === 'unified' ? draft.targetDir : '项目父目录'}/{x}/项目名
                      </code>
                    ))}
                  </div>
                  <small>索引始终导出到归档目标下的 INDEX.md。</small>
                </section>

                <section className="panel">
                  <div className="row spread">
                    <h3>
                      <Trash2 />
                      可清理产物规则
                    </h3>
                    <span className="settings-pill muted">
                      已启用 {enabledRules} / {draft.artifactRules.length}
                    </span>
                  </div>
                  <p className="muted">
                    按目录名匹配。target 限 Rust 或 Maven，build 限 Gradle 或
                    Maven。自定义规则请避开源码和本地数据目录。
                  </p>
                  <div className="rules">
                    {draft.artifactRules.map((a) => (
                      <div className="row rule-item" key={a.name}>
                        <label className="grow">
                          <input
                            type="checkbox"
                            checked={a.enabled}
                            onChange={(e) =>
                              patch({
                                artifactRules: draft.artifactRules.map((x) =>
                                  x === a ? { ...x, enabled: e.target.checked } : x,
                                ),
                              })
                            }
                          />
                          <code className="ellipsis" title={a.name}>
                            {a.name}
                          </code>
                        </label>
                        {!builtin.includes(a.name) && (
                          <button
                            type="button"
                            className="icon"
                            title="移除规则"
                            onClick={() =>
                              patch({
                                artifactRules: draft.artifactRules.filter((x) => x !== a),
                              })
                            }
                          >
                            <Trash2 />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="row">
                    <input
                      className="grow"
                      placeholder="输入自定义目录名（如 .parcel-cache）"
                      value={rule}
                      onChange={(e) => setRule(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && rule.trim()) {
                          e.preventDefault()
                          addRule()
                        }
                      }}
                    />
                    <button type="button" disabled={!rule.trim()} onClick={addRule}>
                      <Plus />
                      添加规则
                    </button>
                  </div>
                </section>
              </>
            )}
          </fieldset>
        </div>
      </div>
    </div>
  )
}
