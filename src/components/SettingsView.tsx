import { useState, useEffect, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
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
import { applyLocale, type AppLocale } from '../i18n'
import { byGroup, entries, groups, providers } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import type { AiConfig, AppConfig, Provider, ScanRoot } from '../types'
import { Select } from './Select'

type SettingsTab = 'ai' | 'github' | 'scan' | 'archive'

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
  openai: {
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'o4-mini'],
  },
  anthropic: {
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-3-5-haiku-20241022'],
  },
  openrouter: {
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet', 'google/gemini-2.0-flash-001'],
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

const languageOptions = [
  { value: 'system', labelKey: 'settings:language.system' },
  { value: 'en', labelKey: 'settings:language.en' },
  { value: 'zh-CN', labelKey: 'settings:language.zhCN' },
] as const satisfies readonly { value: AppLocale; labelKey: string }[]

export function SettingsView() {
  const { t } = useTranslation()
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
    changeLocale,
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
  function applyLmStudio() {
    setKey('')
    setModels([])
    patch({
      ai: {
        provider: 'openai_compatible',
        baseUrl: 'http://localhost:1234/v1',
        model: provider === 'openai_compatible' ? ai.model : '',
        models: [],
      },
    })
  }
  function rebase(saved: typeof config) {
    setConfig(saved)
    setDraft(saved)
    applyLocale((saved.locale ?? 'system') as AppLocale)
  }
  async function save() {
    const { provider: providerNext, baseUrl, model: modelNext, models } = draft.ai
    const ownersChanged =
      JSON.stringify(draft.myGitOwners) !== JSON.stringify(config.myGitOwners)
    const saved = await api.saveConfig({
      ...draft,
      ai: { provider: providerNext, baseUrl: baseUrl.trim(), model: modelNext.trim(), models },
    })
    rebase(saved)
    if (ownersChanged) await refresh()
  }
  function handleLocaleChange(next: AppLocale) {
    setDraft((d) => ({ ...d, locale: next }))
    void changeLocale(next).catch((e) => {
      setDraft((d) => ({ ...d, locale: (config.locale ?? 'system') as AppLocale }))
      notify({ text: String(e), bad: true })
    })
  }
  function addOwner() {
    const val = ownerInput.trim().toLowerCase()
    if (!val) return
    if (/\s/.test(val) || val.length > 100) {
      notify({ bad: true, text: t('settings:github.invalidOwner') })
      return
    }
    if (draft.myGitOwners.includes(val)) {
      setOwnerInput('')
      return
    }
    if (draft.myGitOwners.length >= 50) {
      notify({ bad: true, text: t('settings:github.tooManyOwners') })
      return
    }
    patch({ myGitOwners: [...draft.myGitOwners, val] })
    setOwnerInput('')
  }
  function detectOwners() {
    void run('detectOwners', async () => {
      const detected = await api.detectGitOwners()
      if (!detected.length) {
        notify({ text: t('settings:github.noDetected') })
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
          ? t('settings:github.detectedAdded', { count: added, names: detected.join(', ') })
          : t('settings:github.detectedAll', { names: detected.join(', ') }),
      })
    })
  }
  function verifyForks() {
    void run('verifyForks', async () => {
      setVerifyNote('')
      const rows = await api.verifyGithubForks()
      if (!rows.length) {
        const msg = t('settings:github.noRepos')
        setVerifyNote(msg)
        notify({ text: msg })
        return
      }
      update(rows)
      const forks = rows.filter((r) => r.git.githubFork === true).length
      const msg = t('settings:github.verified', { total: rows.length, forks })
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
        ? t('settings:ai.keyCleared')
        : fresh.ai.hasApiKey
          ? t('settings:ai.keySaved')
          : t('settings:ai.keyUnsure'),
    })
  }
  function editRoot(r: ScanRoot, part: Partial<ScanRoot>) {
    patch({ scanRoots: draft.scanRoots.map((x) => (x === r ? { ...x, ...part } : x)) })
  }
  function directory(isTarget: boolean) {
    void run('chooseDirectory', async () => {
      const path = await api.directory()
      if (!path) return
      if (isTarget) {
        patch({ targetDir: path })
        return
      }
      if (draft.scanRoots.some((r) => r.path === path)) {
        notify({ text: t('settings:scan.duplicateRoot') })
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
      notify({ bad: true, text: t('settings:archive.invalidRule') })
      return
    }
    patch({ artifactRules: [...draft.artifactRules, { name, enabled: true }] })
    setRule('')
  }
  function loadModels() {
    void run('detectOllama', async () => {
      const choices = await api.ollama()
      setModels(choices)
      if (!choices.length) {
        notify({ text: t('settings:ai.noLocalModels') })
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
  const tabLabel = t(`settings:tabs.${tab}.label`)
  const tabDesc = t(`settings:tabs.${tab}.desc`)
  const example = {
    projectId: t('settings:example.projectId'),
    summary: t('settings:example.summary'),
    features: [t('settings:example.feature1'), t('settings:example.feature2')],
    category: 'lab',
    recommendedAction: 'keep',
    reason: t('settings:example.reason'),
    confidence: 0.92,
  }
  const currentLanguageLabel = t(
    languageOptions.find((o) => o.value === (draft.locale ?? 'system'))?.labelKey ??
      'settings:language.system',
  )

  return (
    <div className="settings-hub">
      <header className="settings-header row spread">
        <div className="settings-title-group">
          <div className="row settings-title-row">
            <h2>{tabLabel}</h2>
            {changed ? (
              <span className="settings-dirty-badge">{t('settings:unsaved')}</span>
            ) : (
              key && <span className="settings-dirty-badge">{t('settings:keyPending')}</span>
            )}
          </div>
          <small className="ellipsis">{tabDesc}</small>
        </div>
        <div className="row settings-actions">
          <div className="settings-language row">
            <span>{t('settings:language.label')}</span>
            <Select
              ariaLabel={t('settings:language.label')}
              value={draft.locale ?? 'system'}
              displayLabel={currentLanguageLabel}
              options={languageOptions.map((option) => ({
                value: option.value,
                label: t(option.labelKey),
              }))}
              onChange={(value) => handleLocaleChange(value as AppLocale)}
            />
          </div>
          <button
            disabled={!dirty || !!busy}
            onClick={() => {
              setDraft(config)
              setKey('')
              setModels([])
              setConnection('')
              applyLocale((config.locale ?? 'system') as AppLocale)
            }}
          >
            {t('settings:discard')}
          </button>
          <button
            className="primary"
            disabled={!changed || !!busy}
            onClick={() =>
              run('saveSettings', async () => {
                await save()
                notify({
                  text: key
                    ? t('settings:savedKeyPending')
                    : JSON.stringify(draft.myGitOwners) !== JSON.stringify(config.myGitOwners)
                      ? t('settings:savedOwners')
                      : t('settings:savedNextScan'),
                })
              })
            }
          >
            <Save />
            {t('settings:saveConfig')}
          </button>
        </div>
      </header>

      <div className="settings-body">
        <nav className="settings-nav" aria-label={t('settings:navAria')}>
          <button
            type="button"
            data-settings-tab="ai"
            aria-current={tab === 'ai' ? 'page' : undefined}
            onClick={() => setTab('ai')}
            onKeyDown={(e) => onNavKeyDown(e, 'ai')}
          >
            <Sparkles />
            <span className="grow ellipsis">{t('settings:tabs.ai.label')}</span>
            <span className={'settings-nav-status ' + (aiReady ? 'ready' : 'idle')}>
              <i />
              {aiReady ? t('settings:ready') : t('settings:unconfigured')}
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
            <span className="grow ellipsis">{t('settings:tabs.github.label')}</span>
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
            <span className="grow ellipsis">{t('settings:tabs.scan.label')}</span>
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
            <span className="grow ellipsis">{t('settings:tabs.archive.label')}</span>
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
                      {t('settings:ai.title')}
                    </h3>
                    <span className={'settings-pill ' + (aiReady ? 'green' : 'muted')}>
                      {aiReady
                        ? provider === 'ollama'
                          ? t('settings:ai.localMode')
                          : t('settings:ai.keyReady')
                        : t('settings:ai.keyMissing')}
                    </span>
                  </div>
                  <p className="muted">{t('settings:ai.desc')}</p>
                  <div className="providers">
                    {entries(providers).map(([p, label]) => (
                      <button
                        type="button"
                        className={p === provider ? 'chosen' : ''}
                        key={p}
                        onClick={() => chooseProvider(p)}
                      >
                        <strong>{label}</strong>
                        <small>{t(`settings:ai.names.${p}`)}</small>
                      </button>
                    ))}
                  </div>
                  <div className="row wrap settings-preset-row">
                    <small className="muted">{t('settings:ai.lmStudioTitle')}</small>
                    <button
                      type="button"
                      className="settings-preset"
                      onClick={applyLmStudio}
                      title={t('settings:ai.lmStudioTitle')}
                    >
                      {t('settings:ai.lmStudio')}
                    </button>
                  </div>
                  {provider === 'openai_compatible' ? (
                    <label className="settings-field">
                      <span>{t('settings:ai.baseUrl')}</span>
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
                      <small>{t('settings:ai.serviceAddress')}</small>
                      <code>{defaults[provider].baseUrl}</code>
                    </div>
                  )}
                  <div className="row wrap settings-model-row">
                    <label className="settings-field grow">
                      <span>{t('settings:ai.model')}</span>
                      <input
                        className="grow"
                        placeholder={t('settings:ai.modelPlaceholder')}
                        value={ai.model}
                        onChange={(e) => model({ model: e.target.value })}
                      />
                    </label>
                    {!!models.length && (
                      <Select
                        ariaLabel={t('settings:ai.quickSwitchModel')}
                        placeholder={t('settings:ai.customModel')}
                        value={models.includes(ai.model) ? ai.model : ''}
                        onChange={(v) => model({ model: v })}
                        options={models.map((m) => ({
                          value: m,
                          label: m,
                          hint:
                            m === 'deepseek-chat'
                              ? t('settings:ai.deepseekChatHint')
                              : m === 'deepseek-reasoner'
                                ? t('settings:ai.deepseekReasonerHint')
                                : undefined,
                        }))}
                      />
                    )}
                    {provider === 'ollama' && (
                      <button type="button" onClick={loadModels}>
                        <RefreshCw />
                        {t('settings:ai.refreshLocalModels')}
                      </button>
                    )}
                  </div>
                  {provider !== 'ollama' && (
                    <div className="settings-key-box">
                      <div className="row spread">
                        <h4 className="row">
                          <KeyRound />
                          {t('settings:ai.apiKey')}
                        </h4>
                        <small className={hasKey ? 'green' : 'muted'}>
                          {hasKey ? t('settings:ai.savedLocally') : t('settings:ai.keyNotConfigured')}
                        </small>
                      </div>
                      <div className="row wrap">
                        <input
                          className="grow"
                          type="password"
                          autoComplete="new-password"
                          value={key}
                          onChange={(e) => setKey(e.target.value)}
                          placeholder={t('settings:ai.keyPlaceholder')}
                        />
                        <button
                          type="button"
                          disabled={changed || !key.trim()}
                          onClick={() => run('saveKey', () => credential(false))}
                        >
                          {hasKey ? t('settings:ai.updateKey') : t('settings:ai.saveKey')}
                        </button>
                        <button
                          type="button"
                          className="red"
                          disabled={changed || !hasKey}
                          onClick={() =>
                            ask({
                              title: t('settings:ai.clearKeyTitle'),
                              detail: t('settings:ai.clearKeyDetail', {
                                provider: providers[provider],
                              }),
                              label: t('settings:ai.clearKeyConfirm'),
                              accept: () => void run('clearKey', () => credential(true)),
                            })
                          }
                        >
                          {t('settings:ai.clearKey')}
                        </button>
                      </div>
                      <small>{t('settings:ai.keyNote')}</small>
                    </div>
                  )}
                  <div className="row wrap settings-test-row">
                    <button
                      type="button"
                      disabled={changed || !!key}
                      onClick={() =>
                        run('testConnection', async () => {
                          setConnection('')
                          setConnection(
                            (await api.test())
                              ? t('settings:ai.connected')
                              : t('settings:ai.noContent'),
                          )
                        })
                      }
                    >
                      {t('settings:ai.testConnection')}
                    </button>
                    <small>{t('settings:ai.testNote')}</small>
                    {connection && <strong className="green">{connection}</strong>}
                  </div>
                </section>

                <section className="panel">
                  <h3>
                    <ShieldCheck />
                    {t('settings:ai.offlineTitle')}
                  </h3>
                  <p className="muted">{t('settings:ai.offlineDesc')}</p>
                  <div className="row wrap">
                    <button
                      type="button"
                      disabled={!projects.length}
                      onClick={() => exportBriefs()}
                    >
                      <Download />
                      {t('settings:ai.exportBriefs')}
                    </button>
                    <button
                      type="button"
                      disabled={!projects.length}
                      onClick={() =>
                        run('selectAnalysisFile', async () => {
                          const file = await api.openJson()
                          if (file)
                            ask({
                              title: t('settings:ai.importTitle'),
                              detail: t('settings:ai.importDetail', { file }),
                              label: t('settings:ai.importConfirm'),
                              accept: () =>
                                void run('importAnalysis', async () => {
                                  const rows = await api.importResults(file)
                                  update(rows)
                                  notify({ text: t('settings:ai.imported', { count: rows.length }) })
                                }),
                            })
                        })
                      }
                    >
                      <Upload />
                      {t('settings:ai.importResults')}
                    </button>
                  </div>
                  <details className="settings-example">
                    <summary>{t('settings:ai.exampleSummary')}</summary>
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
                      {t('settings:github.ownersTitle')}
                    </h3>
                    <button type="button" onClick={detectOwners}>
                      <ScanSearch />
                      {t('settings:github.autoDetect')}
                    </button>
                  </div>
                  <p className="muted">{t('settings:github.ownersDesc')}</p>
                  <div className="tag-editor owner-editor row wrap">
                    {draft.myGitOwners.map((owner) => (
                      <button
                        key={owner}
                        type="button"
                        aria-label={t('settings:github.removeOwner', { owner })}
                        onClick={() =>
                          patch({ myGitOwners: draft.myGitOwners.filter((x) => x !== owner) })
                        }
                      >
                        {owner}
                        <X />
                      </button>
                    ))}
                    <input
                      placeholder={t('settings:github.ownerPlaceholder')}
                      aria-label={t('settings:github.ownerAria')}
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
                        {t('settings:github.add')}
                      </button>
                    )}
                  </div>
                  {!draft.myGitOwners.length && (
                    <div className="settings-callout amber">{t('settings:github.ownersEmpty')}</div>
                  )}
                </section>

                <section className="panel">
                  <div className="row spread wrap">
                    <h3>
                      <ShieldCheck />
                      {t('settings:github.verifyTitle')}
                    </h3>
                    <button
                      type="button"
                      disabled={!projects.length || changed}
                      onClick={verifyForks}
                    >
                      <GitFork />
                      {t('settings:github.verify')}
                    </button>
                  </div>
                  <p className="muted">{t('settings:github.verifyDesc')}</p>
                  {changed && (
                    <small className="amber">{t('settings:github.saveFirstVerify')}</small>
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
                      {t('settings:scan.rootsTitle')}
                    </h3>
                    <button type="button" onClick={() => directory(false)}>
                      <FolderPlus />
                      {t('settings:scan.addRoot')}
                    </button>
                  </div>
                  <p className="muted">{t('settings:scan.rootsDesc')}</p>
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
                              ariaLabel={t('settings:scan.depthAria', { label: r.label })}
                              value={String(r.depth)}
                              disabled={r.group === 'standalone'}
                              align="end"
                              options={[1, 2, 3, 4].map((d) => ({
                                value: String(d),
                                label: t('settings:scan.depth', { depth: d }),
                              }))}
                              onChange={(v) => editRoot(r, { depth: Number(v) })}
                            />
                            <button
                              type="button"
                              className="icon"
                              title={t('settings:scan.removeRoot')}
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
                      {t('settings:scan.ignoredTitle')}
                    </h3>
                    <span className="settings-pill muted">
                      {t('settings:scan.ignoredCount', { count: draft.ignoredPaths.length })}
                    </span>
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
                            {t('settings:scan.restore')}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="settings-empty-box">{t('settings:scan.ignoredEmpty')}</div>
                  )}
                </section>
              </>
            )}

            {tab === 'archive' && (
              <>
                <section className="panel">
                  <h3>
                    <Archive />
                    {t('settings:archive.targetTitle')}
                  </h3>
                  <div className="row spread settings-dir-bar">
                    <code className="grow ellipsis" title={draft.targetDir}>
                      {draft.targetDir}
                    </code>
                    <button type="button" onClick={() => directory(true)}>
                      <FolderOpen />
                      {t('settings:archive.chooseDir')}
                    </button>
                  </div>
                  <div className="mode-cards">
                    {(
                      [
                        ['unified', t('settings:archive.mode.unified'), t('settings:archive.mode.unifiedDesc')],
                        ['in_place', t('settings:archive.mode.in_place'), t('settings:archive.mode.in_placeDesc')],
                      ] as ['unified' | 'in_place', string, string][]
                    ).map(([k, v, desc]) => (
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
                          <small>{desc}</small>
                        </div>
                      </label>
                    ))}
                  </div>
                  <div className="code-box">
                    {['active', 'lab', 'refs', 'archive/' + new Date().getFullYear()].map((x) => (
                      <code key={x}>
                        {draft.mode === 'unified'
                          ? draft.targetDir
                          : t('settings:archive.parentDir')}
                        /{x}/{t('settings:archive.projectName')}
                      </code>
                    ))}
                  </div>
                  <small>{t('settings:archive.indexPath')}</small>
                </section>

                <section className="panel">
                  <div className="row spread">
                    <h3>
                      <Trash2 />
                      {t('settings:archive.rulesTitle')}
                    </h3>
                    <span className="settings-pill muted">
                      {t('settings:archive.rulesEnabled', {
                        enabled: enabledRules,
                        total: draft.artifactRules.length,
                      })}
                    </span>
                  </div>
                  <p className="muted">{t('settings:archive.rulesDesc')}</p>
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
                            title={t('settings:archive.removeRule')}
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
                      placeholder={t('settings:archive.rulePlaceholder')}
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
                      {t('settings:archive.addRule')}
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
