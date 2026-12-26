import { useState, useEffect, useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AppWindow,
  BrushCleaning,
  ChevronRight,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderInput,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitFork,
  Info,
  Layers3,
  ShieldAlert,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import type {
  Category,
  GithubSyncDiff,
  ProjectRecord,
  RepoOrigin,
  RiskFlag,
} from '../types'
import { stack } from './ProjectTile'
import { folders } from '../lib/library'
import { api } from '../lib/api'
import { isWindows, shiftClickLabel, spacedShortcutLabel } from '../lib/platform'
import {
  ago,
  bytes,
  categories,
  colors,
  entries,
  ideLinkStatus,
  origins,
  plan,
  pushBlockedReason,
  quickSyncBadge,
  risks,
  sum,
  time,
} from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { AiAssessmentCard, OriginBadge, RiskTags } from './Common'
import { GitHubPushDialog } from './GitHubPushDialog'
import { Select } from './Select'

export function Summary({ items, title }: { items: ProjectRecord[]; title: string }) {
  const { t } = useTranslation()
  const total = sum(items, (p) => p.totalBytes),
    artifact = sum(items, (p) => p.artifactBytes)
  return (
    <section className="inspector scroll">
      <article className="folder-summary">
        <FolderOpen />
        <h2>{title}</h2>
        <small>{t('common:summary.projectsCount', { count: items.length })}</small>
        <div className="ratio">
          <i style={{ width: ((total - artifact) * 100) / (total || 1) + '%' }} />
        </div>
        <dl>
          {entries({
            [t('common:summary.totalSize')]: bytes(total),
            [t('common:summary.source')]: bytes(total - artifact),
            [t('common:summary.reclaimable')]: bytes(artifact),
            [t('common:summary.starred')]: items.filter((p) => p.meta.rating).length,
            [t('common:summary.risky')]: items.filter((p) => p.riskFlags.length).length,
          }).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </article>
      <article className="keys">
        <h3>{t('common:summary.keysTitle')}</h3>
        {entries({
          [t('common:summary.preview')]: 'Space',
          [t('common:summary.switchProject')]: '← ↑ ↓ →',
          [t('common:summary.setRating')]: '0 – 5',
          [t('common:summary.search')]: spacedShortcutLabel('F'),
          [t('common:summary.toggleInspector')]: spacedShortcutLabel('I'),
          [t('common:summary.multiSelect')]: spacedShortcutLabel('Click'),
          [t('common:summary.rangeSelect')]: shiftClickLabel(),
        }).map(([label, key]) => (
          <div key={label} className="row spread">
            <span>{label}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
      </article>
      <article>
        <small>{t('common:summary.dragHint')}</small>
      </article>
    </section>
  )
}

export function MultiInspector({
  items,
  onRemove,
  onClear,
}: {
  items: ProjectRecord[]
  onRemove: (id: string) => void
  onClear: () => void
}) {
  const { t } = useTranslation()
  const { busy, edit, enqueue, cleanNow, analyze, exportBriefs, tagCounts, notify } = useWorkspace()
  const [expandedList, setExpandedList] = useState(false)
  const [destination, setDestination] = useState<Category>('archive')
  const [tag, setTag] = useState('')
  const [hoverStar, setHoverStar] = useState(0)
  const ids = items.map((p) => p.id)
  const totalBytes = sum(items, (p) => p.totalBytes)
  const artifactBytes = sum(items, (p) => p.artifactBytes)
  const sourceBytes = Math.max(0, totalBytes - artifactBytes)
  const sourcePercent = ((sourceBytes * 100) / (totalBytes || 1)).toFixed(1) + '%'
  const cleanable = items.filter((p) => p.artifactBytes > 0)
  const visibleItems = expandedList ? items : items.slice(0, 6)

  const riskCounts = new Map<RiskFlag, number>()
  let ideLinkedCount = 0
  let activeAgentCount = 0
  for (const p of items) {
    for (const f of p.riskFlags) riskCounts.set(f, (riskCounts.get(f) ?? 0) + 1)
    if ((p.ideLinks ?? []).length > 0) ideLinkedCount++
    if ((p.ideLinks ?? []).some((l) => l.activeAgents > 0)) activeAgentCount++
  }
  const riskSummary = [...riskCounts.entries()].sort((a, b) => {
    const ar = risks[a[0]][1] === 'red' ? 0 : 1
    const br = risks[b[0]][1] === 'red' ? 0 : 1
    return ar - br || b[1] - a[1]
  })
  const hasRedRisk =
    activeAgentCount > 0 || riskSummary.some(([flag]) => risks[flag][1] === 'red')
  const suggested = tagCounts
    .filter((t) => t.tag.toLowerCase().includes(tag.trim().toLowerCase()))
    .slice(0, 4)

  function addTag(raw: string) {
    const val = raw.trim()
    if (!val) return
    if ([...val].length > 32) {
      notify({ text: t('inspector:multi.tagTooLong'), bad: true })
      return
    }
    void edit(ids, { addTags: [val] }, t('inspector:multi.tagsAdded', { count: ids.length, tag: val }), true)
    setTag('')
  }

  return (
    <>
      <section className="inspector scroll">
        <article className="multi-hero">
          <div className="row hero-head">
            <span className="hero-badge multi-badge">
              <Layers3 />
            </span>
            <div className="grow hero-title">
              <div className="row spread">
                <h2>{t('inspector:multi.selected', { count: items.length })}</h2>
                <button className="link" onClick={onClear}>
                  {t('inspector:multi.cancelSelection')}
                </button>
              </div>
              <small>
                {t('inspector:multi.totalBytes', { size: bytes(totalBytes) })}
                {artifactBytes > 0
                  ? t('inspector:multi.reclaimableWithSize', { size: bytes(artifactBytes) })
                  : ''}
              </small>
            </div>
          </div>
          <div className="size-strip">
            <div className="size-cell">
              <small>{t('inspector:multi.totalSize')}</small>
              <strong>{bytes(totalBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>{t('inspector:multi.source')}</small>
              <strong>{bytes(sourceBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>{t('inspector:multi.reclaimable')}</small>
              <strong className={artifactBytes > 0 ? 'green' : 'muted'}>
                {bytes(artifactBytes)}
              </strong>
            </div>
          </div>
          <div className="ratio storage-ratio" aria-hidden="true">
            <i style={{ width: sourcePercent }} />
          </div>
          <div className="multi-list">
            {visibleItems.map((p) => (
              <div key={p.id} className="multi-item row">
                <span className="ellipsis grow" title={p.path}>
                  {p.name}
                </span>
                <small>{bytes(p.totalBytes)}</small>
                <button
                  className="icon"
                  aria-label={t('inspector:multi.removeSelected', { name: p.name })}
                  title={t('inspector:multi.removeTitle')}
                  onClick={() => onRemove(p.id)}
                >
                  <X />
                </button>
              </div>
            ))}
            {items.length > 6 && (
              <button className="link multi-more" onClick={() => setExpandedList((v) => !v)}>
                {expandedList
                  ? t('inspector:multi.collapseList')
                  : t('inspector:multi.expandRest', { count: items.length - 6 })}
              </button>
            )}
          </div>
        </article>

        {(riskSummary.length > 0 || ideLinkedCount > 0) && (
          <article className={'inspector-risk ' + (hasRedRisk ? 'risk-red' : 'risk-amber')}>
            <div className="row risk-head">
              <ShieldAlert />
              <div className="multi-risk-pills">
                {riskSummary.map(([flag, count]) => (
                  <span key={flag} className={'tag ' + risks[flag][1]}>
                    {risks[flag][0]} ×{count}
                  </span>
                ))}
                {ideLinkedCount > 0 && (
                  <span className={'tag ' + (activeAgentCount > 0 ? 'red' : 'amber')}>
                    {t('inspector:multi.riskIde', { count: ideLinkedCount })}
                  </span>
                )}
              </div>
            </div>
          </article>
        )}

        <article className="editor">
          <div className="row spread editor-top">
            <div className="stars row" onMouseLeave={() => setHoverStar(0)}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  title={t('inspector:multi.rateAll', { count: n })}
                  aria-label={t('inspector:multi.rateAll', { count: n })}
                  className={hoverStar && n <= hoverStar ? 'lit' : ''}
                  onMouseEnter={() => setHoverStar(n)}
                  onClick={() =>
                    void edit(
                      ids,
                      { rating: n },
                      t('inspector:multi.ratedAll', { count: ids.length, stars: n }),
                      true,
                    )
                  }
                >
                  <Star fill={hoverStar && n <= hoverStar ? 'currentColor' : 'none'} />
                </button>
              ))}
              <button
                className="link multi-clear-star"
                onClick={() =>
                  void edit(
                    ids,
                    { rating: 0 },
                    t('inspector:multi.clearedRatings', { count: ids.length }),
                    true,
                  )
                }
              >
                {t('inspector:multi.clear')}
              </button>
            </div>
            <Select
              className="editor-cat"
              ariaLabel={t('inspector:multi.batchClassify')}
              value=""
              displayLabel={t('inspector:multi.batchClassify')}
              actionMode
              align="end"
              options={folders().map(([key, label]) => ({
                value: key,
                label,
                dotColor: colors[key],
              }))}
              onChange={(val) => {
                const category = val as Category
                void edit(
                  ids,
                  { category },
                  t('inspector:multi.classified', {
                    count: ids.length,
                    label: categories[category],
                  }),
                  true,
                )
              }}
            />
          </div>
          <div className="tag-editor row wrap">
            <input
              placeholder={t('inspector:multi.addTagPlaceholder')}
              aria-label={t('inspector:multi.addTagAria')}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  addTag(tag)
                }
              }}
            />
          </div>
          {!!suggested.length && (
            <div className="suggest row wrap">
              <small>{t('inspector:multi.common')}</small>
              {suggested.map((suggestion) => (
                <button key={suggestion.tag} title={suggestion.tag} onClick={() => addTag(suggestion.tag)}>
                  + {suggestion.tag}
                </button>
              ))}
            </div>
          )}
          <div className="multi-quick-row">
            <button disabled={!!busy} onClick={() => analyze(items)}>
              <Sparkles />
              <span>{t('inspector:multi.aiAnalyzeCount', { count: items.length })}</span>
            </button>
            <button disabled={!!busy} onClick={() => exportBriefs(ids)}>
              <Download />
              <span>{t('inspector:multi.exportBriefs')}</span>
            </button>
          </div>
        </article>
      </section>

      <footer className="inspector-dock" aria-label={t('inspector:multi.dockLabel')}>
        <div className="dock-row">
          <Select
            className="dock-select"
            ariaLabel={t('inspector:multi.dockSelectAria')}
            value={destination}
            options={entries(categories)
              .filter(([k]) => !['none', 'cleanup'].includes(k))
              .map(([k, v]) => ({ value: k, label: v, dotColor: colors[k] }))}
            onChange={(v) => setDestination(v as Category)}
          />
          <button
            className="primary grow dock-move"
            disabled={!!busy}
            title={t('inspector:multi.moveQueuedTitle', { count: items.length })}
            onClick={() => enqueue(items.map((p) => plan(p, 'move_project', destination)), true)}
          >
            <FolderInput />
            <span>{t('inspector:multi.bulkArchiveCount', { count: items.length })}</span>
          </button>
        </div>
        <div className="dock-row">
          <button
            className="grow dock-clean"
            disabled={!cleanable.length || !!busy}
            title={
              cleanable.length
                ? t('inspector:multi.cleanTitle', {
                    count: cleanable.length,
                    size: bytes(artifactBytes),
                  })
                : t('inspector:multi.cleanEmptyTitle')
            }
            onClick={() => cleanNow(cleanable.map((p) => ({ project: p })), false)}
          >
            <BrushCleaning />
            <span>
              {cleanable.length
                ? t('inspector:multi.bulkCleanSize', { size: bytes(artifactBytes) })
                : t('inspector:multi.bulkClean')}
            </span>
          </button>
          <button
            className="dock-trash"
            disabled={!!busy}
            title={t('inspector:multi.trashTitle', { count: items.length })}
            onClick={() => enqueue(items.map((p) => plan(p, 'trash_project')), true)}
          >
            <Trash2 />
            <span>{t('inspector:multi.trashCount', { count: items.length })}</span>
          </button>
        </div>
      </footer>
    </>
  )
}

export function MetaEditor({ p }: { p: ProjectRecord }) {
  const { t } = useTranslation()
  const { edit, tagCounts, notify } = useWorkspace()
  const [tag, setTag] = useState('')
  const [note, setNote] = useState(p.meta.note)
  const [hoverStar, setHoverStar] = useState(0)
  const saved = useRef(p.meta.note)
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (note === saved.current) setNote(p.meta.note)
    saved.current = p.meta.note
  }, [p.meta.note])
  const suggested = tagCounts
    .filter(
      (item) => !p.meta.tags.includes(item.tag) && item.tag.toLowerCase().includes(tag.trim().toLowerCase()),
    )
    .slice(0, 4)
  function add(value: string) {
    const val = value.trim()
    if (!val) return
    if ([...val].length > 32 || p.meta.tags.length >= 30) {
      notify({ text: t('inspector:meta.tagsLimit'), bad: true })
      return
    }
    void edit([p.id], { addTags: [val] }, t('inspector:meta.tagsSaved'))
    setTag('')
  }
  function commit() {
    if (note === saved.current) return
    if ([...note].length > 4000) {
      setStatus(t('inspector:meta.noteTooLong'))
      return
    }
    setStatus(t('inspector:meta.saving'))
    edit([p.id], { note }, t('inspector:meta.noteSaved')).then(
      () => setStatus(t('inspector:meta.saved')),
      (e) => setStatus(String(e)),
    )
  }
  return (
    <article className="editor">
      <div className="row spread editor-top">
        <div className="stars row" onMouseLeave={() => setHoverStar(0)}>
          {[1, 2, 3, 4, 5].map((n) => {
            const lit = hoverStar ? n <= hoverStar : n <= p.meta.rating
            return (
              <button
                key={n}
                title={
                  n === p.meta.rating
                    ? t('inspector:meta.ratingCleared')
                    : t('inspector:meta.starCount', { count: n })
                }
                aria-label={t('inspector:meta.starCount', { count: n })}
                aria-pressed={p.meta.rating >= n}
                className={lit ? 'lit' : ''}
                onMouseEnter={() => setHoverStar(n)}
                onClick={() =>
                  edit(
                    [p.id],
                    { rating: n === p.meta.rating ? 0 : n },
                    t('inspector:meta.ratingSaved'),
                  )
                }
              >
                <Star fill={lit ? 'currentColor' : 'none'} />
              </button>
            )
          })}
        </div>
        <Select
          className="editor-cat"
          ariaLabel={t('inspector:meta.manualClassify')}
          value={p.ai?.category || ''}
          placeholder={t('inspector:meta.unclassified')}
          align="end"
          options={folders().map(([key, label]) => ({
            value: key,
            label,
            dotColor: colors[key],
          }))}
          onChange={(v) =>
            edit([p.id], { category: v as Category }, t('inspector:meta.categorySaved'))
          }
        />
      </div>
      <div className="tag-editor row wrap">
        {p.meta.tags.map((item) => (
          <button
            key={item}
            aria-label={t('inspector:meta.removeTag', { tag: item })}
            onClick={() => edit([p.id], { removeTags: [item] }, t('inspector:meta.tagRemoved'))}
          >
            #{item}
            <X />
          </button>
        ))}
        <input
          placeholder={t('inspector:meta.addTagPlaceholder')}
          aria-label={t('inspector:meta.addTagAria')}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add(tag)
            } else if (e.key === 'Backspace' && !tag && p.meta.tags.length) {
              const last = p.meta.tags[p.meta.tags.length - 1]
              void edit(
                [p.id],
                { removeTags: [last] },
                t('inspector:meta.tagRemovedNamed', { tag: last }),
              )
            }
          }}
        />
      </div>
      {!!suggested.length && (
        <div className="suggest row wrap">
          <small>{t('inspector:meta.common')}</small>
          {suggested.map((item) => (
            <button key={item.tag} title={item.tag} onClick={() => add(item.tag)}>
              + {item.tag}
            </button>
          ))}
        </div>
      )}
      <div className="note-block">
        <div className="row spread note-head">
          <strong>{t('inspector:meta.note')}</strong>
          <small>
            {status ||
              t('inspector:meta.noteSaveHint', { shortcut: spacedShortcutLabel('Enter') })}
          </small>
        </div>
        <textarea
          aria-label={t('inspector:meta.noteAria')}
          value={note}
          rows={2}
          onChange={(e) => {
            setNote(Array.from(e.target.value).slice(0, 4000).join(''))
            setStatus(
              Array.from(e.target.value).length > 4000 ? t('inspector:meta.noteMax') : '',
            )
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
              e.currentTarget.blur()
          }}
          placeholder={t('inspector:meta.notePlaceholder')}
        />
      </div>
    </article>
  )
}

export function ProjectInspector({
  p,
  preview,
  quick = false,
}: {
  p: ProjectRecord
  preview?: () => void
  quick?: boolean
}) {
  const { t } = useTranslation()
  const {
    ides,
    notify,
    fail,
    busy,
    enqueue,
    cleanNow,
    edit,
    go,
    pushGithubRepo,
    findGithubRepoForProject,
  } = useWorkspace()
  const matchedGithubRepo = findGithubRepoForProject(p)
  const localSyncBadge = matchedGithubRepo ? quickSyncBadge(matchedGithubRepo, p) : null
  const [pushDiff, setPushDiff] = useState<GithubSyncDiff>()
  const [loadingPushDiff, setLoadingPushDiff] = useState(false)
  const canQuickPush =
    !!matchedGithubRepo &&
    !matchedGithubRepo.isArchived &&
    p.git.isRepo &&
    p.git.behindCount === 0 &&
    (p.git.aheadCount > 0 || !p.git.hasUpstream)
  const [chosen, setChosen] = useState<string[]>([])
  const [destination, setDestination] = useState<Category>('archive')
  const [cleanFirst, setClean] = useState(false)
  const { git, artifacts } = p
  const ideLinks = p.ideLinks ?? []
  const { Icon, name, color } = stack(p)
  const selected = artifacts.filter((a) => chosen.includes(a.path))
  const paths = selected.map((a) => a.path)
  const selectedBytes = sum(selected, (a) => a.bytes)
  const cleanTargetPaths = paths.length ? paths : artifacts.map((a) => a.path)
  const cleanTargetBytes = paths.length ? selectedBytes : p.artifactBytes
  const upstreamDisplay =
    git.upstreamUrl || (git.githubParent ? 'https://github.com/' + git.githubParent : null)
  const sensitiveNames = [...p.sensitiveFiles, ...p.localDatabases]
  const hasRiskStrip = p.riskFlags.length > 0 || sensitiveNames.length > 0
  const hasRedRisk =
    sensitiveNames.length > 0 ||
    p.riskFlags.some((f) =>
      [
        'unpushed_commits',
        'has_sensitive_files',
        'has_local_database',
        'git_error',
        'incomplete_scan',
        'has_active_ide_session',
      ].includes(f),
    )
  const hasActiveAgent = ideLinks.some((l) => l.activeAgents > 0)
  const hasGitAlert =
    git.aheadCount > 0 || git.dirtyCount > 0 || (git.isRepo && !git.hasUpstream)
  const originModes: { value: RepoOrigin | 'auto'; label: string }[] = [
    { value: 'auto', label: t('inspector:project.auto') },
    { value: 'own', label: t('inspector:project.mine') },
    { value: 'fork', label: t('inspector:project.fork') },
    { value: 'third_party', label: t('inspector:project.external') },
  ]
  const currentOriginMode: RepoOrigin | 'auto' = p.meta.originOverride ?? 'auto'
  const originTone =
    p.repoOrigin === 'fork'
      ? 'fork'
      : p.repoOrigin === 'third_party'
        ? 'third_party'
        : p.repoOrigin === 'own'
          ? 'own'
          : 'unknown'
  const sourcePercent =
    ((Math.max(0, p.totalBytes - p.artifactBytes) * 100) / (p.totalBytes || 1)).toFixed(1) + '%'
  const gitStats = [
    { key: 'ahead', label: t('inspector:project.ahead'), value: git.aheadCount, alert: git.aheadCount > 0 },
    { key: 'behind', label: t('inspector:project.behind'), value: git.behindCount, alert: false },
    {
      key: 'changes',
      label: t('inspector:project.changes'),
      value: git.dirtyCount,
      alert: git.dirtyCount > 0,
    },
    {
      key: 'untracked',
      label: t('inspector:project.untracked'),
      value: git.untrackedCount,
      alert: git.untrackedCount > 0,
    },
    { key: 'stashes', label: t('inspector:project.stashes'), value: git.stashCount, alert: false },
  ]

  return (
    <>
      <section className="inspector scroll">
        {/* Layer 1: Compact Identity Hero */}
        <article className="inspector-hero" style={{ '--stack': color } as CSSProperties}>
          <div className="row hero-head">
            <span className="hero-badge">
              <Icon />
            </span>
            <div className="grow hero-title">
              <div className="row hero-name-row">
                <h2 className="ellipsis grow" title={p.name}>
                  {p.name}
                </h2>
                <OriginBadge p={p} />
              </div>
              <small className="ellipsis" title={p.rootLabel + ' · ' + p.stacks.join(' / ')}>
                {name} · {p.rootLabel}
              </small>
            </div>
          </div>
          <div className="row path-bar">
            <code className="grow ellipsis" title={p.path}>
              {p.path}
            </code>
            <button
              className="icon"
              title={t('inspector:project.copyPath')}
              aria-label={t('inspector:project.copyPathAria')}
              onClick={() =>
                navigator.clipboard
                  .writeText(p.path)
                  .then(() => notify({ text: t('inspector:project.copiedPath') }))
                  .catch(fail)
              }
            >
              <Copy />
            </button>
          </div>
          <div className="hero-actions">
            <div className="hero-open-row">
              <button
                onClick={() => api.reveal(p.path).catch(fail)}
                title={t(
                  isWindows ? 'inspector:project.explorerTitle' : 'inspector:project.finderTitle',
                )}
              >
                <FolderSearch />
                {t(isWindows ? 'inspector:project.explorerShort' : 'inspector:project.finderShort')}
              </button>
              <button onClick={() => api.terminal(p.path).catch(fail)} title={t('inspector:project.terminalTitle')}>
                <Terminal />
                {t('common:openButtons.terminal')}
              </button>
              <Select
                ariaLabel={t('inspector:project.ideAria')}
                disabled={!ides.length}
                value=""
                displayLabel={ides.length ? 'IDE' : t('inspector:project.noIde')}
                actionMode
                align="end"
                options={ides.map((i) => ({ value: i.name, label: i.name }))}
                onChange={(v) => api.ide(p.path, v).catch(fail)}
              />
            </div>
            {!quick && (
              <button className="peek" onClick={preview}>
                <Eye />
                <span>{t('inspector:project.previewReadme')}</span>
                <kbd>Space</kbd>
              </button>
            )}
          </div>
        </article>

        {/* Layer 2: First-screen Decision Strip (Risk + AI Summary) */}
        {hasRiskStrip && (
          <article className={'inspector-risk ' + (hasRedRisk ? 'risk-red' : 'risk-amber')}>
            <div className="row risk-head">
              <ShieldAlert />
              <RiskTags flags={p.riskFlags} />
            </div>
            {!!sensitiveNames.length && (
              <div className="risk-files">
                <code className="ellipsis" title={sensitiveNames.join(' · ')}>
                  {sensitiveNames.join(' · ')}
                </code>
                <small>{t('inspector:project.riskFilesNote')}</small>
              </div>
            )}
          </article>
        )}

        <AiAssessmentCard item={p} quick={quick} />

        {/* Layer 3: High-frequency Curation (MetaEditor) */}
        <MetaEditor p={p} />

        {/* Layer 4: Storage & Cleanable Artifacts */}
        <article className="inspector-storage">
          <div className="size-strip">
            <div className="size-cell">
              <small>{t('inspector:project.totalSize')}</small>
              <strong>{bytes(p.totalBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>{t('inspector:project.source')}</small>
              <strong>{bytes(Math.max(0, p.totalBytes - p.artifactBytes))}</strong>
            </div>
            <div className="size-cell">
              <small>{t('inspector:project.reclaimable')}</small>
              <strong className={p.artifactBytes > 0 ? 'green' : 'muted'}>
                {bytes(p.artifactBytes)}
              </strong>
            </div>
          </div>
          <div className="ratio storage-ratio" aria-hidden="true">
            <i style={{ width: sourcePercent }} />
          </div>
          {!quick &&
            (artifacts.length > 0 ? (
              <div className="artifact-panel">
                <div className="row spread artifact-head">
                  <small>
                    {t('inspector:project.artifacts', { count: artifacts.length })}
                    {paths.length > 0 && (
                      <span className="artifact-picked">
                        {t('inspector:project.artifactsSelected', { size: bytes(selectedBytes) })}
                      </span>
                    )}
                  </small>
                  <button
                    className="link"
                    onClick={() =>
                      setChosen(
                        paths.length === artifacts.length ? [] : artifacts.map((a) => a.path),
                      )
                    }
                  >
                    {paths.length === artifacts.length
                      ? t('inspector:project.cancelSelectAll')
                      : t('inspector:project.selectAll')}
                  </button>
                </div>
                <div className="artifacts">
                  {artifacts.map((a) => (
                    <label key={a.path}>
                      <input
                        type="checkbox"
                        checked={paths.includes(a.path)}
                        onChange={(e) =>
                          setChosen(
                            e.target.checked
                              ? [...paths, a.path]
                              : paths.filter((v) => v !== a.path),
                          )
                        }
                      />
                      <code className="ellipsis" title={a.path.slice(p.path.length + 1)}>
                        {a.path.slice(p.path.length + 1)}
                      </code>
                      <small>{bytes(a.bytes)}</small>
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <small className="muted storage-empty">{t('inspector:project.noArtifacts')}</small>
            ))}
        </article>

        {/* Layer 5: Collapsible Technical Drawers */}
        <div className="inspector-drawers">
          {/* Drawer A: Merged Repo Origin + Git Health */}
          <details className="inspector-drawer">
            <summary>
              <span className="drawer-label">
                <ChevronRight className="drawer-chevron" />
                {p.repoOrigin === 'fork' ? <GitFork /> : <GitBranch />}
                <span>{t('inspector:project.repoGit')}</span>
              </span>
              <span className="drawer-summary">
                <span className={'drawer-pill origin-' + originTone}>{origins[p.repoOrigin]}</span>
                {git.isRepo && git.branch && (
                  <span className="drawer-pill mono ellipsis" title={git.branch}>
                    {git.branch}
                  </span>
                )}
                {git.aheadCount > 0 ? (
                  <span className="drawer-pill red">
                    {t('inspector:project.unpushed', { count: git.aheadCount })}
                  </span>
                ) : git.dirtyCount > 0 ? (
                  <span className="drawer-pill amber">
                    {t('inspector:project.dirty', { count: git.dirtyCount })}
                  </span>
                ) : (
                  git.isRepo &&
                  !git.hasUpstream && (
                    <span className="drawer-pill amber">{t('inspector:project.noUpstream')}</span>
                  )
                )}
              </span>
            </summary>
            <div className="drawer-body">
              {matchedGithubRepo && (
                <div className="github-link-banner">
                  <div className="row wrap github-link-badges">
                    <span className="github-link-label">
                      <Cloud />
                      <span>{t('inspector:project.linkedCloud')}</span>
                    </span>
                    <span className={'tag ' + (matchedGithubRepo.isPrivate ? 'amber' : 'green')}>
                      {matchedGithubRepo.isPrivate
                        ? t('inspector:project.private')
                        : t('inspector:project.public')}
                    </span>
                    {matchedGithubRepo.isArchived && (
                      <span className="tag neutral">{t('inspector:project.archived')}</span>
                    )}
                    {localSyncBadge && (
                      <span
                        className={'tag ' + localSyncBadge.tone}
                        title={localSyncBadge.tooltip}
                      >
                        {localSyncBadge.label}
                      </span>
                    )}
                  </div>
                  <div className="row wrap github-link-actions">
                    {canQuickPush && (
                      <button
                        className="primary"
                        disabled={!!busy || loadingPushDiff}
                        onClick={() => {
                          if (!matchedGithubRepo) return
                          setLoadingPushDiff(true)
                          api
                            .githubSyncDiff(matchedGithubRepo.id, p.id, false)
                            .then((d) => {
                              if (!d.canPush) {
                                notify({
                                  text: pushBlockedReason(d) || t('inspector:project.statusNotAllowed'),
                                  bad: true,
                                })
                                return
                              }
                              setPushDiff(d)
                            })
                            .catch(fail)
                            .finally(() => setLoadingPushDiff(false))
                        }}
                        title={t('inspector:project.checkAndPush')}
                      >
                        <CloudUpload />
                        {loadingPushDiff
                          ? t('inspector:project.checking')
                          : t('inspector:project.pushCloud')}
                      </button>
                    )}
                    <button
                      onClick={() => go('github', { id: matchedGithubRepo.id })}
                      title={t('inspector:project.viewInGithubTitle', {
                        name: matchedGithubRepo.nameWithOwner,
                      })}
                    >
                      <Cloud />
                      {t('inspector:project.viewInGithub')}
                    </button>
                    <button
                      onClick={() => api.openUrl(matchedGithubRepo.url).catch(fail)}
                      title={t('inspector:project.openInBrowserTitle', { url: matchedGithubRepo.url })}
                    >
                      <ExternalLink />
                      {t('inspector:project.openInBrowser')}
                    </button>
                  </div>
                </div>
              )}
              <div className="segments" role="group" aria-label={t('inspector:project.originGroupAria')}>
                {originModes.map((m) => (
                  <button
                    key={m.value}
                    aria-pressed={currentOriginMode === m.value}
                    onClick={() => {
                      if (m.value === currentOriginMode) return
                      const next = m.value === 'auto' ? null : m.value
                      void edit(
                        [p.id],
                        { originOverride: next },
                        next
                          ? t('inspector:project.originMarked', { origin: origins[next] })
                          : t('inspector:project.originRestoredAuto'),
                      )
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <dl className="origin-meta">
                <div>
                  <dt>{t('inspector:project.originReason')}</dt>
                  <dd>{p.originReason || t('inspector:project.originReasonPending')}</dd>
                </div>
                {git.remoteOwner && (
                  <div>
                    <dt>{t('inspector:project.remoteOwner')}</dt>
                    <dd>
                      <code>{git.remoteOwner}</code>
                    </dd>
                  </div>
                )}
                {git.isRepo && (
                  <div>
                    <dt>{t('inspector:project.remoteUrl')}</dt>
                    <dd>
                      <code title={git.remoteUrl || ''}>
                        {git.remoteUrl || t('inspector:project.noRemoteUrl')}
                      </code>
                    </dd>
                  </div>
                )}
                {upstreamDisplay && (
                  <div>
                    <dt>{t('inspector:project.upstreamRepo')}</dt>
                    <dd>
                      <code title={upstreamDisplay}>{git.githubParent || upstreamDisplay}</code>
                    </dd>
                  </div>
                )}
                {git.isRepo && (
                  <div>
                    <dt>{t('inspector:project.branchStatus')}</dt>
                    <dd className={hasGitAlert ? 'amber' : undefined}>
                      {git.branch || t('inspector:project.unknownBranch')} ·{' '}
                      {git.hasUpstream
                        ? t('inspector:project.linkedUpstream')
                        : t('inspector:project.noUpstreamBranch')}
                    </dd>
                  </div>
                )}
              </dl>
              {git.isRepo ? (
                <>
                  <div className="git-stats">
                    {gitStats.map((stat) => (
                      <div key={stat.key}>
                        <strong
                          className={
                            stat.alert
                              ? stat.key === 'ahead'
                                ? 'red'
                                : 'amber'
                              : undefined
                          }
                        >
                          {stat.value}
                        </strong>
                        <small>{stat.label}</small>
                      </div>
                    ))}
                  </div>
                  <div className="drawer-commits">
                    <div className="row spread">
                      <small className="drawer-subhead">{t('inspector:project.recentCommits')}</small>
                      <small>
                        {git.lastCommitAt ? time(git.lastCommitAt) : t('inspector:project.none')}
                      </small>
                    </div>
                    {git.recentCommitSubjects.length ? (
                      <ul>
                        {git.recentCommitSubjects.slice(0, 8).map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    ) : (
                      <small className="muted">{t('inspector:project.noCommits')}</small>
                    )}
                  </div>
                </>
              ) : (
                <small className="muted">{t('inspector:project.noRepo')}</small>
              )}
            </div>
          </details>

          {/* Drawer B: Linked IDEs (only !quick) */}
          {!quick && (
            <details className="inspector-drawer">
              <summary>
                <span className="drawer-label">
                  <ChevronRight className="drawer-chevron" />
                  <AppWindow />
                  <span>{t('inspector:project.linkedIde')}</span>
                </span>
                <span className="drawer-summary">
                  {ideLinks.length ? (
                    <>
                      {ideLinks.slice(0, 2).map((link) => (
                        <span
                          key={link.ide + ':' + link.recordId}
                          className={
                            'drawer-pill ' +
                            (link.activeAgents > 0 ? 'red' : !link.cleanable ? 'amber' : 'neutral')
                          }
                        >
                          {link.ide}
                          {link.activeAgents > 0 ? ` · ${link.activeAgents}` : ''}
                        </span>
                      ))}
                      {ideLinks.length > 2 && (
                        <span className="drawer-pill neutral">+{ideLinks.length - 2}</span>
                      )}
                    </>
                  ) : (
                    <small className="muted">{t('inspector:project.none')}</small>
                  )}
                  {hasActiveAgent && (
                    <span
                      className="drawer-dot red"
                      title={t('inspector:project.activeAgentTitle')}
                    />
                  )}
                </span>
              </summary>
              <div className="drawer-body">
                {ideLinks.length ? (
                  <div className="ide-links-list">
                    {ideLinks.map((link) => {
                      const status = ideLinkStatus(link)
                      return (
                        <div
                          key={link.ide + ':' + link.recordId}
                          className={'ide-link-item ' + status.tone}
                          title={link.note}
                        >
                          <div className="row spread">
                            <span className="ide-link-name">{link.ide}</span>
                            {link.activeAgents > 0 ? (
                              <span className="tag red">
                                {t('inspector:project.activeAgentCount', {
                                  count: link.activeAgents,
                                })}
                              </span>
                            ) : link.cleanable ? (
                              <span className="tag green">
                                {t('inspector:project.safeToClean')}
                              </span>
                            ) : (
                              <span className="tag amber">{t('inspector:project.running')}</span>
                            )}
                          </div>
                          <small className={link.activeAgents > 0 ? 'red' : 'muted'}>
                            {link.note}
                          </small>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <small className="muted">{t('inspector:project.noIdeLinks')}</small>
                )}
              </div>
            </details>
          )}

          {/* Drawer C: More Properties */}
          <details className="inspector-drawer">
            <summary>
              <span className="drawer-label">
                <ChevronRight className="drawer-chevron" />
                <Info />
                <span>{t('inspector:project.moreProperties')}</span>
              </span>
              <span className="drawer-summary">
                <small className="muted ellipsis">
                  {t('inspector:project.modifiedAgo', { ago: ago(p.sourceLastModified) })}
                </small>
              </span>
            </summary>
            <div className="drawer-body">
              <dl className="origin-meta">
                <div>
                  <dt>{t('inspector:project.sourceModified')}</dt>
                  <dd>{time(p.sourceLastModified)}</dd>
                </div>
                <div>
                  <dt>{t('inspector:project.sourceRoot')}</dt>
                  <dd>{p.rootLabel}</dd>
                </div>
                <div>
                  <dt>{t('inspector:project.fullStack')}</dt>
                  <dd>{p.stacks.join(' · ') || t('inspector:project.unrecognized')}</dd>
                </div>
                <div>
                  <dt>{t('inspector:project.projectPath')}</dt>
                  <dd>
                    <code title={p.path}>{p.path}</code>
                  </dd>
                </div>
              </dl>
            </div>
          </details>
        </div>
      </section>

      {/* Fixed Bottom Action Dock (only !quick) */}
      {!quick && (
        <footer className="inspector-dock" aria-label={t('inspector:project.dockAria')}>
          <div className="dock-row">
            <Select
              className="dock-select"
              ariaLabel={t('inspector:project.moveCategory')}
              value={destination}
              options={entries(categories)
                .filter(([k]) => !['none', 'cleanup'].includes(k))
                .map(([k, v]) => ({ value: k, label: v, dotColor: colors[k] }))}
              onChange={(v) => setDestination(v as Category)}
            />
            {paths.length > 0 && (
              <label className="dock-clean-opt" title={t('inspector:project.cleanBeforeMove')}>
                <input
                  type="checkbox"
                  checked={cleanFirst}
                  onChange={(e) => setClean(e.target.checked)}
                />
                <span>{t('inspector:project.cleanFirst')}</span>
              </label>
            )}
            <button
              className="primary grow dock-move"
              title={t('inspector:project.addToMoveQueueTitle')}
              onClick={() =>
                enqueue([
                  plan(p, 'move_project', destination, cleanFirst && paths.length ? paths : []),
                ])
              }
            >
              <FolderInput />
              <span>{t('inspector:project.addToMoveQueue')}</span>
            </button>
          </div>
          <div className="dock-row">
            <button
              className="grow dock-clean"
              disabled={!artifacts.length || !!busy}
              title={
                !artifacts.length
                  ? t('inspector:project.cleanNoArtifactsTitle')
                  : paths.length
                    ? t('inspector:project.cleanSelectedTitle', {
                        count: paths.length,
                        size: bytes(cleanTargetBytes),
                      })
                    : t('inspector:project.cleanAllTitle', {
                        count: artifacts.length,
                        size: bytes(cleanTargetBytes),
                      })
              }
              onClick={() => cleanNow([{ project: p, artifactPaths: cleanTargetPaths }], true)}
            >
              <BrushCleaning />
              <span>
                {artifacts.length
                  ? t('inspector:project.slimSize', { size: bytes(cleanTargetBytes) })
                  : t('inspector:project.slim')}
              </span>
            </button>
            <button
              className="dock-trash"
              disabled={!!busy}
              title={t('inspector:project.trashTitle')}
              onClick={() => enqueue([plan(p, 'trash_project')], true)}
            >
              <Trash2 />
              <span>{t('inspector:project.trash')}</span>
            </button>
            <button
              className="dock-ignore"
              title={t('inspector:project.ignoreTitle')}
              aria-label={t('inspector:project.ignoreAria')}
              onClick={() => enqueue([plan(p, 'ignore')])}
            >
              <EyeOff />
            </button>
          </div>
        </footer>
      )}
      {pushDiff && matchedGithubRepo && (
        <GitHubPushDialog
          repo={matchedGithubRepo}
          diff={pushDiff}
          localProject={p}
          busy={busy === 'pushGithub'}
          onClose={() => setPushDiff(undefined)}
          onConfirm={() => {
            void pushGithubRepo(matchedGithubRepo.id, p.id).then((res) => {
              if (res) setPushDiff(undefined)
            })
          }}
        />
      )}
    </>
  )
}
