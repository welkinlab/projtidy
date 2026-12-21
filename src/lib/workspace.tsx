import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { api } from './api'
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
    const t = setTimeout(() => notify(undefined), notice.path || notice.bad ? 9000 : 3400)
    return () => clearTimeout(t)
  }, [notice])
  function fail(e: unknown) {
    notify({ text: String(e), bad: true })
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
    void run('加载工作区', async () => {
      setConfig(await api.config())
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
  function go(next: View, t: Target = {}) {
    if (view === 'settings' && next === view) {
      if (t.id) document.getElementById(t.id)?.scrollIntoView({ block: 'center' })
      return
    }
    const change = () => {
      setDirty(false)
      setView(next)
      setTarget(t)
    }
    if (dirty && view === 'settings' && next !== 'settings') {
      ask({
        title: '放弃未保存的设置？',
        detail: '离开后，本次编辑的配置和未保存的密钥将丢失。',
        label: '放弃并离开',
        accept: change,
      })
    } else change()
  }
  function scan() {
    if (dirty) {
      notify({ text: '请先保存设置或撤销修改，再重新扫描。' })
      return
    }
    void run('扫描中', async () => {
      setProgress({ phase: 'discover', current: '准备扫描目录', completed: 0, total: 0 })
      try {
        const off = await api.progress(setProgress)
        try {
          await edits.current
          const next = await api.scan()
          setReport(next)
          const keep = queue.filter((q) => next.projects.some((p) => p.id === q.projectId))
          setQueue(keep)
          notify({
            text:
              '扫描完成，共 ' +
              next.projects.length +
              ' 个项目' +
              (keep.length !== queue.length ? '，已移除失效队列项' : ''),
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
      api.config().then(setConfig),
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
    void run('同步 GitHub 仓库', async () => {
      await edits.current
      const next = await api.syncGithubRepos()
      setGithubInventory(next)
      notify({
        text: `已同步 ${next.repos.length} 个 GitHub 仓库${next.login ? `（@${next.login}）` : ''}`,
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
    void run(archived ? '归档 GitHub 仓库' : '取消归档 GitHub 仓库', async () => {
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
          ? `${archived ? '归档' : '取消归档'}完成 ${updated.length} 个，失败 ${failed} 个`
          : `已${archived ? '归档' : '取消归档'} ${updated.length} 个 GitHub 仓库`,
        bad: failed > 0,
      })
    })
  }
  function setGithubVisibility(repoId: string, isPrivate: boolean) {
    void run('切换仓库可见性', async () => {
      const updated = await api.setGithubRepoVisibility(repoId, isPrivate)
      updateGithub([updated])
      notify({ text: `已将 ${updated.nameWithOwner} 设为${isPrivate ? '私有' : '公开'}` })
    })
  }
  function cloneGithubRepo(repo: GithubRepoRecord, category: Category) {
    void run('正在克隆仓库', async () => {
      const dest = await api.cloneGithubRepo(repo.id, category)
      notify({
        text: `已克隆 ${repo.nameWithOwner} 到本地（点击右侧刷新磁盘盘点可建立关联）`,
        path: dest,
      })
    })
  }
  async function pushGithubRepo(repoId: string, projectId: string): Promise<PushResult | undefined> {
    let result: PushResult | undefined
    await run('正在推送到云端', async () => {
      const res = await api.pushGithubRepo(repoId, projectId)
      update([res.project])
      updateGithub([res.repo])
      api
        .logs()
        .then(setLogs)
        .catch(() => {})
      notify({
        text: `已推送 ${res.diff.branch || 'HEAD'} 到 ${res.repo.nameWithOwner}`,
      })
      result = res
    })
    return result
  }
  async function deleteGithubRepo(repo: GithubRepoRecord, confirmNwo: string): Promise<boolean> {
    let ok = false
    await run('正在删除云端仓库', async () => {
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
        text: `已永久删除远端仓库 ${repo.nameWithOwner}（本地硬盘代码未受影响）`,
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
      notify({ text: '请先保存设置或撤销修改' })
      return
    }
    const valid = rows.filter((a) => a.action !== 'clean_artifacts' || a.artifactPaths.length)
    if (!valid.length) {
      notify({ text: '没有符合条件的项目或已选产物' })
      return
    }
    const ids = new Set(valid.map((a) => a.projectId))
    const retained = queue.filter((q) => !ids.has(q.projectId))
    setQueue([...retained, ...valid])
    if (openModal) {
      setModal(true)
      return
    }
    notify({
      text:
        '已加入队列 ' +
        valid.length +
        ' 项' +
        (retained.length < queue.length ? '，已替换相同项目的旧操作' : '') +
        '，尚未执行',
    })
  }
  function cleanNow(
    targets: { project: ProjectRecord; artifactPaths?: string[] }[],
    instant = false,
  ) {
    if (dirty) {
      notify({ text: '请先保存设置或撤销修改' })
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
      notify({ text: '没有可清理的构建产物' })
      return
    }
    const exec = () =>
      void run('正在瘦身', async () => {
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
          text: failed
            ? `瘦身部分完成 · 已清理 ${ok} 项产物，释放 ${bytes(freed)}，请查看操作日志`
            : `瘦身完成 · 已清理 ${ok} 项产物，释放 ${bytes(freed)}（已移入废纸篓）`,
          bad: failed,
        })
      })
    if (instant && planned.length === 1) {
      exec()
      return
    }
    ask({
      title: `立即瘦身 ${planned.length} 个项目？`,
      detail: `将把 ${dirCount} 个构建/依赖产物目录（预计释放 ${bytes(estBytes)}）移入 macOS 废纸篓，不会修改源码；如需恢复可在 Finder 废纸篓放回或重新安装依赖。`,
      label: '立即瘦身',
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
    runAnalysis('local', items, async (id) => update([await api.analyze(id)]))
  }
  function analyzeGithub(items: GithubRepoRecord[]) {
    runAnalysis('github', items, async (id) => updateGithub([await api.analyzeGithubRepo(id)]))
  }
  function runAnalysis(
    scope: AiProgress['scope'],
    items: (ProjectRecord | GithubRepoRecord)[],
    analyzeOne: (id: string) => Promise<void>,
  ) {
    if (!config || !items.length) return
    if (dirty) {
      notify({ text: '请先保存模型设置或撤销修改' })
      return
    }
    const ai = config.ai
    if (!ai.hasApiKey && ['deepseek', 'gemini'].includes(ai.provider)) {
      ask({
        title: '尚未配置 ' + providers[ai.provider] + ' 密钥',
        detail: scope === 'github'
          ? '可在设置中连接模型，以便分析 GitHub 仓库 README。'
          : '可在设置中连接模型，或导出脱敏摘要后导入分析结果。',
        label: '前往设置',
        accept: () => go('settings', { id: 'ai-settings' }),
      })
      return
    }
    const total = items.length
    const github = scope === 'github'
    void run(github ? 'AI 分析 GitHub 仓库' : 'AI 分析中', async () => {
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
            const error = String(e)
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
          text: `AI 分析${cancelled ? '已提前停止' : '完成'}：成功 ${succeeded} 项，失败 ${failed.length} 项`,
          bad: failed.length > 0,
        })
      } else if (failed.length) {
        fail(failed[0].error)
      } else {
        notify({ text: `已分析 ${succeeded} 个${github ? ' GitHub 仓库' : '项目'}` })
      }
    })
  }
  function exportBriefs(ids?: string[]) {
    void run('导出摘要', async () => {
      const path = await api.saveJson()
      if (path) {
        const n = await api.exportBriefs(path, ids)
        notify({ text: '已导出 ' + n + ' 份摘要，请审阅后再分享', path })
      }
    })
  }
  function exportIndex() {
    void run('导出索引', async () => notify({ text: '已生成项目索引', path: await api.index() }))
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
