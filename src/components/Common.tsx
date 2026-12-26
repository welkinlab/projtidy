import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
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
import type { AiAssessment, GithubRepoRecord, ProjectRecord, RiskFlag } from '../types'
import { api } from '../lib/api'
import { isWindows } from '../lib/platform'
import { translate, type ResolvedLocale } from '../i18n'
import { risks, categories, providers, recommendations } from '../lib/format'
import { type AiProgress, useWorkspace } from '../lib/workspace'
import { Select } from './Select'

const CJK_PATTERN = /[\u3400-\u9fff]/

export function assessmentNeedsLanguageRefresh(
  ai: AiAssessment,
  locale: ResolvedLocale,
): 'cached' | 'inferred' | null {
  if (ai.locale) return ai.locale !== locale ? 'cached' : null
  const hasCjk =
    CJK_PATTERN.test(ai.summary) ||
    CJK_PATTERN.test(ai.reason) ||
    (ai.features ?? []).some((feature) => CJK_PATTERN.test(feature))
  if (locale === 'en' && hasCjk) return 'inferred'
  if (locale === 'zh-CN' && ai.summary.trim() && !hasCjk) return 'inferred'
  return null
}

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
  const { t } = useTranslation()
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
        <button className="icon" aria-label={t('common:dialog.close')} disabled={locked} onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function AiFootStatus({ scope }: { scope: AiProgress['scope'] }) {
  const { t } = useTranslation()
  const { aiProgress, aiBatchSummary: summary, clearAiBatchSummary, stopAiAnalyze } = useWorkspace()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => setExpanded(false), [summary])
  if (aiProgress) {
    const { completed, total, currentName, cancelled } = aiProgress
    return (
      <div className="foot-ai ai-running row" role="status">
        <LoaderCircle className="spin" />
        <span
          className="ellipsis foot-ai-text"
          title={t('common:aiStatus.runningTitle', {
            current: completed + 1,
            total,
            name: currentName,
          })}
        >
          {t('common:aiStatus.running', {
            current: completed + 1,
            total,
            name: currentName,
          })}
        </span>
        <progress aria-label={t('common:aiStatus.progressAria')} max={total} value={completed} />
        <button
          className="foot-ai-stop"
          disabled={cancelled}
          title={t('common:aiStatus.stopTitle')}
          onClick={stopAiAnalyze}
        >
          {cancelled ? t('common:aiStatus.stopping') : t('common:aiStatus.stop')}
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
        {t('common:aiStatus.summary', {
          status: t(cancelled ? 'common:aiStatus.stopped' : 'common:aiStatus.complete'),
          succeeded,
          failed: failed.length,
        })}
      </span>
      {!!failed.length && (
        <button className="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t('common:aiStatus.collapse') : t('common:aiStatus.details')}
          <ChevronDown />
        </button>
      )}
      <button
        className="icon foot-ai-close"
        aria-label={t('common:aiStatus.closeSummary')}
        onClick={clearAiBatchSummary}
      >
        <X />
      </button>
      {expanded && (
        <div className="ai-foot-popover">
          <div className="row spread ai-foot-popover-head">
            <strong>{t('common:aiStatus.failedTitle', { count: failed.length })}</strong>
            <button
              className="icon"
              aria-label={t('common:aiStatus.collapseDetails')}
              onClick={() => setExpanded(false)}
            >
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
  const { t } = useTranslation()
  const { busy, aiProgress, aiErrors, clearAiError, analyze, analyzeGithub, resolvedLocale } =
    useWorkspace()
  const { ai, id } = item
  const github = 'nameWithOwner' in item
  const start = () => (github ? analyzeGithub([item]) : analyze([item]))
  const active = aiProgress?.currentId === id
  const error = aiErrors[id]
  const source = ai
    ? (providers[ai.provider as keyof typeof providers] ??
      (ai.provider === 'manual'
        ? t('inspector:ai.sourceManual')
        : ai.provider === 'import'
          ? t('inspector:ai.sourceImport')
          : ai.provider))
    : ''
  const title = github
    ? ai
      ? t('inspector:ai.titleReanalyzeGithub')
      : t('inspector:ai.titleAnalyzeGithub')
    : ai
      ? t('inspector:ai.titleReanalyzeLocal')
      : t('inspector:ai.titleAnalyzeLocal')
  const languageMismatch = ai ? assessmentNeedsLanguageRefresh(ai, resolvedLocale) : null
  const localeName = translate(
    resolvedLocale === 'zh-CN' ? 'common:language.zhCN' : 'common:language.en',
  )
  const cachedLocaleName = ai?.locale
    ? translate(ai.locale === 'zh-CN' ? 'common:language.zhCN' : 'common:language.en')
    : ''
  return (
    <article className="inspector-ai">
      <div className="row spread ai-head">
        <div className="row ai-title-wrap">
          <h3><Sparkles />{t('inspector:ai.title')}</h3>
          {ai && (
            <span className="ai-meta-pill ellipsis" title={t('inspector:ai.source', { source })}>
              {source} · {Math.round(ai.confidence * 100)}%
            </span>
          )}
        </div>
        {!quick && (
          <button className="ai-analyze-btn" aria-busy={active} disabled={!!busy} onClick={start} title={title}>
            {active ? <LoaderCircle className="spin" /> : <Sparkles />}
            {active
              ? t('inspector:ai.analyzing')
              : ai
                ? t('inspector:ai.reanalyze')
                : t('inspector:ai.analyze')}
          </button>
        )}
      </div>
      {active ? (
        <p className="ai-pending">{t('inspector:ai.pending')}</p>
      ) : error ? (
        <div className="ai-error-box" role="alert">
          <div className="row">
            <AlertCircle />
            <strong className="grow">{t('inspector:ai.failed')}</strong>
            {!quick && <button className="link" disabled={!!busy} onClick={start}>{t('inspector:ai.retry')}</button>}
            <button className="icon" aria-label={t('inspector:ai.closeError')} onClick={() => clearAiError(id)}><X /></button>
          </div>
          <p>{error}</p>
        </div>
      ) : null}
      {ai ? (
        <div className="ai-body">
          <p className="ai-summary">{ai.summary || t('inspector:ai.noSummary')}</p>
          <AiFeatures features={ai.features} />
          <p className="ai-advice">
            {t('inspector:ai.advice', { recommendation: recommendations[ai.recommendedAction] })}
            {ai.reason ? ' · ' + ai.reason : ''}
          </p>
          {!quick && languageMismatch && (
            <div className="ai-lang-hint row" role="note" aria-label={t('inspector:ai.langHintAria')}>
              <small className="muted grow">
                {languageMismatch === 'cached'
                  ? t('inspector:ai.langHintCached', { language: cachedLocaleName })
                  : t('inspector:ai.langHintInferred')}
              </small>
              <button className="link" disabled={!!busy} onClick={start}>
                {t('inspector:ai.reanalyzeIn', { language: localeName })}
              </button>
            </div>
          )}
        </div>
      ) : !active && !error && (
        <p className="muted ai-empty">
          {github ? t('inspector:ai.emptyGithub') : t('inspector:ai.emptyLocal')}
        </p>
      )}
    </article>
  )
}

export function AiFeatures({ features }: { features?: string[] }) {
  const { t } = useTranslation()
  if (!features?.length) return null
  return (
    <div className="ai-features">
      <strong>{t('inspector:ai.featuresTitle')}</strong>
      <ul>
        {features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
    </div>
  )
}

export function RiskTags({ flags }: { flags: RiskFlag[] }) {
  const { t } = useTranslation()
  return (
    <div className="row wrap">
      {flags.length ? (
        flags.map((f) => (
          <span className={'tag ' + risks[f][1]} key={f}>
            {risks[f][0]}
          </span>
        ))
      ) : (
        <span className="tag green">{t('common:riskTags.none')}</span>
      )}
    </div>
  )
}
export function Classification({ p }: { p: ProjectRecord }) {
  const c = p.ai?.category ?? 'none'
  return <span className={'tag ' + c}>{categories[c]}</span>
}
export function OriginBadge({ p }: { p: ProjectRecord }) {
  const { t } = useTranslation()
  if (p.repoOrigin === 'fork') {
    return (
      <span className="origin-badge fork" title={p.originReason || t('common:originBadge.forkTitle')}>
        <GitFork />
        Fork
      </span>
    )
  }
  if (p.repoOrigin === 'third_party') {
    return (
      <span className="origin-badge third-party" title={p.originReason || t('common:originBadge.thirdPartyTitle')}>
        <Globe />
        {t('common:originBadge.external')}
      </span>
    )
  }
  return null
}
export function OpenButtons({ p, ide = false }: { p: ProjectRecord; ide?: boolean }) {
  const { t } = useTranslation()
  const { ides, fail } = useWorkspace()
  return (
    <div className="row wrap small">
      <button onClick={() => api.reveal(p.path).catch(fail)}>
        <FolderSearch />
        {t(isWindows ? 'common:openButtons.explorer' : 'common:openButtons.finder')}
      </button>
      <button onClick={() => api.terminal(p.path).catch(fail)}>
        <Terminal />
        {t('common:openButtons.terminal')}
      </button>
      {ide && (
        <Select
          ariaLabel={t('common:openButtons.ide')}
          disabled={!ides.length}
          value=""
          displayLabel={ides.length ? t('common:openButtons.ide') : t('common:openButtons.noIde')}
          actionMode
          options={ides.map((i) => ({ value: i.name, label: i.name }))}
          onChange={(v) => api.ide(p.path, v).catch(fail)}
        />
      )}
    </div>
  )
}
export function Empty({ text }: { text?: string }) {
  const { t } = useTranslation()
  const { projects, scan, busy } = useWorkspace()
  return (
    <div className="empty">
      <FolderSearch size={32} />
      <h3>{text ?? t('common:empty.default')}</h3>
      {!projects.length && (
        <button disabled={!!busy} onClick={scan}>
          <ScanLine />
          {t('common:empty.startScan')}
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
  const { t } = useTranslation()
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
        title={t('common:resize.tooltip', { label })}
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
