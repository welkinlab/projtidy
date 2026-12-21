import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { byGroup, providers } from './format'
import type {
  ActionLogEntry,
  MetaPatch,
  ConfigView,
  IdeInfo,
  PlannedAction,
  ProjectRecord,
  ScanProgressEvent,
  ScanReport,
  Target,
  Theme,
  View,
} from '../types'

type Notice = { text: string; bad?: boolean; path?: string }
type Prompt = { title: string; detail: string; label: string; accept: () => void }
export function useController() {
  const [view, setView] = useState<View>('projects')
  const [left, setLeft] = useState(true)
  const [right, setRight] = useState(true)
  const [target, setTarget] = useState<Target>({})
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem('projtidy-theme') as Theme) || 'system',
  )
  const [report, setReport] = useState<ScanReport>({ projects: [], warnings: [], scannedAt: 0 })
  const [logs, setLogs] = useState<ActionLogEntry[]>([])
  const [config, setConfig] = useState<ConfigView>()
  const [ides, setIdes] = useState<IdeInfo[]>([])
  const [queue, setQueue] = useState<PlannedAction[]>([])
  const [modal, setModal] = useState(false)
  const [prompt, ask] = useState<Prompt>()
  const [notice, notify] = useState<Notice>()
  const [progress, setProgress] = useState<ScanProgressEvent>()
  const [busy, setBusy] = useState('')
  const lock = useRef(false)
  const [dirty, setDirty] = useState(false)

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
    ])
  }
  function update(records: ProjectRecord[]) {
    const map = new Map(records.map((p) => [p.id, p]))
    setReport((prev) => ({ ...prev, projects: prev.projects.map((p) => map.get(p.id) ?? p) }))
  }
  function enqueue(rows: PlannedAction[]) {
    const valid = rows.filter((a) => a.action !== 'clean_artifacts' || a.artifactPaths.length)
    if (!valid.length) {
      notify({ text: '没有符合条件的项目或已选产物' })
      return
    }
    const ids = new Set(valid.map((a) => a.projectId))
    const retained = queue.filter((q) => !ids.has(q.projectId))
    setQueue([...retained, ...valid])
    notify({
      text:
        '已加入队列 ' +
        valid.length +
        ' 项' +
        (retained.length < queue.length ? '，已替换相同项目的旧操作' : '') +
        '，尚未执行',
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
  function analyze(items: ProjectRecord[]) {
    if (!config || !items.length) return
    if (dirty) {
      notify({ text: '请先保存模型设置或撤销修改' })
      return
    }
    const ai = config.ai
    if (!ai.hasApiKey && ['deepseek', 'gemini'].includes(ai.provider)) {
      ask({
        title: '尚未配置 ' + providers[ai.provider] + ' 密钥',
        detail: '可在设置中连接模型，或导出脱敏摘要后导入分析结果。',
        label: '前往设置',
        accept: () => go('settings', { id: 'ai-settings' }),
      })
      return
    }
    const ids = items.map((p) => p.id)
    void run('AI 分析中', async () => {
      try {
        update(ids.length === 1 ? [await api.analyze(ids[0])] : await api.batch(ids))
        notify({ text: '已分析 ' + ids.length + ' 个项目' })
      } catch (e) {
        setReport(await api.inventory())
        throw e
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
    right,
    setRight,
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
    flagged,
    duplicates,
    logs,
    ides,
    queue,
    setQueue,
    enqueue,
    modal,
    setModal,
    notice,
    notify,
    fail,
    prompt,
    ask,
    progress,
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
