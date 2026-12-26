import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from './api'
import { isWindows } from './platform'
import { applyLocale, currentResolvedLocale, type AppLocale, type ResolvedLocale } from '../i18n'
import { byGroup, bytes, plan, providers, sum } from './format'
import type {
  ActionLogEntry,
  Category,
  GithubInventory,
  GithubRepoRecord,
  MetaPatch,
  ConfigView,
  IdeInfo,
  PlannedAction,
  ProjectRecord,
  PushResult,
  ScanProgressEvent,
  ScanReport,
  Target,
  Theme,
  View,
} from '../types'

export const PANEL_LIMITS = {
  left: { min: 180, max: 360, def: 228 },
  right: { min: 260, max: 520, def: 312 },
  minCanvas: 420,
}

function readWidth(key: string, min: number, max: number, def: number) {
  const raw = Number(localStorage.getItem(key))
  return Number.isFinite(raw) && raw > 0 ? Math.max(min, Math.min(max, Math.round(raw))) : def
}

export type AiFailure = { id: string; name: string; error: string }
export type AiBatchSummary = {
  scope: 'local' | 'github'
  total: number
  succeeded: number
  failed: AiFailure[]
  cancelled: boolean
}
export type AiProgress = AiBatchSummary & {
  completed: number
  currentId: string
  currentName: string
}

type Notice = { text: string; bad?: boolean; path?: string }
type Prompt = { title: string; detail: string; label: string; accept: () => void }
export function useController() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>('projects')
  const [left, setLeft] = useState(true)
  const [right, setRight] = useState(true)
  const [leftWidth, setLeftWidth] = useState(() =>
    readWidth('projtidy-left-width', PANEL_LIMITS.left.min, PANEL_LIMITS.left.max, PANEL_LIMITS.left.def),
  )
  const [rightWidth, setRightWidth] = useState(() =>
    readWidth('projtidy-right-width', PANEL_LIMITS.right.min, PANEL_LIMITS.right.max, PANEL_LIMITS.right.def),
  )
  const [target, setTarget] = useState<Target>({})
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem('projtidy-theme') as Theme) || 'system',
  )
  const [resolvedLocale, setResolvedLocale] = useState<ResolvedLocale>(() => currentResolvedLocale())
  const [report, setReport] = useState<ScanReport>({ projects: [], warnings: [], scannedAt: 0 })
  const [githubInventory, setGithubInventory] = useState<GithubInventory>({
    login: '',
    repos: [],
    syncedAt: 0,
  })
  const [logs, setLogs] = useState<ActionLogEntry[]>([])
  const [config, setConfig] = useState<ConfigView>()
  const [ides, setIdes] = useState<IdeInfo[]>([])
  const [queue, setQueue] = useState<PlannedAction[]>([])
  const [modal, setModal] = useState(false)
  const [prompt, ask] = useState<Prompt>()
  const [notice, notify] = useState<Notice>()
  const [progress, setProgress] = useState<ScanProgressEvent>()
  const [busy, setBusy] = useState('')
  const [aiProgress, setAiProgress] = useState<AiProgress>()
  const [aiErrors, setAiErrors] = useState<Record<string, string>>({})
  const [aiBatchSummary, setAiBatchSummary] = useState<AiBatchSummary>()
  const aiAbortRef = useRef(false)
  const lock = useRef(false)
  const [dirty, setDirty] = useState(false)

  function applyLocaleSetting(setting: AppLocale): ResolvedLocale {
    const resolved = applyLocale(setting)
    setResolvedLocale(resolved)
    return resolved
  }

  async function changeLocale(setting: AppLocale): Promise<ResolvedLocale> {
    const previous = (config?.locale ?? 'system') as AppLocale
    const resolved = applyLocaleSetting(setting)
    if (config) {
      try {
        const saved = await api.saveConfig({ ...config, locale: setting })
        setConfig(saved)
      } catch (e) {
        applyLocaleSetting(previous)
        throw e
      }
    }
    return resolved
  }

  useEffect(() => {
    localStorage.setItem('projtidy-left-width', String(leftWidth))
  }, [leftWidth])
  useEffect(() => {
    localStorage.setItem('projtidy-right-width', String(rightWidth))
  }, [rightWidth])
  useEffect(() => {
    function onWinResize() {
      const avail = window.innerWidth - PANEL_LIMITS.minCanvas
      if (avail <= 0) return
      setRightWidth((rw) => {
        const maxR = Math.min(PANEL_LIMITS.right.max, Math.max(PANEL_LIMITS.right.min, avail - PANEL_LIMITS.left.min))
        return rw > maxR ? maxR : rw
      })
      setLeftWidth((lw) => {
        const maxL = Math.min(PANEL_LIMITS.left.max, Math.max(PANEL_LIMITS.left.min, avail - PANEL_LIMITS.right.min))
        return lw > maxL ? maxL : lw
      })
    }
    window.addEventListener('resize', onWinResize)
    return () => window.removeEventListener('resize', onWinResize)
  }, [])
  useEffect(() => {
    localStorage.setItem('projtidy-theme', theme)
    const system = window.matchMedia('(prefers-color-scheme: dark)')
    function applyTheme() {
      const preferred = system.matches ? 'dark' : 'light'
      document.documentElement.dataset.theme = theme === 'system' ? preferred : theme
    }
    applyTheme()
    if (theme === 'system') {
      system.addEventListener('change', applyTheme)
      return () => system.removeEventListener('change', applyTheme)
    }
  }, [theme])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(undefined), notice.path || notice.bad ? 9000 : 3400)
    return () => clearTimeout(timer)
  }, [notice])
  function fail(e: unknown) {
    notify({ text: e instanceof Error ? e.message : String(e), bad: true })
  }
  async function run(label: string, job: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(label)
    try {
      await job()
    } catch (e) {
      fail(e)
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  function load() {
    void run('load', async () => {
      const cfg = await api.config()
      applyLocaleSetting((cfg.locale ?? 'system') as AppLocale)
      setConfig(cfg)
      await Promise.all([
        api.inventory().then(setReport),
        api.logs().then(setLogs),
        api.ides().then(setIdes),
        api
          .githubInventory()
          .then(setGithubInventory)
          .catch(() => {}),
      ])
    })
  }
  useEffect(load, [])
  const projects = report.projects
  const flagged = projects.filter((p) => p.riskFlags.length)
  const duplicates = byGroup(
    projects.filter((p) => p.duplicateGroupId),
    (p) => p.duplicateGroupId!,
  )
  function go(next: View, targetNext: Target = {}) {
    if (view === 'settings' && next === view) {
      if (targetNext.id) document.getElementById(targetNext.id)?.scrollIntoView({ block: 'center' })
      return
    }
    const change = () => {
      setDirty(false)
      setView(next)
      setTarget(targetNext)
    }
    if (dirty && view === 'settings' && next !== 'settings') {
      ask({
        title: t('projects:workspace.discardTitle'),
        detail: t('projects:workspace.discardDetail'),
        label: t('projects:workspace.discardLeave'),
        accept: () => {
          applyLocaleSetting((config?.locale ?? 'system') as AppLocale)
          change()
        },
      })
    } else change()
  }
  function scan() {
    if (dirty) {
      notify({ text: t('projects:workspace.saveSettingsFirst') })
      return
    }
    void run('scan', async () => {
      setProgress({
        phase: 'discover',
        current: t('projects:workspace.scanPrepare'),
        completed: 0,
        total: 0,
      })
      try {
        const off = await api.progress(setProgress)
        try {
          await edits.current
          const next = await api.scan()
          setReport(next)
          const keep = queue.filter((q) => next.projects.some((p) => p.id === q.projectId))
          setQueue(keep)
          const base = t('projects:workspace.scanDone', { count: next.projects.length })
          notify({
            text:
              keep.length !== queue.length
                ? t('projects:workspace.scanDoneRemoved', { base })
                : base,
          })
          if (next.warnings.length) go('overview')
        } finally {
          off()
        }
      } finally {
        setProgress(undefined)
      }
    })
  }
  async function refresh() {
    await Promise.all([
      api.inventory().then(setReport),
      api.logs().then(setLogs),
      api.config().then((cfg) => {
        setConfig(cfg)
        applyLocaleSetting((cfg.locale ?? 'system') as AppLocale)
      }),
      api
        .githubInventory()
        .then(setGithubInventory)
        .catch(() => {}),
    ])
  }
  function updateGithub(records: GithubRepoRecord[]) {
    const map = new Map(records.map((r) => [r.id, r]))
    setGithubInventory((prev) => ({
      ...prev,
      repos: prev.repos.map((r) => map.get(r.id) ?? r),
    }))
  }
  function syncGithub() {
    void run('syncGithub', async () => {
      await edits.current
      const next = await api.syncGithubRepos()
      setGithubInventory(next)
      const account = next.login ? ` (@${next.login})` : ''
      notify({
        text: t('github:workspace.synced', { count: next.repos.length, account }),
      })
    })
  }
  function updateGithubMeta(ids: string[], patch: MetaPatch, message: string, batch = false) {
    const task = edits.current.then(async () => {
      const rows =
        batch || ids.length !== 1
          ? await api.batchGithubMeta(ids, patch)
          : [await api.githubMeta(ids[0], patch)]
      updateGithub(rows)
      notify({ text: message })
    })
    edits.current = task.catch(fail)
    return task
  }
  function setGithubArchived(ids: string[], archived: boolean) {
    if (!ids.length) return
    void run(archived ? 'archiveGithub' : 'unarchiveGithub', async () => {
      const updated: GithubRepoRecord[] = []
      let failed = 0
      for (const id of ids) {
        try {
          updated.push(await api.setGithubRepoArchived(id, archived))
        } catch (e) {
          failed++
          if (ids.length === 1) throw e
        }
      }
      if (updated.length) updateGithub(updated)
      notify({
        text: failed
          ? t(
              archived
                ? 'github:workspace.archivePartial'
                : 'github:workspace.unarchivePartial',
              { updated: updated.length, failed },
            )
          : t(
              archived ? 'github:workspace.archiveDone' : 'github:workspace.unarchiveDone',
              { count: updated.length },
            ),
        bad: failed > 0,
      })
    })
  }
  function setGithubVisibility(repoId: string, isPrivate: boolean) {
    void run('toggleVisibility', async () => {
      const updated = await api.setGithubRepoVisibility(repoId, isPrivate)
      updateGithub([updated])
      notify({
        text: t('github:workspace.visibilityChanged', {
          name: updated.nameWithOwner,
          visibility: t(isPrivate ? 'github:visibility.private' : 'github:visibility.public'),
        }),
      })
    })
  }
  function cloneGithubRepo(repo: GithubRepoRecord, category: Category) {
    void run('cloneGithub', async () => {
      const dest = await api.cloneGithubRepo(repo.id, category)
      notify({
        text: t('github:workspace.cloned', { name: repo.nameWithOwner }),
        path: dest,
      })
    })
  }
  async function pushGithubRepo(repoId: string, projectId: string): Promise<PushResult | undefined> {
    let result: PushResult | undefined
    await run('pushGithub', async () => {
      const res = await api.pushGithubRepo(repoId, projectId)
      update([res.project])
      updateGithub([res.repo])
      api
        .logs()
        .then(setLogs)
        .catch(() => {})
      notify({
        text: t('github:workspace.pushed', {
          branch: res.diff.branch || 'HEAD',
          repo: res.repo.nameWithOwner,
        }),
      })
      result = res
    })
    return result
  }
  async function deleteGithubRepo(repo: GithubRepoRecord, confirmNwo: string): Promise<boolean> {
    let ok = false
    await run('deleteGithub', async () => {
      await api.deleteGithubRepo(repo.id, confirmNwo)
      setGithubInventory((prev) => ({
        ...prev,
        repos: prev.repos.filter((r) => r.id !== repo.id),
      }))
      api
        .logs()
        .then(setLogs)
        .catch(() => {})
      notify({
        text: t('github:workspace.deleted', { name: repo.nameWithOwner }),
      })
      ok = true
    })
    return ok
  }
  function findGithubRepoForProject(project: ProjectRecord): GithubRepoRecord | undefined {
    return githubInventory.repos.find((r) => r.localProjectIds.includes(project.id))
  }
  function update(records: ProjectRecord[]) {
    const map = new Map(records.map((p) => [p.id, p]))
    setReport((prev) => ({ ...prev, projects: prev.projects.map((p) => map.get(p.id) ?? p) }))
  }
  function enqueue(rows: PlannedAction[], openModal = false) {
    if (openModal && dirty) {
      notify({ text: t('common:queue.saveFirst') })
      return
    }
    const valid = rows.filter((a) => a.action !== 'clean_artifacts' || a.artifactPaths.length)
    if (!valid.length) {
      notify({ text: t('common:queue.empty') })
      return
    }
    const ids = new Set(valid.map((a) => a.projectId))
    const retained = queue.filter((q) => !ids.has(q.projectId))
    setQueue([...retained, ...valid])
    if (openModal) {
      setModal(true)
      return
    }
    const base = t('projects:workspace.queueAdded', { count: valid.length })
    notify({
      text:
        retained.length < queue.length
          ? t('projects:workspace.queueReplaced', { base })
          : base,
    })
  }
  function cleanNow(
    targets: { project: ProjectRecord; artifactPaths?: string[] }[],
    instant = false,
  ) {
    if (dirty) {
      notify({ text: t('common:queue.saveFirst') })
      return
    }
    const planned: PlannedAction[] = []
    let dirCount = 0
    let estBytes = 0
    for (const { project, artifactPaths } of targets) {
      const paths = artifactPaths?.length ? artifactPaths : project.artifacts.map((a) => a.path)
      if (!paths.length) continue
      const matched = project.artifacts.filter((a) => paths.includes(a.path))
      if (!matched.length) continue
      dirCount += matched.length
      estBytes += sum(matched, (a) => a.bytes)
      planned.push({
        ...plan(project, 'clean_artifacts', null, matched.map((a) => a.path)),
        riskConfirmed: true,
      })
    }
    if (!planned.length) {
      notify({ text: t('projects:workspace.noCleanable') })
      return
    }
    const exec = () =>
      void run('cleanNow', async () => {
        const outcome = await api.execute(planned, false)
        const freed = sum(outcome.logs, (l) => l.freedBytes)
        const ok = outcome.logs.filter((l) => l.status === 'success').length
        const failed = outcome.logs.some((l) => l.status === 'failed')
        const doneIds = new Set(planned.map((a) => a.projectId))
        setQueue((prev) =>
          prev.filter((q) => !(q.action === 'clean_artifacts' && doneIds.has(q.projectId))),
        )
        await refresh()
        notify({
          text: t(
            failed ? 'projects:workspace.cleanPartial' : 'projects:workspace.cleanDone',
            { count: ok, size: bytes(freed) },
          ),
          bad: failed,
        })
      })
    if (instant && planned.length === 1) {
      exec()
      return
    }
    ask({
      title: t('projects:workspace.cleanConfirmTitle', { count: planned.length }),
      detail: t(
        isWindows
          ? 'projects:workspace.cleanConfirmDetailWin'
          : 'projects:workspace.cleanConfirmDetail',
        {
          count: planned.length,
          dirs: dirCount,
          size: bytes(estBytes),
        },
      ),
      label: t('projects:workspace.cleanConfirmLabel'),
      accept: exec,
    })
  }
  // Preserve rapid edits (e.g. note blur immediately followed by a star click).
  const edits = useRef(Promise.resolve())
  function edit(ids: string[], patch: MetaPatch, message: string, batch = false) {
    const task = edits.current.then(async () => {
      const rows =
        batch || ids.length !== 1 ? await api.batchMeta(ids, patch) : [await api.meta(ids[0], patch)]
      update(rows)
      notify({ text: message })
    })
    edits.current = task.catch(fail)
    return task
  }
  const tagCounts = byGroup(
    projects.flatMap((p) => p.meta.tags),
    (t) => t,
  )
    .map(([tag, list]) => ({ tag, count: list.length }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  function clearAiError(id: string) {
    setAiErrors((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }
  function clearAiBatchSummary() {
    setAiBatchSummary(undefined)
  }
  function stopAiAnalyze() {
    aiAbortRef.current = true
    setAiProgress((prev) => prev && { ...prev, cancelled: true })
  }
  function analyze(items: ProjectRecord[]) {
    runAnalysis('local', items, async (id) => update([await api.analyze(id, resolvedLocale)]))
  }
  function analyzeGithub(items: GithubRepoRecord[]) {
    runAnalysis('github', items, async (id) =>
      updateGithub([await api.analyzeGithubRepo(id, resolvedLocale)]),
    )
  }
  function runAnalysis(
    scope: AiProgress['scope'],
    items: (ProjectRecord | GithubRepoRecord)[],
    analyzeOne: (id: string) => Promise<void>,
  ) {
    if (!config || !items.length) return
    if (dirty) {
      notify({ text: t('projects:workspace.saveModelFirst') })
      return
    }
    const ai = config.ai
    if (!ai.hasApiKey && ['deepseek', 'gemini', 'openai', 'anthropic', 'openrouter'].includes(ai.provider)) {
      ask({
        title: t('projects:workspace.apiKeyMissingTitle', { provider: providers[ai.provider] }),
        detail: t(
          scope === 'github'
            ? 'projects:workspace.apiKeyMissingGithub'
            : 'projects:workspace.apiKeyMissingLocal',
        ),
        label: t('projects:workspace.goSettings'),
        accept: () => go('settings', { id: 'ai-settings' }),
      })
      return
    }
    const total = items.length
    const github = scope === 'github'
    void run(github ? 'aiAnalyzeGithub' : 'aiAnalyze', async () => {
      clearAiBatchSummary()
      aiAbortRef.current = false
      let succeeded = 0
      let failed: AiFailure[] = []
      try {
        for (const [completed, item] of items.entries()) {
          const { id } = item
          const name = 'nameWithOwner' in item ? item.nameWithOwner : item.name
          setAiProgress({
            scope,
            total,
            completed,
            currentId: id,
            currentName: name,
            succeeded,
            failed,
            cancelled: false,
          })
          try {
            await analyzeOne(id)
            clearAiError(id)
            succeeded++
          } catch (e) {
            const error = e instanceof Error ? e.message : String(e)
            setAiErrors((prev) => ({ ...prev, [id]: error }))
            failed = [...failed, { id, name, error }]
          }
          if (aiAbortRef.current) break
        }
      } finally {
        setAiProgress(undefined)
      }
      const cancelled = aiAbortRef.current
      if (total > 1 && (cancelled || failed.length)) {
        setAiBatchSummary({ scope, total, succeeded, failed, cancelled })
        notify({
          text: t('projects:workspace.aiSummary', {
            status: t(
              cancelled
                ? 'projects:workspace.aiSummaryStopped'
                : 'projects:workspace.aiSummaryDone',
            ),
            succeeded,
            failed: failed.length,
          }),
          bad: failed.length > 0,
        })
      } else if (failed.length) {
        fail(failed[0].error)
      } else {
        notify({
          text: t(
            github ? 'projects:workspace.aiDoneGithub' : 'projects:workspace.aiDoneLocal',
            { count: succeeded },
          ),
        })
      }
    })
  }
  function exportBriefs(ids?: string[]) {
    void run('exportBriefs', async () => {
      const path = await api.saveJson()
      if (path) {
        const n = await api.exportBriefs(path, ids)
        notify({ text: t('projects:workspace.briefsExported', { count: n }), path })
      }
    })
  }
  function exportIndex() {
    void run('exportIndex', async () =>
      notify({ text: t('projects:workspace.indexGenerated'), path: await api.index() }),
    )
  }
  return {
    view,
    edit,
    tagCounts,
    left,
    setLeft,
    leftWidth,
    setLeftWidth,
    right,
    setRight,
    rightWidth,
    setRightWidth,
    go,
    target,
    theme,
    setTheme,
    locale: (config?.locale ?? 'system') as AppLocale,
    resolvedLocale,
    changeLocale,
    config,
    setConfig,
    dirty,
    setDirty,
    load,
    report,
    projects,
    githubInventory,
    syncGithub,
    updateGithubMeta,
    analyzeGithub,
    setGithubArchived,
    setGithubVisibility,
    cloneGithubRepo,
    pushGithubRepo,
    deleteGithubRepo,
    findGithubRepoForProject,
    flagged,
    duplicates,
    logs,
    ides,
    queue,
    setQueue,
    enqueue,
    cleanNow,
    modal,
    setModal,
    notice,
    notify,
    fail,
    prompt,
    ask,
    progress,
    aiProgress,
    aiErrors,
    clearAiError,
    aiBatchSummary,
    clearAiBatchSummary,
    stopAiAnalyze,
    busy,
    run,
    scan,
    refresh,
    analyze,
    exportBriefs,
    exportIndex,
    update,
  }
}
export const Workspace = createContext<ReturnType<typeof useController> | null>(null)
export const useWorkspace = () => useContext(Workspace)!
