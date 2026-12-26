import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpNarrowWide,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Cloud,
  CloudUpload,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  FolderInput,
  GitBranch,
  GitFork,
  Globe,
  HardDrive,
  Info,
  LayoutGrid,
  List,
  ListFilter,
  LoaderCircle,
  Lock,
  PanelLeft,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import i18n, { translate } from '../i18n'
import type { Category, GithubRepoRecord, GithubSyncDiff, ProjectRecord, SyncStatus } from '../types'
import { api, decodeIpcError } from '../lib/api'
import {
  isWindows,
  shiftClickLabel,
  shortcutLabel,
  spacedShortcutLabel,
} from '../lib/platform'
import {
  ago,
  bytes,
  byGroup,
  categories,
  colors,
  entries,
  pushBlockedReason,
  quickSyncBadge,
  sum,
  syncSummary,
  time,
  type QuickSyncBadge,
} from '../lib/format'
import { cardZoom, folders, matchesAgeFilter } from '../lib/library'
import { PANEL_LIMITS, useWorkspace } from '../lib/workspace'
import { AiAssessmentCard, AiFootStatus, Dialog, ResizeHandle } from './Common'
import { GitHubPushDialog } from './GitHubPushDialog'
import { ZoomControl } from './LibraryToolbar'
import { MarkdownPreview } from './QuickLookModal'
import { Select } from './Select'

type GhSortKey = 'pushed' | 'name' | 'size' | 'stars' | 'rating'
type SortDir = 'asc' | 'desc'

const ghSortKeys: GhSortKey[] = ['pushed', 'name', 'size', 'stars', 'rating']
const ghDefaultDir: Record<GhSortKey, SortDir> = {
  pushed: 'desc',
  name: 'asc',
  size: 'desc',
  stars: 'desc',
  rating: 'desc',
}

const emptyGhFilters = {
  ownership: '', // '' | 'own' | 'fork'
  visibility: '', // '' | 'private' | 'public'
  local: '', // '' | 'cloned' | 'cloud'
  archived: '', // '' | 'active' | 'archived'
  age: '',
  language: '',
  tag: '',
  rating: '',
}
type GhFilters = typeof emptyGhFilters

const langColors: Record<string, string> = {
  TypeScript: '#3b82f6',
  JavaScript: '#ca8a04',
  Rust: '#c25e42',
  Python: '#2563eb',
  Go: '#0891b2',
  Java: '#c2410c',
  Swift: '#ea580c',
  Kotlin: '#7c3aed',
  HTML: '#dc2626',
  CSS: '#6366f1',
  Vue: '#16a34a',
  Shell: '#475569',
}

function langColor(lang: string | null) {
  return (lang && langColors[lang]) || '#5b7282'
}

function repoPurposeInfo(r: GithubRepoRecord): {
  text: string
  source: 'note' | 'ai' | 'desc' | 'empty'
} {
  if (r.meta.note.trim()) return { text: r.meta.note.trim(), source: 'note' }
  if (r.ai?.summary.trim()) return { text: r.ai.summary.trim(), source: 'ai' }
  if (r.description.trim()) return { text: r.description.trim(), source: 'desc' }
  return { text: i18n.t('github:purposeEmpty'), source: 'empty' }
}
function repoPurpose(r: GithubRepoRecord): string {
  return repoPurposeInfo(r).text
}

function compareGh(a: GithubRepoRecord, b: GithubRepoRecord, key: GhSortKey, dir: SortDir) {
  let diff = 0
  switch (key) {
    case 'pushed':
      diff = a.pushedAt - b.pushedAt
      break
    case 'name':
      diff = a.nameWithOwner.localeCompare(b.nameWithOwner)
      break
    case 'size':
      diff = a.diskUsageBytes - b.diskUsageBytes
      break
    case 'stars':
      diff = a.stargazerCount - b.stargazerCount
      break
    case 'rating':
      diff = a.meta.rating - b.meta.rating
      break
  }
  if (diff === 0) return a.nameWithOwner.localeCompare(b.nameWithOwner)
  return dir === 'asc' ? diff : -diff
}

function cloneDestPreview(targetDir: string, repoName: string, category: Category) {
  const base = targetDir.replace(/\/+$/, '')
  if (category === 'archive') {
    return `${base}/archive/${new Date().getFullYear()}/${repoName}`
  }
  return `${base}/${category}/${repoName}`
}

function resolveLocalSyncBadge(
  repo: GithubRepoRecord,
  localById: Map<string, ProjectRecord>,
): QuickSyncBadge | null {
  if (!repo.localProjectIds.length) return null
  let first: QuickSyncBadge | null = null
  for (const id of repo.localProjectIds) {
    const p = localById.get(id)
    if (!p) continue
    const badge = quickSyncBadge(repo, p)
    if (!first) first = badge
    if (badge?.hasDiff) return badge
  }
  return first
}

function syncStatusTone(status: SyncStatus): 'green' | 'accent' | 'amber' | 'red' {
  switch (status) {
    case 'synced':
      return 'green'
    case 'ahead':
      return 'accent'
    case 'diverged':
    case 'detached_head':
    case 'error':
      return 'red'
    default:
      return 'amber'
  }
}

function GhBadges({
  repo,
  compact = false,
  syncBadge,
}: {
  repo: GithubRepoRecord
  compact?: boolean
  syncBadge?: QuickSyncBadge | null
}) {
  const { t } = useTranslation()
  return (
    <span className={'row wrap gh-badges' + (compact ? ' compact' : '')}>
      <span className={'gh-pill ' + (repo.isPrivate ? 'private' : 'public')}>
        {repo.isPrivate ? <Lock /> : <Globe />}
        {repo.isPrivate ? t('github:badges.private') : t('github:badges.public')}
      </span>
      {repo.isFork && (
        <span
          className="origin-badge fork"
          title={repo.parentNwo ? t('github:badges.forkedFrom', { parent: repo.parentNwo }) : t('github:badges.fork')}
        >
          <GitFork />
          Fork
        </span>
      )}
      {repo.isArchived && (
        <span className="gh-pill archived">
          <Archive />
          {t('github:badges.archived')}
        </span>
      )}
      {repo.localProjectIds.length > 0 &&
        (syncBadge ? (
          <span className={'gh-pill sync-' + syncBadge.tone} title={syncBadge.tooltip}>
            {syncBadge.label}
          </span>
        ) : (
          <span className="gh-pill local" title={t('github:badges.localTitle')}>
            {t('github:badges.local')}
          </span>
        ))}
    </span>
  )
}

function GhSyncCard({
  repo,
  localById,
}: {
  repo: GithubRepoRecord
  localById: Map<string, ProjectRecord>
}) {
  const { t } = useTranslation()
  const { busy, pushGithubRepo, notify } = useWorkspace()
  const availableIds = repo.localProjectIds.filter((id) => localById.has(id))
  const [selectedLocalId, setSelectedLocalId] = useState(
    () => availableIds[0] ?? repo.localProjectIds[0] ?? '',
  )
  const [diff, setDiff] = useState<GithubSyncDiff>()
  const [loading, setLoading] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [expandAhead, setExpandAhead] = useState(false)
  const [expandBehind, setExpandBehind] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  useEffect(() => {
    const next = availableIds[0] ?? repo.localProjectIds[0] ?? ''
    if (next && !repo.localProjectIds.includes(selectedLocalId)) {
      setSelectedLocalId(next)
    }
  }, [repo.id, repo.localProjectIds.join(',')])

  async function loadDiff(doFetch: boolean) {
    if (!selectedLocalId) return
    if (doFetch) setFetching(true)
    else setLoading(true)
    setErrorMsg('')
    try {
      const result = await api.githubSyncDiff(repo.id, selectedLocalId, doFetch)
      setDiff(result)
      if (doFetch) {
        notify({ text: t('github:sync.refreshed', { summary: syncSummary(result) }) })
      }
    } catch (e) {
      const message = decodeIpcError(e)
      setErrorMsg(message)
      if (doFetch) notify({ text: message, bad: true })
    } finally {
      setLoading(false)
      setFetching(false)
    }
  }

  useEffect(() => {
    let active = true
    if (!selectedLocalId) return
    setDiff(undefined)
    setErrorMsg('')
    setLoading(true)
    setExpandAhead(false)
    setExpandBehind(false)
    api.githubSyncDiff(repo.id, selectedLocalId, false).then(
      (res) => {
        if (active) setDiff(res)
      },
      (err) => {
        if (active) setErrorMsg(decodeIpcError(err))
      },
    ).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [repo.id, selectedLocalId])

  const localProject = localById.get(selectedLocalId)
  const tone = diff ? syncStatusTone(diff.status) : 'amber'
  const StatusIcon = !diff
    ? LoaderCircle
    : diff.status === 'synced'
      ? CheckCircle2
      : diff.status === 'ahead'
        ? CloudUpload
        : diff.status === 'diverged' || diff.status === 'behind'
          ? AlertTriangle
          : AlertCircle
  const worktreeTotal = diff ? diff.dirtyCount + diff.untrackedCount : 0
  const visibleAhead = diff
    ? expandAhead
      ? diff.aheadCommits
      : diff.aheadCommits.slice(0, 4)
    : []
  const visibleBehind = diff
    ? expandBehind
      ? diff.behindCommits
      : diff.behindCommits.slice(0, 4)
    : []
  const pushing = busy === 'pushGithub'

  return (
    <>
      <article className="gh-sync-card">
        <div className="row spread gh-sync-head">
          <h3>
            <GitBranch />
            {t('github:sync.title')}
          </h3>
          {diff?.fetched && <span className="ai-meta-pill">{t('github:sync.fetched')}</span>}
        </div>

        {repo.localProjectIds.length > 1 && (
          <div className="gh-local-picker">
            <small className="muted">{t('github:sync.localCopy')}</small>
            <Select
              ariaLabel={t('github:sync.chooseLocalCopy')}
              value={selectedLocalId}
              onChange={setSelectedLocalId}
              options={repo.localProjectIds.map((id) => {
                const p = localById.get(id)
                return {
                  value: id,
                  label: p ? p.name : id,
                  hint: p ? p.rootLabel : undefined,
                }
              })}
            />
          </div>
        )}

        {loading && !diff ? (
          <div className="gh-sync-loading row">
            <LoaderCircle className="spin" />
            <small className="muted">{t('github:sync.loading')}</small>
          </div>
        ) : errorMsg && !diff ? (
          <div className="gh-sync-banner red">
            <AlertCircle />
            <span className="grow">{errorMsg}</span>
          </div>
        ) : diff ? (
          <>
            <div className={'gh-sync-banner ' + tone}>
              <StatusIcon />
              <div className="grow gh-sync-banner-text">
                <p>{syncSummary(diff)}</p>
                <small className="gh-sync-branch-map">
                  <span>
                    {t('github:sync.local')} <code>{diff.branch || t('github:sync.detachedHead')}</code> ↔{' '}
                    {t('github:sync.cloud')} <code>{diff.defaultBranch || '—'}</code>
                  </span>
                  {diff.upstream && (
                    <span>
                      {t('github:sync.tracking')} <code>{diff.upstream}</code>
                    </span>
                  )}
                </small>
              </div>
            </div>

            {errorMsg && <small className="red gh-sync-err">{errorMsg}</small>}

            <div className="git-stats gh-sync-stats">
              <div>
                <strong className={diff.aheadCount > 0 ? 'accent' : undefined}>
                  {diff.aheadCount}
                </strong>
                <small>{t('github:sync.ahead')}</small>
              </div>
              <div>
                <strong className={diff.behindCount > 0 ? 'amber' : undefined}>
                  {diff.behindCount}
                </strong>
                <small>{t('github:sync.behind')}</small>
              </div>
              <div>
                <strong className={worktreeTotal > 0 ? 'amber' : undefined}>
                  {worktreeTotal}
                </strong>
                <small>{t('github:sync.uncommitted')}</small>
              </div>
              <div>
                <strong>{diff.stashCount}</strong>
                <small>{t('github:sync.stash')}</small>
              </div>
            </div>

            {diff.aheadCommits.length > 0 && (
              <div className="gh-commit-section">
                <div className="row spread">
                  <small className="drawer-subhead">
                    {t('github:sync.aheadCommits', { count: diff.aheadCount })}
                  </small>
                  {diff.aheadCommits.length > 4 && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setExpandAhead((v) => !v)}
                    >
                      {expandAhead
                        ? t('github:sync.collapse')
                        : t('github:sync.expand', { count: diff.aheadCommits.length })}
                    </button>
                  )}
                </div>
                <ul className="gh-commit-list">
                  {visibleAhead.map((c) => (
                    <li key={c.hash}>
                      <code className="commit-hash">{c.hash}</code>
                      <span className="grow ellipsis" title={c.subject}>
                        {c.subject || t('github:sync.noCommitMessage')}
                      </span>
                      <small className="muted">{c.timestamp ? ago(c.timestamp) : ''}</small>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {diff.behindCommits.length > 0 && (
              <div className="gh-commit-section">
                <div className="row spread">
                  <small className="drawer-subhead">
                    {t('github:sync.behindCommits', { count: diff.behindCount })}
                  </small>
                  {diff.behindCommits.length > 4 && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setExpandBehind((v) => !v)}
                    >
                      {expandBehind
                        ? t('github:sync.collapse')
                        : t('github:sync.expand', { count: diff.behindCommits.length })}
                    </button>
                  )}
                </div>
                <ul className="gh-commit-list">
                  {visibleBehind.map((c) => (
                    <li key={c.hash}>
                      <code className="commit-hash">{c.hash}</code>
                      <span className="grow ellipsis" title={c.subject}>
                        {c.subject || t('github:sync.noCommitMessage')}
                      </span>
                      <small className="muted">{c.timestamp ? ago(c.timestamp) : ''}</small>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {diff.changedFiles.length > 0 && (
              <details className="gh-changed-files">
                <summary>
                  <span>{t('github:sync.changedFiles', { count: worktreeTotal })}</span>
                  <small className="muted">{t('github:sync.changedFilesNote')}</small>
                </summary>
                <ul>
                  {diff.changedFiles.map((f, i) => (
                    <li key={i}>
                      <code className="ellipsis" title={f}>
                        {f}
                      </code>
                    </li>
                  ))}
                  {worktreeTotal > diff.changedFiles.length && (
                    <li className="muted">
                      {t('github:sync.restFiles', {
                        count: worktreeTotal - diff.changedFiles.length,
                      })}
                    </li>
                  )}
                </ul>
              </details>
            )}
          </>
        ) : null}

        <div className="gh-sync-actions">
          <button
            disabled={loading || fetching || !!busy || !selectedLocalId}
            onClick={() => void loadDiff(true)}
            title={t('github:sync.fetchTitle')}
          >
            <RefreshCw className={fetching ? 'spin' : ''} />
            <span>{fetching ? t('github:sync.checking') : t('github:sync.checkRemote')}</span>
          </button>
          <button
            className="primary grow"
            disabled={!diff?.canPush || loading || fetching || !!busy}
            title={diff?.canPush ? t('github:sync.pushTitle') : diff ? pushBlockedReason(diff) : t('github:sync.pushTitle')}
            onClick={() => setConfirmOpen(true)}
          >
            {pushing ? <LoaderCircle className="spin" /> : <CloudUpload />}
            <span>{pushing ? t('github:sync.pushing') : t('github:sync.pushCloud')}</span>
          </button>
        </div>
        {diff && !diff.canPush && (
          <small
            className={
              'gh-sync-blocked ' +
              (diff.isArchived || diff.status === 'diverged' || diff.status === 'detached_head'
                ? 'red'
                : diff.status === 'behind'
                  ? 'amber'
                  : 'muted')
            }
          >
            {pushBlockedReason(diff)}
          </small>
        )}
      </article>

      {confirmOpen && diff && (
        <GitHubPushDialog
          repo={repo}
          diff={diff}
          localProject={localProject}
          busy={pushing}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => {
            void pushGithubRepo(repo.id, selectedLocalId).then((res) => {
              if (res) {
                setDiff(res.diff)
                setConfirmOpen(false)
              }
            })
          }}
        />
      )}
    </>
  )
}

function GhMetaEditor({
  repo,
  tagCounts,
}: {
  repo: GithubRepoRecord
  tagCounts: { tag: string; count: number }[]
}) {
  const { t } = useTranslation()
  const { updateGithubMeta, notify } = useWorkspace()
  const [tag, setTag] = useState('')
  const [note, setNote] = useState(repo.meta.note)
  const [hoverStar, setHoverStar] = useState(0)
  const saved = useRef(repo.meta.note)
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (note === saved.current) setNote(repo.meta.note)
    saved.current = repo.meta.note
  }, [repo.meta.note])
  const suggested = tagCounts
    .filter(
      (item) =>
        !repo.meta.tags.includes(item.tag) && item.tag.toLowerCase().includes(tag.trim().toLowerCase()),
    )
    .slice(0, 4)
  function add(value: string) {
    const val = value.trim()
    if (!val) return
    if ([...val].length > 32 || repo.meta.tags.length >= 30) {
      notify({ text: t('github:meta.tagsLimit'), bad: true })
      return
    }
    void updateGithubMeta([repo.id], { addTags: [val] }, t('github:meta.tagsSaved'))
    setTag('')
  }
  function commit() {
    if (note === saved.current) return
    if ([...note].length > 4000) {
      setStatus(t('github:meta.noteTooLong'))
      return
    }
    setStatus(t('github:meta.saving'))
    updateGithubMeta([repo.id], { note }, t('github:meta.noteSaved')).then(
      () => setStatus(t('github:meta.saved')),
      (e) => setStatus(String(e)),
    )
  }
  return (
    <article className="editor">
      <div className="row spread editor-top">
        <div className="stars row" onMouseLeave={() => setHoverStar(0)}>
          {[1, 2, 3, 4, 5].map((n) => {
            const lit = hoverStar ? n <= hoverStar : n <= repo.meta.rating
            return (
              <button
                key={n}
                title={
                  n === repo.meta.rating
                    ? t('github:meta.ratingCleared')
                    : t('github:meta.starCount', { count: n })
                }
                aria-label={t('github:meta.starCount', { count: n })}
                aria-pressed={repo.meta.rating >= n}
                className={lit ? 'lit' : ''}
                onMouseEnter={() => setHoverStar(n)}
                onClick={() =>
                  void updateGithubMeta(
                    [repo.id],
                    { rating: n === repo.meta.rating ? 0 : n },
                    t('github:meta.ratingSaved'),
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
          ariaLabel={t('github:meta.categoryAria')}
          value={repo.ai?.category || ''}
          placeholder={t('github:meta.unclassified')}
          align="end"
          options={folders().map(([key, label]) => ({
            value: key,
            label,
            dotColor: colors[key],
          }))}
          onChange={(v) =>
            void updateGithubMeta(
              [repo.id],
              { category: v as Category },
              t('github:meta.categorySaved'),
            )
          }
        />
      </div>
      <div className="tag-editor row wrap">
        {repo.meta.tags.map((item) => (
          <button
            key={item}
            aria-label={t('github:meta.removeTag', { tag: item })}
            onClick={() =>
              void updateGithubMeta([repo.id], { removeTags: [item] }, t('github:meta.tagRemoved'))
            }
          >
            #{item}
            <X />
          </button>
        ))}
        <input
          placeholder={t('github:meta.addTagPlaceholder')}
          aria-label={t('github:meta.addTagAria')}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add(tag)
            } else if (e.key === 'Backspace' && !tag && repo.meta.tags.length) {
              const last = repo.meta.tags[repo.meta.tags.length - 1]
              void updateGithubMeta(
                [repo.id],
                { removeTags: [last] },
                t('github:meta.tagRemovedNamed', { tag: last }),
              )
            }
          }}
        />
      </div>
      {!!suggested.length && (
        <div className="suggest row wrap">
          <small>{t('github:meta.common')}</small>
          {suggested.map((item) => (
            <button key={item.tag} title={item.tag} onClick={() => add(item.tag)}>
              + {item.tag}
            </button>
          ))}
        </div>
      )}
      <div className="note-block">
        <div className="row spread note-head">
          <strong>{t('github:meta.note')}</strong>
          <small>
            {status || t('github:meta.noteSaveHint', { shortcut: spacedShortcutLabel('Enter') })}
          </small>
        </div>
        <textarea
          aria-label={t('github:meta.noteAria')}
          value={note}
          rows={2}
          onChange={(e) => {
            setNote(Array.from(e.target.value).slice(0, 4000).join(''))
            setStatus(
              Array.from(e.target.value).length > 4000 ? t('github:meta.noteMax') : '',
            )
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
              e.currentTarget.blur()
          }}
          placeholder={t('github:meta.notePlaceholder')}
        />
      </div>
    </article>
  )
}

function GhSummary({ items, login, syncedAt }: { items: GithubRepoRecord[]; login: string; syncedAt: number }) {
  const { t } = useTranslation()
  const own = items.filter((r) => !r.isFork).length
  const forks = items.filter((r) => r.isFork).length
  const priv = items.filter((r) => r.isPrivate).length
  const pub = items.length - priv
  const archived = items.filter((r) => r.isArchived).length
  const localCount = items.filter((r) => r.localProjectIds.length > 0).length
  const cloudOnly = items.length - localCount
  const totalBytes = sum(items, (r) => r.diskUsageBytes)
  const localPct = items.length ? (localCount * 100) / items.length : 0
  return (
    <section className="inspector scroll">
      <article className="folder-summary">
        <Cloud />
        <h2>{t('github:summary.title')}</h2>
        <small>
          {login ? `@${login} · ` : ''}
          {t('github:summary.reposCount', { count: items.length })}
        </small>
        <div
          className="ratio"
          title={t('github:summary.ratioTitle', { local: localCount, cloud: cloudOnly })}
        >
          <i style={{ width: localPct + '%' }} />
        </div>
        <dl>
          {entries({
            [t('github:summary.totalRepos')]: items.length,
            [t('github:summary.own')]: own,
            [t('github:summary.fork')]: forks,
            [t('github:summary.private')]: priv,
            [t('github:summary.public')]: pub,
            [t('github:summary.archived')]: archived,
            [t('github:summary.clonedLocal')]: localCount,
            [t('github:summary.cloudOnly')]: cloudOnly,
            [t('github:summary.totalRemoteSize')]: bytes(totalBytes),
            [t('github:summary.lastSync')]: syncedAt
              ? time(syncedAt)
              : t('github:summary.notSynced'),
          }).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </article>
      <article className="keys">
        <h3>{t('github:summary.keysTitle')}</h3>
        {entries({
          [t('github:summary.previewReadme')]: 'Space',
          [t('github:summary.switchRepo')]: '← ↑ ↓ →',
          [t('github:summary.setRating')]: '0 – 5',
          [t('github:summary.searchRepo')]: spacedShortcutLabel('F'),
          [t('github:summary.selectAll')]: spacedShortcutLabel('A'),
          [t('github:summary.toggleInspector')]: spacedShortcutLabel('I'),
          [t('github:summary.multiSelect')]: spacedShortcutLabel('Click'),
          [t('github:summary.rangeSelect')]: shiftClickLabel(),
        }).map(([label, key]) => (
          <div key={label} className="row spread">
            <span>{label}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
      </article>
      <article>
        <small>{t('github:summary.cacheNote')}</small>
      </article>
    </section>
  )
}

function GhDeleteDialog({
  repo,
  busy,
  onClose,
  onDeleted,
}: {
  repo: GithubRepoRecord
  busy: boolean
  onClose: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const { deleteGithubRepo, notify, fail } = useWorkspace()
  const [confirmText, setConfirmText] = useState('')
  const [scope, setScope] = useState<boolean | undefined>(undefined)
  const [checking, setChecking] = useState(true)
  const [scopeErr, setScopeErr] = useState('')
  const refreshCmd = 'gh auth refresh -h github.com -s delete_repo'

  function checkScope() {
    setChecking(true)
    setScopeErr('')
    api
      .checkGithubDeleteScope()
      .then((ok) => setScope(ok))
      .catch((e) => {
        setScope(false)
        setScopeErr(decodeIpcError(e))
      })
      .finally(() => setChecking(false))
  }

  useEffect(() => {
    checkScope()
  }, [repo.id])

  const exactMatch = confirmText.trim() === repo.nameWithOwner
  const canDelete = scope === true && exactMatch && !busy && !checking

  return (
    <Dialog
      title={t('github:delete.title', { name: repo.nameWithOwner })}
      close={onClose}
      locked={busy}
    >
      <div className="gh-delete-body">
        <div className="push-confirm-warn red gh-delete-danger">
          <AlertTriangle />
          <div>
            <strong>{t('github:delete.warningTitle')}</strong>
            <p>
              {t('github:delete.warningDesc', {
                command: `gh repo delete ${repo.nameWithOwner} --yes`,
                localNote: t(isWindows ? 'github:delete.localNoteWin' : 'github:delete.localNote'),
              })}
            </p>
          </div>
        </div>

        {checking ? (
          <div className="row gh-scope-checking">
            <LoaderCircle className="spin" />
            <small className="muted">{t('github:delete.checking')}</small>
          </div>
        ) : scope === false ? (
          <div className="gh-scope-warn">
            <div className="row spread">
              <strong className="amber">{t('github:delete.missingScope')}</strong>
              <button type="button" onClick={checkScope} disabled={checking || busy}>
                <RefreshCw />
                <span>{t('github:delete.refreshScope')}</span>
              </button>
            </div>
            <p className="muted">
              {scopeErr ? t('github:delete.scopeError', { error: scopeErr }) : ''}
              {t('github:delete.authHint')}
            </p>
            <div className="row gh-scope-cmd">
              <code className="grow">{refreshCmd}</code>
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard
                    .writeText(refreshCmd)
                    .then(() => notify({ text: t('github:delete.copiedAuth') }))
                    .catch(fail)
                }
              >
                <Copy />
                <span>{t('github:delete.copy')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="gh-scope-ok row">
            <CheckCircle2 />
            <small>{t('github:delete.scopeOk')}</small>
          </div>
        )}

        <label className="gh-delete-input-wrap">
          <span className="gh-delete-label">
            {t('github:delete.confirmLabelPrefix')} <code>{repo.nameWithOwner}</code>{' '}
            {t('github:delete.confirmLabelSuffix')}
          </span>
          <input
            type="text"
            autoFocus
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={repo.nameWithOwner}
            aria-label={t('github:delete.ariaConfirm')}
            disabled={busy}
          />
        </label>
      </div>
      <footer className="row end">
        <button disabled={busy} onClick={onClose}>
          {t('github:delete.cancel')}
        </button>
        <button
          className="danger-btn"
          disabled={!canDelete}
          onClick={() => {
            void deleteGithubRepo(repo, confirmText.trim()).then((ok) => {
              if (ok) onDeleted()
            })
          }}
        >
          {busy ? <LoaderCircle className="spin" /> : <Trash2 />}
          <span>{busy ? t('github:delete.deleting') : t('github:delete.deleteButton')}</span>
        </button>
      </footer>
    </Dialog>
  )
}

function GhSingleInspector({
  repo,
  localById,
  tagCounts,
  preview,
}: {
  repo: GithubRepoRecord
  localById: Map<string, ProjectRecord>
  tagCounts: { tag: string; count: number }[]
  preview: () => void
}) {
  const { t } = useTranslation()
  const {
    config,
    busy,
    notify,
    fail,
    go,
    ask,
    setGithubArchived,
    setGithubVisibility,
    cloneGithubRepo,
  } = useWorkspace()
  const [cloneCat, setCloneCat] = useState<Category>('active')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const targetDir = config?.targetDir || '~/CodeWorkspace'
  const destPreview = cloneDestPreview(targetDir, repo.name, cloneCat)
  const localId = repo.localProjectIds[0]
  return (
    <>
      <section className="inspector scroll">
        <article className="inspector-hero" style={{ '--stack': langColor(repo.primaryLanguage) } as CSSProperties}>
          <div className="row hero-head">
            <span className="hero-badge">
              <Cloud />
            </span>
            <div className="grow hero-title">
              <div className="row hero-name-row">
                <h2 className="ellipsis grow" title={repo.nameWithOwner}>
                  {repo.name}
                </h2>
              </div>
              <small className="ellipsis" title={repo.nameWithOwner}>
                {repo.nameWithOwner}
              </small>
            </div>
          </div>
          <GhBadges repo={repo} syncBadge={resolveLocalSyncBadge(repo, localById)} />
          <div className="hero-actions">
            {localId && (
              <button
                className="primary gh-local-jump"
                onClick={() => go('projects', { id: localId })}
                title={t('github:single.viewLocalTitle')}
              >
                <FolderInput />
                <span>{t('github:single.viewLocal')}</span>
              </button>
            )}
            <div className="hero-open-row">
              <button onClick={() => api.openUrl(repo.url).catch(fail)} title={t('github:single.browserTitle')}>
                <ExternalLink />
                {t('github:single.browser')}
              </button>
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(repo.url)
                    .then(() => notify({ text: t('github:single.copiedLink') }))
                    .catch(fail)
                }
                title={t('github:single.copyLinkTitle')}
              >
                <Copy />
                {t('github:single.copyLink')}
              </button>
            </div>
            <button className="peek" onClick={preview}>
              <Eye />
              <span>{t('github:single.previewReadme')}</span>
              <kbd>Space</kbd>
            </button>
          </div>
        </article>

        {repo.localProjectIds.length > 0 && (
          <GhSyncCard repo={repo} localById={localById} />
        )}

        <AiAssessmentCard item={repo} />

        <GhMetaEditor repo={repo} tagCounts={tagCounts} />

        <div className="inspector-drawers">
          <details className="inspector-drawer" open>
            <summary>
              <span className="drawer-label">
                <ChevronRight className="drawer-chevron" />
                <Info />
                <span>{t('github:single.details')}</span>
              </span>
              <span className="drawer-summary">
                <small className="muted ellipsis">
                  {repo.primaryLanguage || t('github:single.unrecognized')}
                </small>
              </span>
            </summary>
            <div className="drawer-body">
              <dl className="origin-meta">
                <div>
                  <dt>{t('github:single.primaryLanguage')}</dt>
                  <dd>{repo.primaryLanguage || t('github:single.unrecognized')}</dd>
                </div>
                {repo.topics.length > 0 && (
                  <div>
                    <dt>{t('github:single.topics')}</dt>
                    <dd>{repo.topics.join(' · ')}</dd>
                  </div>
                )}
                <div>
                  <dt>{t('github:single.defaultBranch')}</dt>
                  <dd>
                    <code>{repo.defaultBranch || '—'}</code>
                  </dd>
                </div>
                {repo.isFork && repo.parentNwo && (
                  <div>
                    <dt>{t('github:single.parent')}</dt>
                    <dd>
                      <code>{repo.parentNwo}</code>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>{t('github:single.starsForks')}</dt>
                  <dd>
                    {repo.stargazerCount} / {repo.forkCount}
                  </dd>
                </div>
                <div>
                  <dt>{t('github:single.remoteSize')}</dt>
                  <dd>{bytes(repo.diskUsageBytes)}</dd>
                </div>
                <div>
                  <dt>{t('github:single.createdAt')}</dt>
                  <dd>{repo.createdAt ? time(repo.createdAt) : t('github:single.unknown')}</dd>
                </div>
                <div>
                  <dt>{t('github:single.lastPush')}</dt>
                  <dd>{repo.pushedAt ? time(repo.pushedAt) : t('github:single.unknown')}</dd>
                </div>
                <div>
                  <dt>HTTPS</dt>
                  <dd className="row gh-copy-row">
                    <code className="grow ellipsis" title={repo.url}>
                      {repo.url}
                    </code>
                    <button
                      className="icon"
                      aria-label={t('github:single.copyHttps')}
                      onClick={() =>
                        navigator.clipboard
                          .writeText(repo.url)
                          .then(() => notify({ text: t('github:single.copiedHttps') }))
                          .catch(fail)
                      }
                    >
                      <Copy />
                    </button>
                  </dd>
                </div>
                {repo.sshUrl && (
                  <div>
                    <dt>SSH</dt>
                    <dd className="row gh-copy-row">
                      <code className="grow ellipsis" title={repo.sshUrl}>
                        {repo.sshUrl}
                      </code>
                      <button
                        className="icon"
                        aria-label={t('github:single.copySsh')}
                        onClick={() =>
                          navigator.clipboard
                            .writeText(repo.sshUrl)
                            .then(() => notify({ text: t('github:single.copiedSsh') }))
                            .catch(fail)
                        }
                      >
                        <Copy />
                      </button>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </details>
        </div>
      </section>

      <footer className="inspector-dock" aria-label={t('github:single.dockAria')}>
        <div className="dock-row">
          <Select
            className="dock-select"
            ariaLabel={t('github:single.cloneCategoryAria')}
            value={cloneCat}
            options={entries(categories)
              .filter(([k]) => !['none', 'cleanup'].includes(k))
              .map(([k, v]) => ({ value: k, label: v, dotColor: colors[k] }))}
            onChange={(v) => setCloneCat(v as Category)}
          />
          <button
            className="primary grow dock-move"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: t('github:single.cloneConfirmTitle', { name: repo.nameWithOwner }),
                detail: t('github:single.cloneConfirmDetail', {
                  name: repo.nameWithOwner,
                  destination: destPreview,
                }),
                label: t('github:single.cloneConfirmLabel'),
                accept: () => cloneGithubRepo(repo, cloneCat),
              })
            }
          >
            <FolderInput />
            <span>{t('github:single.cloneButton')}</span>
          </button>
        </div>
        <div className="dock-row">
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: repo.isArchived
                  ? t('github:single.unarchiveConfirmTitle', { name: repo.nameWithOwner })
                  : t('github:single.archiveConfirmTitle', { name: repo.nameWithOwner }),
                detail: repo.isArchived
                  ? t('github:single.unarchiveConfirmDetail')
                  : t('github:single.archiveConfirmDetail'),
                label: repo.isArchived
                  ? t('github:single.unarchiveConfirmLabel')
                  : t('github:single.archiveConfirmLabel'),
                accept: () => setGithubArchived([repo.id], !repo.isArchived),
              })
            }
          >
            {repo.isArchived ? <ArchiveRestore /> : <Archive />}
            <span>
              {repo.isArchived ? t('github:single.unarchiveButton') : t('github:single.archiveButton')}
            </span>
          </button>
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: repo.isPrivate
                  ? t('github:single.visibilityPublicTitle', { name: repo.nameWithOwner })
                  : t('github:single.visibilityPrivateTitle', { name: repo.nameWithOwner }),
                detail: repo.isPrivate
                  ? t('github:single.visibilityPublicDetail')
                  : t('github:single.visibilityPrivateDetail'),
                label: repo.isPrivate
                  ? t('github:single.visibilityPublicLabel')
                  : t('github:single.visibilityPrivateLabel'),
                accept: () => setGithubVisibility(repo.id, !repo.isPrivate),
              })
            }
          >
            {repo.isPrivate ? <Unlock /> : <Lock />}
            <span>
              {repo.isPrivate ? t('github:single.makePublic') : t('github:single.makePrivate')}
            </span>
          </button>
        </div>
        <div className="dock-row">
          <button
            className="grow dock-delete-gh"
            disabled={!!busy}
            onClick={() => setDeleteOpen(true)}
            title={t('github:single.deleteRemoteTitle')}
          >
            <Trash2 />
            <span>{t('github:single.deleteRemote')}</span>
          </button>
        </div>
      </footer>
      {deleteOpen && (
        <GhDeleteDialog
          repo={repo}
          busy={busy === 'deleteGithub'}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => setDeleteOpen(false)}
        />
      )}
    </>
  )
}

function GhMultiInspector({
  items,
  tagCounts,
  onRemove,
  onClear,
}: {
  items: GithubRepoRecord[]
  tagCounts: { tag: string; count: number }[]
  onRemove: (id: string) => void
  onClear: () => void
}) {
  const { t } = useTranslation()
  const { busy, updateGithubMeta, analyzeGithub, setGithubArchived, ask, notify } = useWorkspace()
  const [expandedList, setExpandedList] = useState(false)
  const [tag, setTag] = useState('')
  const [hoverStar, setHoverStar] = useState(0)
  const ids = items.map((r) => r.id)
  const totalBytes = sum(items, (r) => r.diskUsageBytes)
  const localCount = items.filter((r) => r.localProjectIds.length > 0).length
  const localPct = items.length ? ((localCount * 100) / items.length).toFixed(0) + '%' : '0%'
  const visibleItems = expandedList ? items : items.slice(0, 6)
  const suggested = tagCounts
    .filter((item) => item.tag.toLowerCase().includes(tag.trim().toLowerCase()))
    .slice(0, 4)

  function addTag(raw: string) {
    const val = raw.trim()
    if (!val) return
    if ([...val].length > 32) {
      notify({ text: t('github:multi.tagTooLong'), bad: true })
      return
    }
    void updateGithubMeta(
      ids,
      { addTags: [val] },
      t('github:multi.tagsAdded', { count: ids.length, tag: val }),
      true,
    )
    setTag('')
  }

  return (
    <>
      <section className="inspector scroll">
        <article className="multi-hero">
          <div className="row hero-head">
            <span className="hero-badge multi-badge">
              <Cloud />
            </span>
            <div className="grow hero-title">
              <div className="row spread">
                <h2>{t('github:multi.selected', { count: items.length })}</h2>
                <button className="link" onClick={onClear}>
                  {t('github:multi.cancelSelection')}
                </button>
              </div>
              <small>
                {t('github:multi.remote', { size: bytes(totalBytes) })} ·{' '}
                {t('github:multi.localPct', { pct: localPct })}
              </small>
            </div>
          </div>
          <div className="size-strip">
            <div className="size-cell">
              <small>{t('github:multi.count')}</small>
              <strong>{items.length}</strong>
            </div>
            <div className="size-cell">
              <small>{t('github:multi.remoteSize')}</small>
              <strong>{bytes(totalBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>{t('github:multi.localCount')}</small>
              <strong className="green">
                {localCount} ({localPct})
              </strong>
            </div>
          </div>
          <div className="multi-list">
            {visibleItems.map((r) => (
              <div key={r.id} className="multi-item row">
                <span className="ellipsis grow" title={r.nameWithOwner}>
                  {r.nameWithOwner}
                </span>
                <small>{bytes(r.diskUsageBytes)}</small>
                <button
                  className="icon"
                  aria-label={t('github:multi.removeSelected', { name: r.name })}
                  title={t('github:multi.removeTitle')}
                  onClick={() => onRemove(r.id)}
                >
                  <X />
                </button>
              </div>
            ))}
            {items.length > 6 && (
              <button className="link multi-more" onClick={() => setExpandedList((v) => !v)}>
                {expandedList
                  ? t('github:multi.collapseList')
                  : t('github:multi.expandRest', { count: items.length - 6 })}
              </button>
            )}
          </div>
        </article>

        <article className="editor">
          <div className="row spread editor-top">
            <div className="stars row" onMouseLeave={() => setHoverStar(0)}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  title={t('github:multi.rateAll', { count: n })}
                  aria-label={t('github:multi.rateAll', { count: n })}
                  className={hoverStar && n <= hoverStar ? 'lit' : ''}
                  onMouseEnter={() => setHoverStar(n)}
                  onClick={() =>
                    void updateGithubMeta(
                      ids,
                      { rating: n },
                      t('github:multi.ratedAll', { count: ids.length, stars: n }),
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
                  void updateGithubMeta(
                    ids,
                    { rating: 0 },
                    t('github:multi.clearedRatings', { count: ids.length }),
                    true,
                  )
                }
              >
                {t('github:multi.clear')}
              </button>
            </div>
            <Select
              className="editor-cat"
              ariaLabel={t('github:multi.batchClassify')}
              value=""
              displayLabel={t('github:multi.batchClassify')}
              actionMode
              align="end"
              options={folders().map(([key, label]) => ({
                value: key,
                label,
                dotColor: colors[key],
              }))}
              onChange={(val) => {
                const category = val as Category
                void updateGithubMeta(
                  ids,
                  { category },
                  t('github:multi.classified', {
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
              placeholder={t('github:multi.addTagPlaceholder')}
              aria-label={t('github:multi.addTagAria')}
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
              <small>{t('github:multi.common')}</small>
              {suggested.map((item) => (
                <button key={item.tag} title={item.tag} onClick={() => addTag(item.tag)}>
                  + {item.tag}
                </button>
              ))}
            </div>
          )}
          <div className="multi-quick-row">
            <button disabled={!!busy} onClick={() => analyzeGithub(items)}>
              <Sparkles />
              <span>{t('github:multi.aiAnalyzeCount', { count: items.length })}</span>
            </button>
          </div>
        </article>
      </section>

      <footer className="inspector-dock" aria-label={t('github:multi.dockAria')}>
        <div className="dock-row">
          <button
            className="primary grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: t('github:multi.batchArchiveTitle', { count: items.length }),
                detail: t('github:multi.batchArchiveDetail'),
                label: t('github:multi.batchArchiveConfirm'),
                accept: () => setGithubArchived(ids, true),
              })
            }
          >
            <Archive />
            <span>{t('github:multi.batchArchiveButton', { count: items.length })}</span>
          </button>
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: t('github:multi.batchUnarchiveTitle', { count: items.length }),
                detail: t('github:multi.batchUnarchiveDetail'),
                label: t('github:multi.batchUnarchiveConfirm'),
                accept: () => setGithubArchived(ids, false),
              })
            }
          >
            <ArchiveRestore />
            <span>{t('github:multi.batchUnarchiveButton')}</span>
          </button>
        </div>
      </footer>
    </>
  )
}

function GhReadmeModal({
  repo,
  localById,
  index,
  total,
  step,
  close,
}: {
  repo: GithubRepoRecord
  localById: Map<string, ProjectRecord>
  index: number
  total: number
  step: (delta: -1 | 1) => void
  close: () => void
}) {
  const { t } = useTranslation()
  const { fail } = useWorkspace()
  const [readme, setReadme] = useState<string>()
  useEffect(() => {
    let active = true
    setReadme(undefined)
    api.githubReadme(repo.nameWithOwner).then(
      (text) => {
        if (active) setReadme(text || '')
      },
      (err) => {
        if (active) setReadme('__ERR__' + decodeIpcError(err))
      },
    )
    return () => {
      active = false
    }
  }, [repo.nameWithOwner])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (document.querySelector('.cselect-menu')) return
      if (el.matches('input,textarea,select') || el.isContentEditable) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        step(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        step(1)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [step])
  return (
    <Dialog wide title={t('github:readme.previewTitle', { name: repo.nameWithOwner })} close={close}>
      <div className="gh-readme-body scroll">
        <div className="row spread readme-head">
          <div className="row wrap">
            <FileText />
            <GhBadges repo={repo} syncBadge={resolveLocalSyncBadge(repo, localById)} />
          </div>
          <div className="row quick-nav">
            <button className="icon" aria-label={t('github:readme.openGithub')} onClick={() => api.openUrl(repo.url).catch(fail)}>
              <ExternalLink />
            </button>
            {total > 1 && (
              <>
                <button className="icon" title={t('github:readme.prev')} disabled={index <= 0} onClick={() => step(-1)}>
                  <ChevronLeft />
                </button>
                <small>
                  {index + 1} / {total}
                </small>
                <button
                  className="icon"
                  title={t('github:readme.next')}
                  disabled={index >= total - 1}
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </button>
              </>
            )}
          </div>
        </div>
        {readme === undefined ? (
          <p className="muted">{t('github:readme.loading')}</p>
        ) : readme.startsWith('__ERR__') ? (
          <p className="red">{t('github:readme.error', { error: readme.slice(7) })}</p>
        ) : readme ? (
          <MarkdownPreview text={readme} />
        ) : (
          <p className="muted">{t('github:readme.empty')}</p>
        )}
      </div>
      <footer className="row spread">
        <small>{t('github:readme.footerReadOnly')}</small>
        <small>{t('github:readme.footerNav')}</small>
      </footer>
    </Dialog>
  )
}

export function GitHubView() {
  const { t } = useTranslation()
  const {
    projects,
    githubInventory,
    syncGithub,
    updateGithubMeta,
    analyzeGithub,
    setGithubArchived,
    left,
    setLeft,
    leftWidth,
    right,
    setRight,
    rightWidth,
    setRightWidth,
    target,
    busy,
    ask,
    notice,
  } = useWorkspace()
  const repos = githubInventory.repos
  const localById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  )
  const [query, search] = useState('')
  const [list, setList] = useState(() => localStorage.getItem('projtidy-gh-list') === 'true')
  const [zoom, setZoom] = useState(() =>
    Math.max(
      cardZoom.min,
      Math.min(cardZoom.max, Number(localStorage.getItem('projtidy-gh-zoom')) || cardZoom.initial),
    ),
  )
  const [filters, setFilters] = useState<GhFilters>(emptyGhFilters)
  const [expanded, expand] = useState(false)
  const [sort, setSort] = useState<GhSortKey>('pushed')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [selected, select] = useState<string[]>(target.id ? [target.id] : [])
  const [peek, setPeek] = useState<string>()
  const [addingTag, setAddingTag] = useState(false)
  const [batchTag, setBatchTag] = useState('')
  const anchor = useRef(target.id)
  const searchRef = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLDivElement>(null)

  const ghSorting = Object.fromEntries(
    ghSortKeys.map((key) => [key, t(`github:sort.${key}`)]),
  ) as Record<GhSortKey, string>

  useEffect(() => {
    localStorage.setItem('projtidy-gh-list', String(list))
  }, [list])
  useEffect(() => {
    localStorage.setItem('projtidy-gh-zoom', String(zoom))
  }, [zoom])
  useEffect(() => {
    if (target.id) {
      select([target.id])
      anchor.current = target.id
      setRight(true)
    }
  }, [target.id, setRight])

  const tagCounts = useMemo(
    () =>
      byGroup(
        repos.flatMap((r) => r.meta.tags),
        (tag) => tag,
      )
        .map(([tag, list]) => ({ tag, count: list.length }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    [repos],
  )
  const languages = useMemo(
    () => [...new Set(repos.map((r) => r.primaryLanguage).filter((l): l is string => !!l))].sort(),
    [repos],
  )

  const phrase = query.trim().toLocaleLowerCase()
  const rows = useMemo(
    () =>
      repos
        .filter(
          (r) =>
            (!filters.ownership || (filters.ownership === 'fork' ? r.isFork : !r.isFork)) &&
            (!filters.visibility || (filters.visibility === 'private' ? r.isPrivate : !r.isPrivate)) &&
            (!filters.local ||
              (filters.local === 'cloned'
                ? r.localProjectIds.length > 0
                : filters.local === 'cloud'
                  ? r.localProjectIds.length === 0
                  : Boolean(resolveLocalSyncBadge(r, localById)?.hasDiff))) &&
            (!filters.archived || (filters.archived === 'archived' ? r.isArchived : !r.isArchived)) &&
            matchesAgeFilter(r.pushedAt, filters.age) &&
            (!filters.language || r.primaryLanguage === filters.language) &&
            (!filters.tag || r.meta.tags.includes(filters.tag)) &&
            r.meta.rating >= Number(filters.rating) &&
            (!phrase ||
              [
                r.name,
                r.nameWithOwner,
                r.description,
                r.primaryLanguage,
                r.meta.note,
                r.ai?.summary,
                ...r.topics,
                ...r.meta.tags,
              ]
                .join(' ')
                .toLocaleLowerCase()
                .includes(phrase)),
        )
        .sort((a, b) => compareGh(a, b, sort, sortDir)),
    [repos, localById, filters, phrase, sort, sortDir],
  )

  const byId = new Map(rows.map((r) => [r.id, r]))
  const chosen = selected.flatMap((id) => byId.get(id) ?? [])
  const active = chosen.at(-1)
  const quick = repos.find((r) => r.id === peek)

  useEffect(() => {
    if (chosen.length !== selected.length) select(chosen.map((r) => r.id))
  }, [chosen.length, selected.length])

  function sortBy(next: GhSortKey) {
    if (next === sort) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(next)
      setSortDir(ghDefaultDir[next])
    }
  }
  function clear() {
    select([])
    anchor.current = undefined
  }
  function single(r: GithubRepoRecord) {
    anchor.current = r.id
    select([r.id])
  }
  function choose(r: GithubRepoRecord, e: MouseEvent, add = false) {
    const start = rows.findIndex((x) => x.id === anchor.current)
    const end = rows.indexOf(r)
    if (e.shiftKey && start !== -1) {
      const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((x) => x.id)
      select(start > end ? range.reverse() : range)
    } else if (e.metaKey || e.ctrlKey || add) {
      anchor.current = r.id
      select(selected.includes(r.id) ? selected.filter((id) => id !== r.id) : [...selected, r.id])
    } else single(r)
  }

  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented || e.altKey) return
      if (document.querySelector('.cselect-menu')) return
      const el = e.target as HTMLElement
      const typing = el.matches('input,textarea,select') || el.isContentEditable
      if (document.querySelector('dialog[open]')) {
        if (quick && e.key === ' ' && !typing && !e.repeat) {
          e.preventDefault()
          setPeek(undefined)
        }
        return
      }
      const command = e.metaKey || e.ctrlKey
      if ((command && e.key.toLowerCase() === 'f') || (!typing && e.key === '/')) {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }
      if (command && e.key.toLowerCase() === 'i') {
        e.preventDefault()
        if (typing) el.blur()
        setRight(!right)
        return
      }
      if (typing) {
        if (e.key === 'Escape') el.blur()
        return
      }
      if (command && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        if (rows.length) {
          select(rows.map((r) => r.id))
          anchor.current = rows[rows.length - 1].id
        }
        return
      }
      if (command) return
      if (e.key === 'Escape') {
        clear()
        return
      }
      if (e.key === ' ' && el.closest('button')) return
      if (e.key === ' ' && active) {
        e.preventDefault()
        if (!e.repeat) setPeek(active.id)
        return
      }
      if (/^[0-5]$/.test(e.key) && active && !e.repeat) {
        e.preventDefault()
        void updateGithubMeta([active.id], { rating: Number(e.key) }, t('github:meta.ratingSaved'))
        return
      }
      if (!rows.length || !['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return
      e.preventDefault()
      const cards = [...(canvas.current?.querySelectorAll<HTMLElement>('[data-gh-repo]') ?? [])]
      let index = active ? rows.indexOf(active) : 0
      if (active) {
        const direction = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1
        if (list || e.key === 'ArrowRight' || e.key === 'ArrowLeft') index += direction
        else {
          const here = cards[index]
          const next = cards.filter((c) => (c.offsetTop - here.offsetTop) * direction > 2)
          const edge = direction === 1 ? next[0] : next.at(-1)
          if (edge) {
            const row = next.filter((c) => Math.abs(c.offsetTop - edge.offsetTop) < 2)
            index = cards.indexOf(
              row.sort(
                (a, b) =>
                  Math.abs(a.offsetLeft - here.offsetLeft) - Math.abs(b.offsetLeft - here.offsetLeft),
              )[0],
            )
          }
        }
      }
      if (rows[index]) {
        single(rows[index])
        cards[index]?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  })

  const activeFilters = entries(filters).filter(([, v]) => v)
  const syncing = busy === 'syncGithub'
  const unsynced = !githubInventory.syncedAt && !repos.length
  const allPicked = rows.length > 0 && chosen.length === rows.length
  const somePicked = chosen.length > 0 && !allPicked

  function colSort(label: string, key: GhSortKey, alignRight = false) {
    const isAct = sort === key
    return (
      <button
        type="button"
        className={'col-sort' + (isAct ? ' active-sort' : '') + (alignRight ? ' right' : '')}
        onClick={() => sortBy(key)}
      >
        <span>{label}</span>
        {isAct && (sortDir === 'asc' ? <ArrowUp /> : <ArrowDown />)}
      </button>
    )
  }

  return (
    <div className="library">
      <section className="canvas">
        <header className="library-tools row">
          <button
            className="icon"
            aria-label={t('projects:toolbar.toggleLeft')}
            title={t('projects:toolbar.toggleLeft')}
            onClick={() => setLeft(!left)}
          >
            <PanelLeft />
          </button>
          <div className="tool-title row" data-tauri-drag-region>
            <h2 data-tauri-drag-region className="ellipsis">
              {t('github:view.title')}
            </h2>
            {githubInventory.login && <span className="gh-login-pill">@{githubInventory.login}</span>}
            <small>{rows.length}</small>
          </div>
          <button
            className="gh-sync-btn"
            disabled={!!busy}
            onClick={syncGithub}
            title={
              githubInventory.syncedAt
                ? t('github:view.syncTitleSynced', { time: time(githubInventory.syncedAt) })
                : t('github:view.syncTitleDefault')
            }
          >
            <RefreshCw className={syncing ? 'spin' : ''} />
            <span>{t('github:view.sync')}</span>
          </button>
          <div className="search">
            <Search />
            <input
              type="search"
              ref={searchRef}
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={t('github:view.searchPlaceholder')}
              aria-label={t('github:view.searchAria')}
            />
            {query ? (
              <button
                aria-label={t('github:view.clearSearch')}
                onClick={() => {
                  search('')
                  searchRef.current?.focus()
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>{shortcutLabel('F')}</kbd>
            )}
          </div>
          <span className="tool-divider" aria-hidden="true" />
          <div className="segments view-switch" role="group" aria-label={t('github:view.viewSwitch')}>
            <button
              title={t('github:view.grid')}
              aria-label={t('github:view.grid')}
              aria-pressed={!list}
              onClick={() => setList(false)}
            >
              <LayoutGrid />
            </button>
            <button
              title={t('github:view.list')}
              aria-label={t('github:view.list')}
              aria-pressed={list}
              onClick={() => setList(true)}
            >
              <List />
            </button>
          </div>
          <button
            className="icon"
            title={t('github:view.filter')}
            aria-label={t('github:view.filter')}
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            <ListFilter />
            {!!activeFilters.length && <b>{activeFilters.length}</b>}
          </button>
          <div className="sort-group row">
            <Select
              variant="ghost"
              className="sort-action"
              value={sort}
              displayLabel={ghSorting[sort]}
              ariaLabel={t('github:view.sortField')}
              title={t('github:view.sortTitle', { field: ghSorting[sort] })}
              align="end"
              options={entries(ghSorting).map(([k, v]) => ({ value: k, label: v }))}
              onChange={(v) => sortBy(v as GhSortKey)}
            />
            <button
              className="icon sort-dir"
              aria-label={t(
                sortDir === 'asc' ? 'github:view.ascending' : 'github:view.descending',
              )}
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            >
              {sortDir === 'asc' ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
            </button>
          </div>
          <span className="tool-divider" aria-hidden="true" />
          <button
            className="icon"
            disabled={!rows.length || !!busy}
            title={busy ? translate(`common:busy.${busy}`) : t('github:view.aiAnalyze')}
            onClick={() => analyzeGithub(chosen.length ? chosen : rows)}
          >
            {busy === 'aiAnalyzeGithub' ? <LoaderCircle className="spin" /> : <Sparkles />}
          </button>
          <button
            className="icon"
            title={t('github:view.toggleInspector', { shortcut: shortcutLabel('I') })}
            aria-label={t('github:view.toggleRight')}
            aria-pressed={right}
            onClick={() => setRight(!right)}
          >
            <PanelRight />
          </button>
        </header>

        {expanded && (
          <div className="filter-strip">
            <div className="filter-options row wrap">
              {(() => {
                const ownershipOpts = [
                  { value: '', label: t('github:view.allOwnership') },
                  { value: 'own', label: t('github:view.own') },
                  { value: 'fork', label: t('github:view.fork') },
                ]
                const visibilityOpts = [
                  { value: '', label: t('github:view.allVisibility') },
                  { value: 'private', label: t('github:view.private') },
                  { value: 'public', label: t('github:view.public') },
                ]
                const localOpts = [
                  { value: '', label: t('github:view.allLocalStatus') },
                  { value: 'cloned', label: t('github:view.clonedLocal') },
                  { value: 'diff', label: t('github:view.diffLocal') },
                  { value: 'cloud', label: t('github:view.cloudOnly') },
                ]
                const archivedOpts = [
                  { value: '', label: t('github:view.allArchived') },
                  { value: 'active', label: t('github:view.active') },
                  { value: 'archived', label: t('github:view.archived') },
                ]
                const ageOpts = [
                  { value: '', label: t('github:view.allTime') },
                  { value: 'within_1m', label: t('github:view.within1m') },
                  { value: 'gt_1m', label: t('github:view.gt1m') },
                  { value: 'gt_6m', label: t('github:view.gt6m') },
                  { value: 'gt_1y', label: t('github:view.gt1y') },
                  { value: 'gt_2y', label: t('github:view.gt2y') },
                  { value: 'gt_3y', label: t('github:view.gt3y') },
                ]
                const langOpts = [
                  { value: '', label: t('github:view.allLanguages') },
                  ...languages.map((l) => ({ value: l, label: l })),
                ]
                const tagOpts = [
                  { value: '', label: t('github:view.allTags') },
                  ...tagCounts.map((item) => ({ value: item.tag, label: '#' + item.tag })),
                ]
                const labelOf = (
                  opts: { value: string; label: string }[],
                  val: string,
                  fallback: string,
                ) => (val ? opts.find((o) => o.value === val)?.label || val : fallback)
                return (
                  <>
                    <Select
                      variant="pill"
                      prefix={<GitFork />}
                      active={!!filters.ownership}
                      ariaLabel={t('github:view.ownership')}
                      value={filters.ownership}
                      displayLabel={labelOf(ownershipOpts, filters.ownership, t('github:view.ownership'))}
                      options={ownershipOpts}
                      onChange={(v) => setFilters({ ...filters, ownership: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Lock />}
                      active={!!filters.visibility}
                      ariaLabel={t('github:view.visibility')}
                      value={filters.visibility}
                      displayLabel={labelOf(visibilityOpts, filters.visibility, t('github:view.visibility'))}
                      options={visibilityOpts}
                      onChange={(v) => setFilters({ ...filters, visibility: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<HardDrive />}
                      active={!!filters.local}
                      ariaLabel={t('github:view.localStatus')}
                      value={filters.local}
                      displayLabel={labelOf(localOpts, filters.local, t('github:view.localStatus'))}
                      options={localOpts}
                      onChange={(v) => setFilters({ ...filters, local: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Archive />}
                      active={!!filters.archived}
                      ariaLabel={t('github:view.archivedStatus')}
                      value={filters.archived}
                      displayLabel={labelOf(archivedOpts, filters.archived, t('github:view.archivedStatus'))}
                      options={archivedOpts}
                      onChange={(v) => setFilters({ ...filters, archived: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Clock3 />}
                      active={!!filters.age}
                      ariaLabel={t('github:view.age')}
                      value={filters.age}
                      displayLabel={labelOf(ageOpts, filters.age, t('github:view.age'))}
                      options={ageOpts}
                      onChange={(v) => setFilters({ ...filters, age: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Code2 />}
                      active={!!filters.language}
                      ariaLabel={t('github:view.language')}
                      value={filters.language}
                      displayLabel={labelOf(langOpts, filters.language, t('github:view.language'))}
                      options={langOpts}
                      onChange={(v) => setFilters({ ...filters, language: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Tag />}
                      active={!!filters.tag}
                      ariaLabel={t('github:view.tag')}
                      value={filters.tag}
                      displayLabel={labelOf(tagOpts, filters.tag, t('github:view.tag'))}
                      options={tagOpts}
                      onChange={(v) => setFilters({ ...filters, tag: v })}
                    />
                  </>
                )
              })()}
              <div role="group" aria-label={t('github:view.ratingGroup')} className="filter-pill rating-filter" data-active={!!filters.rating}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const isSel = filters.rating === String(n)
                  return (
                    <button
                      key={n}
                      aria-label={t('github:view.ratingAria', { n })}
                      aria-pressed={isSel}
                      onClick={() => setFilters({ ...filters, rating: isSel ? '' : String(n) })}
                    >
                      <Star fill={n <= Number(filters.rating) ? 'currentColor' : 'none'} />
                    </button>
                  )
                })}
              </div>
              {!!activeFilters.length && (
                <button className="link" onClick={() => setFilters(emptyGhFilters)}>
                  <RotateCcw />
                  {t('github:view.resetFilters')}
                </button>
              )}
            </div>
          </div>
        )}

        {unsynced ? (
          <div className="empty gh-empty">
            <div className="gh-empty-card">
              <Cloud size={36} />
              <h3>{t('github:view.emptyTitle')}</h3>
              <p>{t('github:view.emptyDesc')}</p>
              <button className="primary" disabled={!!busy} onClick={syncGithub}>
                <RefreshCw className={syncing ? 'spin' : ''} />
                <span>{syncing ? t('github:view.syncing') : t('github:view.syncNow')}</span>
              </button>
              {notice?.bad && <p className="gh-auth-hint">{t('github:view.authHint')}</p>}
            </div>
          </div>
        ) : (
          <>
            <div
              className={
                'canvas-body scroll ' + (list ? 'table-body' : '') + (chosen.length > 1 ? ' multi' : '')
              }
              ref={canvas}
              onClick={(e) => {
                if (
                  !(e.target as HTMLElement).closest(
                    '[data-gh-repo],button,input,.column-head,.cselect-trigger,.cselect-menu',
                  )
                )
                  clear()
              }}
            >
              {!rows.length ? (
                <div className="empty">
                  <Cloud size={32} />
                  <h3>{t('github:view.noMatch')}</h3>
                </div>
              ) : (
                <div
                  role="listbox"
                  aria-multiselectable
                  className={list ? 'asset-table' : 'asset-grid'}
                  style={{ '--zoom': zoom + 'px' } as CSSProperties}
                >
                  {list && (
                    <div className="asset-line gh-line column-head">
                      <input
                        type="checkbox"
                        aria-label={allPicked ? t('github:view.deselectAll') : t('github:view.selectAll')}
                        checked={allPicked}
                        ref={(el) => {
                          if (el) el.indeterminate = somePicked
                        }}
                        onChange={() => {
                          if (allPicked) clear()
                          else {
                            select(rows.map((r) => r.id))
                            anchor.current = rows[rows.length - 1]?.id
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      {colSort(t('github:view.columns.namePurpose'), 'name')}
                      <span>{t('github:view.columns.statusTags')}</span>
                      <span>{t('github:view.columns.language')}</span>
                      {colSort(t('github:view.columns.remoteSize'), 'size', true)}
                      {colSort(t('github:view.columns.lastPush'), 'pushed', true)}
                      {colSort(t('github:view.columns.starsRating'), 'stars', true)}
                    </div>
                  )}
                  {rows.map((r) => {
                    const isSel = selected.includes(r.id)
                    const isCur = active?.id === r.id
                    const syncBadge = resolveLocalSyncBadge(r, localById)
                    const info = repoPurposeInfo(r)
                    const desc = info.text
                    const SourceIcon =
                      info.source === 'note'
                        ? StickyNote
                        : info.source === 'ai'
                          ? Sparkles
                          : null
                    const cardTags = r.meta.tags.length
                      ? r.meta.tags.map((tag) => '#' + tag)
                      : r.topics.slice(0, 3)
                    const hasSignals =
                      r.meta.rating > 0 || r.stargazerCount > 0 || r.isArchived
                    return (
                      <article
                        key={r.id}
                        role="option"
                        tabIndex={isCur ? 0 : -1}
                        aria-label={r.nameWithOwner}
                        aria-selected={isSel}
                        data-current={isCur}
                        data-gh-repo={r.id}
                        className={list ? 'asset asset-line gh-line' : 'asset asset-card gh-card'}
                        style={{ '--stack': langColor(r.primaryLanguage) } as CSSProperties}
                        onClick={(e) => choose(r, e)}
                        onDoubleClick={() => {
                          single(r)
                          setPeek(r.id)
                        }}
                      >
                        {list ? (
                          <>
                            <input
                              type="checkbox"
                              aria-label={t('projects:tile.select', { name: r.name })}
                              checked={isSel}
                              readOnly
                              onClick={(e) => {
                                e.stopPropagation()
                                choose(r, e, true)
                              }}
                              onDoubleClick={(e) => e.stopPropagation()}
                            />
                            <div className="line-name">
                              <div className="line-title">
                                <strong className="ellipsis" title={r.nameWithOwner}>
                                  {r.nameWithOwner}
                                </strong>
                              </div>
                              <small className="ellipsis" title={desc}>
                                {desc}
                              </small>
                            </div>
                            <div className="line-tags gh-line-tags">
                              <GhBadges repo={r} compact syncBadge={syncBadge} />
                              {r.meta.tags.length > 0 && (
                                <small className="ellipsis" title={r.meta.tags.join(' · ')}>
                                  {r.meta.tags.map((tag) => '#' + tag).join(' ')}
                                </small>
                              )}
                            </div>
                            <span className="ellipsis">{r.primaryLanguage || '—'}</span>
                            <span className="mono right">{bytes(r.diskUsageBytes)}</span>
                            <span className="mono right">{ago(r.pushedAt)}</span>
                            <span className="signals gh-signals-right">
                              <span>
                                <Star />
                                {r.stargazerCount}
                              </span>
                              {r.meta.rating > 0 && (
                                <span className="amber">
                                  <Star fill="currentColor" />
                                  {r.meta.rating}
                                </span>
                              )}
                            </span>
                          </>
                        ) : (
                          <>
                            <div className="preview-art gh-preview-art">
                              <input
                                type="checkbox"
                                aria-label={t('projects:tile.select', { name: r.name })}
                                checked={isSel}
                                readOnly
                                onClick={(e) => {
                                  e.stopPropagation()
                                  choose(r, e, true)
                                }}
                                onDoubleClick={(e) => e.stopPropagation()}
                              />
                              <Cloud className="emblem" />
                              <div className="tech-wrap">
                                <strong className="tech">
                                  <Code2 />
                                  {r.primaryLanguage || 'GitHub'}
                                </strong>
                                {r.isFork && (
                                  <span
                                    className="origin-badge fork"
                                    title={
                                      r.parentNwo
                                        ? t('github:badges.forkedFrom', { parent: r.parentNwo })
                                        : t('github:badges.fork')
                                    }
                                  >
                                    <GitFork />
                                    Fork
                                  </span>
                                )}
                              </div>
                              {hasSignals && (
                                <span className="signals">
                                  {r.meta.rating > 0 && (
                                    <span className="amber">
                                      <Star fill="currentColor" />
                                      {r.meta.rating}
                                    </span>
                                  )}
                                  {r.stargazerCount > 0 && (
                                    <span title={`Star ${r.stargazerCount}`}>
                                      <Star />
                                      {r.stargazerCount}
                                    </span>
                                  )}
                                  {r.isArchived && (
                                    <span className="muted" title={t('github:badges.archived')}>
                                      <Archive />
                                    </span>
                                  )}
                                </span>
                              )}
                              <div
                                className="quick-actions"
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  title={t('github:view.previewReadmeTitle')}
                                  aria-label={t('github:single.previewReadme')}
                                  onClick={() => {
                                    single(r)
                                    setPeek(r.id)
                                  }}
                                >
                                  <Eye />
                                </button>
                                <button
                                  title={t('projects:tile.aiAnalyze')}
                                  aria-label={t('projects:tile.aiAnalyze')}
                                  disabled={!!busy}
                                  onClick={() => analyzeGithub([r])}
                                >
                                  <Sparkles />
                                </button>
                                <button
                                  title={t('github:single.browserTitle')}
                                  aria-label={t('github:single.browserTitle')}
                                  onClick={() => api.openUrl(r.url).catch(() => {})}
                                >
                                  <ExternalLink />
                                </button>
                              </div>
                            </div>
                            <div className="asset-info">
                              <div className="row gh-card-head">
                                <strong title={r.nameWithOwner} className="grow ellipsis">
                                  {r.name}
                                </strong>
                                <span className={'gh-pill ' + (r.isPrivate ? 'private' : 'public')}>
                                  {r.isPrivate ? <Lock /> : <Globe />}
                                  {r.isPrivate ? t('github:badges.private') : t('github:badges.public')}
                                </span>
                              </div>
                              <p className={'desc ' + info.source} title={desc}>
                                {SourceIcon && <SourceIcon className="desc-icon" aria-hidden="true" />}
                                {desc}
                              </p>
                              {(r.localProjectIds.length > 0 ||
                                r.isArchived ||
                                r.ai?.category ||
                                cardTags.length > 0) && (
                                <div className="asset-tags">
                                  {r.localProjectIds.length > 0 &&
                                    (syncBadge ? (
                                      <span
                                        className={'gh-tag-sync ' + syncBadge.tone}
                                        title={syncBadge.tooltip}
                                      >
                                        {syncBadge.label}
                                      </span>
                                    ) : (
                                      <span className="gh-tag-local">{t('github:badges.local')}</span>
                                    ))}
                                  {r.isArchived && <span className="gh-tag-archived">{t('github:badges.archived')}</span>}
                                  {r.ai?.category && (
                                    <span className="gh-tag-cat">{categories[r.ai.category]}</span>
                                  )}
                                  {cardTags.slice(0, 2).map((tag, i) => (
                                    <span
                                      className={'ellipsis ' + (tag.startsWith('#') ? 'user-tag' : '')}
                                      key={i}
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                  {cardTags.length > 2 && <small>+{cardTags.length - 2}</small>}
                                </div>
                              )}
                              <div className="asset-size gh-card-size">
                                <span className="total-num">{bytes(r.diskUsageBytes)}</span>
                                <small>{ago(r.pushedAt)}</small>
                              </div>
                            </div>
                          </>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="canvas-foot row spread">
              <span className="row foot-stats">
                <span>
                  {chosen.length
                    ? t('github:view.footer.selected', { count: chosen.length })
                    : t('github:view.footer.total', { count: rows.length })}
                </span>
                <span>·</span>
                <span>
                  {t('github:view.footer.remote', {
                    size: bytes(sum(chosen.length ? chosen : rows, (r) => r.diskUsageBytes)),
                  })}
                </span>
                <span>·</span>
                <span className="green">
                  {t('github:view.footer.localCount', {
                    count: (chosen.length ? chosen : rows).filter((r) => r.localProjectIds.length > 0)
                      .length,
                  })}
                </span>
                {(() => {
                  const diffCount = (chosen.length ? chosen : rows).filter(
                    (r) => resolveLocalSyncBadge(r, localById)?.hasDiff,
                  ).length
                  return diffCount > 0 ? (
                    <>
                      <span>·</span>
                      <span className="amber">
                        {t('github:view.footer.diffCount', { count: diffCount })}
                      </span>
                    </>
                  ) : null
                })()}
              </span>
              <div className="row foot-right">
                <AiFootStatus scope="github" />
                {!list && <ZoomControl zoom={zoom} setZoom={setZoom} />}
                {list && (
                  <span className="foot-hint">
                    {t('github:view.footer.hint', { shortcut: shortcutLabel('A') })}
                  </span>
                )}
              </div>
            </div>
          </>
        )}

        {chosen.length >= 2 && (
          <div className="batch-bar row small">
            <strong>{t('github:view.batch.selected', { count: chosen.length })}</strong>
            <button disabled={!!busy} onClick={() => analyzeGithub(chosen)}>
              <Sparkles />
              <span>{t('github:view.batch.analyze')}</span>
            </button>
            <Select
              variant="ghost"
              prefix={<FolderInput />}
              displayLabel={t('github:view.batch.classify')}
              ariaLabel={t('github:view.batch.batchClassify')}
              title={t('github:view.batch.batchClassify')}
              value=""
              actionMode
              options={folders().map(([key, label]) => ({
                value: key,
                label,
                dotColor: colors[key],
              }))}
              onChange={(val) => {
                const category = val as Category
                void updateGithubMeta(
                  chosen.map((r) => r.id),
                  { category },
                  t('github:view.batch.categoryUpdated', { count: chosen.length }),
                  true,
                )
              }}
            />
            <button onClick={() => setAddingTag(true)}>
              <Tag />
              <span>{t('github:view.batch.tags')}</span>
            </button>
            <button
              disabled={!!busy}
              onClick={() =>
                ask({
                  title: t('github:view.batch.archiveTitle', { count: chosen.length }),
                  detail: t('github:view.batch.archiveDetail'),
                  label: t('github:view.batch.archiveConfirm'),
                  accept: () =>
                    setGithubArchived(
                      chosen.map((r) => r.id),
                      true,
                    ),
                })
              }
            >
              <Archive />
              <span>{t('github:view.batch.archive')}</span>
            </button>
            <button title={t('github:view.batch.clearSelection')} onClick={clear}>
              <X />
            </button>
          </div>
        )}
      </section>

      {right && (
        <>
          <ResizeHandle
            side="right"
            value={rightWidth}
            min={PANEL_LIMITS.right.min}
            max={Math.min(
              PANEL_LIMITS.right.max,
              Math.max(
                PANEL_LIMITS.right.min,
                window.innerWidth - (left ? leftWidth : 0) - PANEL_LIMITS.minCanvas,
              ),
            )}
            def={PANEL_LIMITS.right.def}
            onChange={setRightWidth}
            label={t('github:view.resizeRight')}
          />
          <aside className="attributes">
            <div className="row spread" data-tauri-drag-region>
              <h3 data-tauri-drag-region>
                {chosen.length >= 2
                  ? t('github:view.inspectorTitle.selected', { count: chosen.length })
                  : active
                    ? t('github:view.inspectorTitle.repo')
                    : t('github:view.inspectorTitle.overview')}
              </h3>
              <button
                className="icon"
                title={t('github:view.collapseInspector')}
                onClick={() => setRight(false)}
              >
                <X />
              </button>
            </div>
            {chosen.length >= 2 ? (
              <GhMultiInspector
                items={chosen}
                tagCounts={tagCounts}
                onRemove={(id) => select((prev) => prev.filter((x) => x !== id))}
                onClear={clear}
              />
            ) : active ? (
              <GhSingleInspector
                key={active.id}
                repo={active}
                localById={localById}
                tagCounts={tagCounts}
                preview={() => setPeek(active.id)}
              />
            ) : (
              <GhSummary items={rows} login={githubInventory.login} syncedAt={githubInventory.syncedAt} />
            )}
          </aside>
        </>
      )}

      {addingTag && (
        <Dialog title={t('github:view.batch.addTagsTitle', { count: chosen.length })} close={() => setAddingTag(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const addTags = batchTag
                .split(/[,\uFF0C]/)
                .map((item) => item.trim())
                .filter(Boolean)
              if (addTags.length) {
                void updateGithubMeta(
                  chosen.map((r) => r.id),
                  { addTags },
                  t('github:view.batch.tagsSaved'),
                  true,
                ).then(() => {
                  setBatchTag('')
                  setAddingTag(false)
                })
              }
            }}
          >
            <div className="prompt">
              <input
                autoFocus
                placeholder={t('github:view.batch.tagsPlaceholder')}
                value={batchTag}
                onChange={(e) => setBatchTag(e.target.value)}
              />
            </div>
            <footer className="row end">
              <button className="primary" disabled={!batchTag.trim()}>
                {t('github:view.batch.addTags')}
              </button>
            </footer>
          </form>
        </Dialog>
      )}

      {quick && (
        <GhReadmeModal
          key={quick.id}
          repo={quick}
          localById={localById}
          index={rows.findIndex((r) => r.id === quick.id)}
          total={rows.length}
          close={() => setPeek(undefined)}
          step={(delta) => {
            const idx = rows.findIndex((r) => r.id === quick.id)
            const nextItem = rows[idx + delta]
            if (nextItem) {
              single(nextItem)
              setPeek(nextItem.id)
            }
          }}
        />
      )}
    </div>
  )
}
