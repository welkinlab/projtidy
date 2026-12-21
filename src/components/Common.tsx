import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  AlertCircle,
  ChevronDown,
  FolderSearch,
  GitFork,
  Globe,
  LoaderCircle,
  ScanLine,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react'
import type { GithubRepoRecord, ProjectRecord, RiskFlag } from '../types'
import { api } from '../lib/api'
import { risks, categories, providers, recommendations } from '../lib/format'
import { type AiProgress, useWorkspace } from '../lib/workspace'
import { Select } from './Select'

export function Dialog({
  title,
  close,
  children,
  wide = false,
  locked = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  locked?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) close()
      }}
    >
      <header className="row spread">
        <h2>{title}</h2>
        <button className="icon" aria-label="关闭" disabled={locked} onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function AiFootStatus({ scope }: { scope: AiProgress['scope'] }) {
  const { aiProgress, aiBatchSummary: summary, clearAiBatchSummary, stopAiAnalyze } = useWorkspace()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => setExpanded(false), [summary])
  if (aiProgress) {
    const { completed, total, currentName, cancelled } = aiProgress
    return (
      <div className="foot-ai ai-running row" role="status">
        <LoaderCircle className="spin" />
        <span className="ellipsis foot-ai-text" title={`正在 AI 分析 (${completed + 1}/${total}) · ${currentName}`}>
          AI {completed + 1}/{total} · {currentName}
        </span>
        <progress aria-label="已完成 AI 分析" max={total} value={completed} />
        <button
          className="foot-ai-stop"
          disabled={cancelled}
          title="当前项完成后停止分析"
          onClick={stopAiAnalyze}
        >
          {cancelled ? '停止中' : '停止'}
        </button>
      </div>
    )
  }
  if (!summary || summary.scope !== scope) return null
  const { failed, succeeded, cancelled } = summary
  return (
    <div className="foot-ai ai-summary-foot row" role="status">
      <AlertCircle />
      <span className="ellipsis">
        AI {cancelled ? '已停止' : '完成'}：成功 {succeeded}，失败 {failed.length}
      </span>
      {!!failed.length && (
        <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '明细'}
          <ChevronDown />
        </button>
      )}
      <button className="icon foot-ai-close" aria-label="关闭分析汇总" onClick={clearAiBatchSummary}>
        <X />
      </button>
      {expanded && (
        <div className="ai-foot-popover">
          <div className="row spread ai-foot-popover-head">
            <strong>AI 分析失败明细 ({failed.length})</strong>
            <button className="icon" aria-label="收起明细" onClick={() => setExpanded(false)}>
              <X />
            </button>
          </div>
          <ul className="ai-failures scroll">
            {failed.map(({ id, name, error }) => (
              <li key={id}>
                <strong>{name}</strong> · {error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export function AiAssessmentCard({
  item,
  quick = false,
}: {
  item: ProjectRecord | GithubRepoRecord
  quick?: boolean
}) {
  const { busy, aiProgress, aiErrors, clearAiError, analyze, analyzeGithub } = useWorkspace()
  const { ai, id } = item
  const github = 'nameWithOwner' in item
  const start = () => github ? analyzeGithub([item]) : analyze([item])
  const active = aiProgress?.currentId === id
  const error = aiErrors[id]
  const source = ai
    ? (providers[ai.provider as keyof typeof providers] ??
      ({ manual: '手动', import: '导入' }[ai.provider] || ai.provider))
    : ''
  const title = github
    ? (ai ? '重新拉取 README 并分析' : '拉取远端 README 生成用途摘要')
    : (ai ? '重新运行 AI 分析' : '使用脱敏摘要生成用途和建议')
  return (
    <article className="inspector-ai">
      <div className="row spread ai-head">
        <div className="row ai-title-wrap">
          <h3><Sparkles />AI 评估</h3>
          {ai && (
            <span className="ai-meta-pill ellipsis" title={`来源：${source}`}>
              {source} · {Math.round(ai.confidence * 100)}%
            </span>
          )}
        </div>
        {!quick && (
          <button className="ai-analyze-btn" aria-busy={active} disabled={!!busy} onClick={start} title={title}>
            {active ? <LoaderCircle className="spin" /> : <Sparkles />}
            {active ? '分析中…' : ai ? '重新分析' : '分析'}
          </button>
        )}
      </div>
      {active ? (
        <p className="ai-pending">正在读取项目线索并调用模型分析…</p>
      ) : error ? (
        <div className="ai-error-box" role="alert">
          <div className="row">
            <AlertCircle />
            <strong className="grow">分析失败</strong>
            {!quick && <button className="link" disabled={!!busy} onClick={start}>重试</button>}
            <button className="icon" aria-label="关闭分析错误" onClick={() => clearAiError(id)}><X /></button>
          </div>
          <p>{error}</p>
        </div>
      ) : null}
      {ai ? (
        <div className="ai-body">
          <p className="ai-summary">{ai.summary || '尚无用途摘要'}</p>
          <AiFeatures features={ai.features} />
          <p className="ai-advice">
            建议{recommendations[ai.recommendedAction]}
            {ai.reason ? ' · ' + ai.reason : ''}
          </p>
        </div>
      ) : !active && !error && (
        <p className="muted ai-empty">
          {github
            ? '点击「分析」拉取远端 README 并生成中文摘要与建议。'
            : '尚未生成用途摘要，点击右上角「分析」获取整理建议。'}
        </p>
      )}
    </article>
  )
}

export function AiFeatures({ features }: { features?: string[] }) {
  if (!features?.length) return null
  return (
    <div className="ai-features">
      <strong>核心功能</strong>
      <ul>
        {features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
    </div>
  )
}

export function RiskTags({ flags }: { flags: RiskFlag[] }) {
  return (
    <div className="row wrap">
      {flags.length ? (
        flags.map((f) => (
          <span className={'tag ' + risks[f][1]} key={f}>
            {risks[f][0]}
          </span>
        ))
      ) : (
        <span className="tag green">未发现风险</span>
      )}
    </div>
  )
}
export function Classification({ p }: { p: ProjectRecord }) {
  const c = p.ai?.category ?? 'none'
  return <span className={'tag ' + c}>{categories[c]}</span>
}
export function OriginBadge({ p }: { p: ProjectRecord }) {
  if (p.repoOrigin === 'fork') {
    return (
      <span className="origin-badge fork" title={p.originReason || '我的 Fork'}>
        <GitFork />
        Fork
      </span>
    )
  }
  if (p.repoOrigin === 'third_party') {
    return (
      <span className="origin-badge third-party" title={p.originReason || '他人仓库'}>
        <Globe />
        外部
      </span>
    )
  }
  return null
}
export function OpenButtons({ p, ide = false }: { p: ProjectRecord; ide?: boolean }) {
  const { ides, fail } = useWorkspace()
  return (
    <div className="row wrap small">
      <button onClick={() => api.reveal(p.path).catch(fail)}>
        <FolderSearch />
        Finder 显示
      </button>
      <button onClick={() => api.terminal(p.path).catch(fail)}>
        <Terminal />
        终端打开
      </button>
      {ide && (
        <Select
          ariaLabel="IDE 打开"
          disabled={!ides.length}
          value=""
          displayLabel={ides.length ? 'IDE 打开' : '未检测到 IDE'}
          actionMode
          options={ides.map((i) => ({ value: i.name, label: i.name }))}
          onChange={(v) => api.ide(p.path, v).catch(fail)}
        />
      )}
    </div>
  )
}
export function Empty({ text = '暂无项目' }: { text?: string }) {
  const { projects, scan, busy } = useWorkspace()
  return (
    <div className="empty">
      <FolderSearch size={32} />
      <h3>{text}</h3>
      {!projects.length && (
        <button disabled={!!busy} onClick={scan}>
          <ScanLine />
          开始只读盘点
        </button>
      )}
    </div>
  )
}
export function ResizeHandle({
  side,
  value,
  min,
  max,
  def,
  onChange,
  label,
}: {
  side: 'left' | 'right'
  value: number
  min: number
  max: number
  def: number
  onChange: (next: number) => void
  label: string
}) {
  const [dragging, setDragging] = useState(false)
  const clamp = (n: number) => Math.max(min, Math.min(Math.max(min, max), Math.round(n)))

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startW = value
    setDragging(true)
    document.body.classList.add('is-resizing')

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX
      onChange(clamp(side === 'left' ? startW + delta : startW - delta))
    }
    const onEnd = () => {
      setDragging(false)
      document.body.classList.remove('is-resizing')
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  return (
    <div className="panel-resizer">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={Math.max(min, max)}
        aria-valuenow={value}
        tabIndex={0}
        title={`${label}（拖拽调整，双击恢复默认）`}
        className={'panel-resizer-hit' + (dragging ? ' dragging' : '')}
        onPointerDown={onPointerDown}
        onDoubleClick={() => onChange(def)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 32 : 16
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            onChange(clamp(side === 'left' ? value - step : value + step))
          } else if (e.key === 'ArrowRight') {
            e.preventDefault()
            onChange(clamp(side === 'left' ? value + step : value - step))
          } else if (e.key === 'Home') {
            e.preventDefault()
            onChange(def)
          }
        }}
      />
    </div>
  )
}
