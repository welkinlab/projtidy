import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react'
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
import type { Category, GithubRepoRecord, GithubSyncDiff, ProjectRecord, SyncStatus } from '../types'
import { api } from '../lib/api'
import {
  ago,
  bytes,
  byGroup,
  categories,
  colors,
  entries,
  quickSyncBadge,
  sum,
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

const ghSorting: Record<GhSortKey, string> = {
  pushed: '最后推送',
  name: '仓库名',
  size: '远端体积',
  stars: 'Star 数',
  rating: '评分',
}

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
  return { text: '暂无描述 · 点 ✨ 分析 README 或右侧记备注', source: 'empty' }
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
      diff = a.nameWithOwner.localeCompare(b.nameWithOwner, 'zh-CN')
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
  if (diff === 0) return a.nameWithOwner.localeCompare(b.nameWithOwner, 'zh-CN')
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
  return (
    <span className={'row wrap gh-badges' + (compact ? ' compact' : '')}>
      <span className={'gh-pill ' + (repo.isPrivate ? 'private' : 'public')}>
        {repo.isPrivate ? <Lock /> : <Globe />}
        {repo.isPrivate ? '私有' : '公开'}
      </span>
      {repo.isFork && (
        <span className="origin-badge fork" title={repo.parentNwo ? `源自 ${repo.parentNwo}` : 'Fork'}>
          <GitFork />
          Fork
        </span>
      )}
      {repo.isArchived && (
        <span className="gh-pill archived">
          <Archive />
          已归档
        </span>
      )}
      {repo.localProjectIds.length > 0 &&
        (syncBadge ? (
          <span className={'gh-pill sync-' + syncBadge.tone} title={syncBadge.tooltip}>
            {syncBadge.label}
          </span>
        ) : (
          <span className="gh-pill local" title="已匹配到本地扫描项目">
            已本地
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
        notify({ text: `已刷新远端状态：${result.summary}` })
      }
    } catch (e) {
      setErrorMsg(String(e))
      if (doFetch) notify({ text: String(e), bad: true })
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
        if (active) setErrorMsg(String(err))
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
  const pushing = busy === '正在推送到云端'

  return (
    <>
      <article className="gh-sync-card">
        <div className="row spread gh-sync-head">
          <h3>
            <GitBranch />
            版本差异与推送
          </h3>
          {diff?.fetched && <span className="ai-meta-pill">已 fetch</span>}
        </div>

        {repo.localProjectIds.length > 1 && (
          <div className="gh-local-picker">
            <small className="muted">本地副本</small>
            <Select
              ariaLabel="选择本地副本"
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
            <small className="muted">正在离线对比本地与云端版本…</small>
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
                <p>{diff.summary}</p>
                <small className="gh-sync-branch-map">
                  <span>
                    本地 <code>{diff.branch || '游离 HEAD'}</code> ↔ 云端{' '}
                    <code>{diff.defaultBranch || '—'}</code>
                  </span>
                  {diff.upstream && (
                    <span>
                      追踪 <code>{diff.upstream}</code>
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
                <small>领先</small>
              </div>
              <div>
                <strong className={diff.behindCount > 0 ? 'amber' : undefined}>
                  {diff.behindCount}
                </strong>
                <small>落后</small>
              </div>
              <div>
                <strong className={worktreeTotal > 0 ? 'amber' : undefined}>
                  {worktreeTotal}
                </strong>
                <small>未提交</small>
              </div>
              <div>
                <strong>{diff.stashCount}</strong>
                <small>储藏</small>
              </div>
            </div>

            {diff.aheadCommits.length > 0 && (
              <div className="gh-commit-section">
                <div className="row spread">
                  <small className="drawer-subhead">待推送提交 ({diff.aheadCount})</small>
                  {diff.aheadCommits.length > 4 && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setExpandAhead((v) => !v)}
                    >
                      {expandAhead ? '收起' : `展开 (${diff.aheadCommits.length})`}
                    </button>
                  )}
                </div>
                <ul className="gh-commit-list">
                  {visibleAhead.map((c) => (
                    <li key={c.hash}>
                      <code className="commit-hash">{c.hash}</code>
                      <span className="grow ellipsis" title={c.subject}>
                        {c.subject || '(无提交说明)'}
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
                  <small className="drawer-subhead">云端领先提交 ({diff.behindCount})</small>
                  {diff.behindCommits.length > 4 && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setExpandBehind((v) => !v)}
                    >
                      {expandBehind ? '收起' : `展开 (${diff.behindCommits.length})`}
                    </button>
                  )}
                </div>
                <ul className="gh-commit-list">
                  {visibleBehind.map((c) => (
                    <li key={c.hash}>
                      <code className="commit-hash">{c.hash}</code>
                      <span className="grow ellipsis" title={c.subject}>
                        {c.subject || '(无提交说明)'}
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
                  <span>未提交文件 ({worktreeTotal})</span>
                  <small className="muted">推送仅包含已提交 commit</small>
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
                      其余 {worktreeTotal - diff.changedFiles.length} 个文件未列出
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
            title="执行只读 git fetch --prune --no-tags 刷新远端状态（不修改工作区）"
          >
            <RefreshCw className={fetching ? 'spin' : ''} />
            <span>{fetching ? '检查中…' : '检查远端'}</span>
          </button>
          <button
            className="primary grow"
            disabled={!diff?.canPush || loading || fetching || !!busy}
            title={diff?.pushBlockedReason || '安全推送已提交 commit 到 GitHub'}
            onClick={() => setConfirmOpen(true)}
          >
            {pushing ? <LoaderCircle className="spin" /> : <CloudUpload />}
            <span>{pushing ? '推送中…' : '推送到云端'}</span>
          </button>
        </div>
        {diff && !diff.canPush && diff.pushBlockedReason && (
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
            {diff.pushBlockedReason}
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
      (t) => !repo.meta.tags.includes(t.tag) && t.tag.toLowerCase().includes(tag.trim().toLowerCase()),
    )
    .slice(0, 4)
  function add(t: string) {
    const val = t.trim()
    if (!val) return
    if ([...val].length > 32 || repo.meta.tags.length >= 30) {
      notify({ text: '每个仓库最多 30 个标签，每个标签最多 32 字', bad: true })
      return
    }
    void updateGithubMeta([repo.id], { addTags: [val] }, '标签已保存')
    setTag('')
  }
  function commit() {
    if (note === saved.current) return
    if ([...note].length > 4000) {
      setStatus('备注最多 4000 个字符')
      return
    }
    setStatus('正在保存…')
    updateGithubMeta([repo.id], { note }, '备注已保存').then(
      () => setStatus('已保存'),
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
                title={n === repo.meta.rating ? '清除评分' : n + ' 星'}
                aria-label={n + ' 星'}
                aria-pressed={repo.meta.rating >= n}
                className={lit ? 'lit' : ''}
                onMouseEnter={() => setHoverStar(n)}
                onClick={() =>
                  void updateGithubMeta([repo.id], { rating: n === repo.meta.rating ? 0 : n }, '评分已保存')
                }
              >
                <Star fill={lit ? 'currentColor' : 'none'} />
              </button>
            )
          })}
        </div>
        <Select
          className="editor-cat"
          ariaLabel="仓库分类"
          value={repo.ai?.category || ''}
          placeholder="未分类"
          align="end"
          options={folders.map(([key, label]) => ({
            value: key,
            label,
            dotColor: colors[key],
          }))}
          onChange={(v) =>
            void updateGithubMeta(
              [repo.id],
              { category: v as Category },
              '云端分类已保存（独立于本地磁盘）',
            )
          }
        />
      </div>
      <div className="tag-editor row wrap">
        {repo.meta.tags.map((t) => (
          <button
            key={t}
            aria-label={'删除标签 ' + t}
            onClick={() => void updateGithubMeta([repo.id], { removeTags: [t] }, '已移除标签')}
          >
            #{t}
            <X />
          </button>
        ))}
        <input
          placeholder="添加标签，Enter 确认"
          aria-label="添加仓库标签"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add(tag)
            } else if (e.key === 'Backspace' && !tag && repo.meta.tags.length) {
              const last = repo.meta.tags[repo.meta.tags.length - 1]
              void updateGithubMeta([repo.id], { removeTags: [last] }, '已移除标签 #' + last)
            }
          }}
        />
      </div>
      {!!suggested.length && (
        <div className="suggest row wrap">
          <small>常用</small>
          {suggested.map((t) => (
            <button key={t.tag} title={t.tag} onClick={() => add(t.tag)}>
              + {t.tag}
            </button>
          ))}
        </div>
      )}
      <div className="note-block">
        <div className="row spread note-head">
          <strong>备注</strong>
          <small>{status || '⌘ Enter 保存'}</small>
        </div>
        <textarea
          aria-label="仓库备注"
          value={note}
          rows={2}
          onChange={(e) => {
            setNote(Array.from(e.target.value).slice(0, 4000).join(''))
            setStatus(Array.from(e.target.value).length > 4000 ? '最多 4000 字' : '')
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
              e.currentTarget.blur()
          }}
          placeholder="记录这个云端仓库的用途、状态或备忘…"
        />
      </div>
    </article>
  )
}

function GhSummary({ items, login, syncedAt }: { items: GithubRepoRecord[]; login: string; syncedAt: number }) {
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
        <h2>云端资产总览</h2>
        <small>
          {login ? `@${login} · ` : ''}
          {items.length} 个仓库
        </small>
        <div className="ratio" title={`已本地 ${localCount} / 仅云端 ${cloudOnly}`}>
          <i style={{ width: localPct + '%' }} />
        </div>
        <dl>
          {entries({
            总仓库数: items.length,
            自有仓库: own,
            Fork: forks,
            私有仓库: priv,
            公开仓库: pub,
            已归档: archived,
            已克隆本地: localCount,
            仅云端: cloudOnly,
            总远端体积: bytes(totalBytes),
            上次同步: syncedAt ? time(syncedAt) : '尚未同步',
          }).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </article>
      <article className="keys">
        <h3>浏览快捷键</h3>
        {entries({
          '预览 README': 'Space',
          切换仓库: '← ↑ ↓ →',
          设置星级: '0 – 5',
          搜索仓库: '⌘ F',
          全选当前列表: '⌘ A',
          切换检查器: '⌘ I',
          多选: '⌘ 点击',
          连续选择: '⇧ 点击',
        }).map(([label, key]) => (
          <div key={label} className="row spread">
            <span>{label}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
      </article>
      <article>
        <small>云端元数据独立保存在 github-cache.json，绝不混入本地磁盘统计。</small>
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
        setScopeErr(String(e))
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
      title={`永久删除远端仓库 ${repo.nameWithOwner}？`}
      close={onClose}
      locked={busy}
    >
      <div className="gh-delete-body">
        <div className="push-confirm-warn red gh-delete-danger">
          <AlertTriangle />
          <div>
            <strong>危险操作：永久删除 GitHub 云端仓库，不进入废纸篓且无法撤销！</strong>
            <p>
              将执行 <code>gh repo delete {repo.nameWithOwner} --yes</code>，远端提交历史、Issue、PR、Release
              等数据会被立即清空。<strong>本机硬盘上的项目代码文件完全不受影响。</strong>
            </p>
          </div>
        </div>

        {checking ? (
          <div className="row gh-scope-checking">
            <LoaderCircle className="spin" />
            <small className="muted">正在检测 gh CLI 的 delete_repo 权限…</small>
          </div>
        ) : scope === false ? (
          <div className="gh-scope-warn">
            <div className="row spread">
              <strong className="amber">当前 gh 凭证缺少 delete_repo 权限</strong>
              <button type="button" onClick={checkScope} disabled={checking || busy}>
                <RefreshCw />
                <span>重新检测权限</span>
              </button>
            </div>
            <p className="muted">
              {scopeErr ? `${scopeErr}。` : ''}请在终端执行以下命令授权后，再点击「重新检测权限」：
            </p>
            <div className="row gh-scope-cmd">
              <code className="grow">{refreshCmd}</code>
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard
                    .writeText(refreshCmd)
                    .then(() => notify({ text: '已复制授权命令' }))
                    .catch(fail)
                }
              >
                <Copy />
                <span>复制</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="gh-scope-ok row">
            <CheckCircle2 />
            <small>已检测到 delete_repo 删除权限</small>
          </div>
        )}

        <label className="gh-delete-input-wrap">
          <span className="gh-delete-label">
            请输入完整仓库名 <code>{repo.nameWithOwner}</code>（区分大小写）以确认删除：
          </span>
          <input
            type="text"
            autoFocus
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={repo.nameWithOwner}
            aria-label="输入完整仓库名以确认删除"
            disabled={busy}
          />
        </label>
      </div>
      <footer className="row end">
        <button disabled={busy} onClick={onClose}>
          取消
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
          <span>{busy ? '正在删除…' : '永久删除远端仓库'}</span>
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
                title="跳转到本地对应项目"
              >
                <FolderInput />
                <span>查看本地项目</span>
              </button>
            )}
            <div className="hero-open-row">
              <button onClick={() => api.openUrl(repo.url).catch(fail)} title="在浏览器打开 GitHub">
                <ExternalLink />
                浏览器
              </button>
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(repo.url)
                    .then(() => notify({ text: '已复制仓库链接' }))
                    .catch(fail)
                }
                title="复制 HTTPS 链接"
              >
                <Copy />
                复制链接
              </button>
            </div>
            <button className="peek" onClick={preview}>
              <Eye />
              <span>预览 README</span>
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
                <span>仓库详情</span>
              </span>
              <span className="drawer-summary">
                <small className="muted ellipsis">{repo.primaryLanguage || '未识别'}</small>
              </span>
            </summary>
            <div className="drawer-body">
              <dl className="origin-meta">
                <div>
                  <dt>主要语言</dt>
                  <dd>{repo.primaryLanguage || '未识别'}</dd>
                </div>
                {repo.topics.length > 0 && (
                  <div>
                    <dt>Topics</dt>
                    <dd>{repo.topics.join(' · ')}</dd>
                  </div>
                )}
                <div>
                  <dt>默认分支</dt>
                  <dd>
                    <code>{repo.defaultBranch || '—'}</code>
                  </dd>
                </div>
                {repo.isFork && repo.parentNwo && (
                  <div>
                    <dt>Parent</dt>
                    <dd>
                      <code>{repo.parentNwo}</code>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Star / Fork</dt>
                  <dd>
                    {repo.stargazerCount} / {repo.forkCount}
                  </dd>
                </div>
                <div>
                  <dt>远端体积</dt>
                  <dd>{bytes(repo.diskUsageBytes)}</dd>
                </div>
                <div>
                  <dt>创建时间</dt>
                  <dd>{repo.createdAt ? time(repo.createdAt) : '未知'}</dd>
                </div>
                <div>
                  <dt>最后推送</dt>
                  <dd>{repo.pushedAt ? time(repo.pushedAt) : '未知'}</dd>
                </div>
                <div>
                  <dt>HTTPS</dt>
                  <dd className="row gh-copy-row">
                    <code className="grow ellipsis" title={repo.url}>
                      {repo.url}
                    </code>
                    <button
                      className="icon"
                      aria-label="复制 HTTPS 地址"
                      onClick={() =>
                        navigator.clipboard
                          .writeText(repo.url)
                          .then(() => notify({ text: '已复制 HTTPS 地址' }))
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
                        aria-label="复制 SSH 地址"
                        onClick={() =>
                          navigator.clipboard
                            .writeText(repo.sshUrl)
                            .then(() => notify({ text: '已复制 SSH 地址' }))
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

      <footer className="inspector-dock" aria-label="云端仓库操作栏">
        <div className="dock-row">
          <Select
            className="dock-select"
            ariaLabel="Clone 目标分类"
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
                title: `Clone ${repo.nameWithOwner} 到本地？`,
                detail: `将执行 gh repo clone ${repo.nameWithOwner}，目标目录：\n${destPreview}\n\n若目标目录已存在，后端将拒绝覆盖。`,
                label: '确认 Clone',
                accept: () => cloneGithubRepo(repo, cloneCat),
              })
            }
          >
            <FolderInput />
            <span>Clone 到本地</span>
          </button>
        </div>
        <div className="dock-row">
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: repo.isArchived ? `取消归档 ${repo.nameWithOwner}？` : `归档 ${repo.nameWithOwner}？`,
                detail: repo.isArchived
                  ? '取消归档后，该仓库在 GitHub 上将恢复为可写状态（此操作可随时再归档）。'
                  : '归档后，该仓库在 GitHub 上将变为只读状态，不会删除代码或历史（此操作可随时取消归档）。',
                label: repo.isArchived ? '确认取消归档' : '确认归档',
                accept: () => setGithubArchived([repo.id], !repo.isArchived),
              })
            }
          >
            {repo.isArchived ? <ArchiveRestore /> : <Archive />}
            <span>{repo.isArchived ? '取消归档' : '归档'}</span>
          </button>
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: repo.isPrivate
                  ? `将 ${repo.nameWithOwner} 转为公开？`
                  : `将 ${repo.nameWithOwner} 转为私有？`,
                detail: repo.isPrivate
                  ? '警告：转为公开（Public）后，互联网上所有人都能看到该仓库的代码与提交历史。请确认不包含密钥、敏感配置或隐私数据！'
                  : '转为私有（Private）后，只有你和授权协作者可以访问。现有公开 Fork 仍可能保留在他人账号下，Star / Watcher 行为受 GitHub 规则影响。',
                label: repo.isPrivate ? '确认转为公开' : '确认转为私有',
                accept: () => setGithubVisibility(repo.id, !repo.isPrivate),
              })
            }
          >
            {repo.isPrivate ? <Unlock /> : <Lock />}
            <span>{repo.isPrivate ? '转为公开' : '转为私有'}</span>
          </button>
        </div>
        <div className="dock-row">
          <button
            className="grow dock-delete-gh"
            disabled={!!busy}
            onClick={() => setDeleteOpen(true)}
            title="永久删除 GitHub 云端仓库（需输入完整仓库名强确认，不影响本地代码）"
          >
            <Trash2 />
            <span>删除远端仓库…</span>
          </button>
        </div>
      </footer>
      {deleteOpen && (
        <GhDeleteDialog
          repo={repo}
          busy={busy === '正在删除云端仓库'}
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
    .filter((t) => t.tag.toLowerCase().includes(tag.trim().toLowerCase()))
    .slice(0, 4)

  function addTag(raw: string) {
    const val = raw.trim()
    if (!val) return
    if ([...val].length > 32) {
      notify({ text: '每个标签最多 32 字', bad: true })
      return
    }
    void updateGithubMeta(ids, { addTags: [val] }, `已为 ${ids.length} 个仓库添加标签 #${val}`, true)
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
                <h2>已选 {items.length} 个仓库</h2>
                <button className="link" onClick={onClear}>
                  取消全选
                </button>
              </div>
              <small>
                远端 {bytes(totalBytes)} · 本地占比 {localPct}
              </small>
            </div>
          </div>
          <div className="size-strip">
            <div className="size-cell">
              <small>数量</small>
              <strong>{items.length}</strong>
            </div>
            <div className="size-cell">
              <small>远端体积</small>
              <strong>{bytes(totalBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>已本地</small>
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
                  aria-label={'移出已选 ' + r.name}
                  title="从本次选择中移除"
                  onClick={() => onRemove(r.id)}
                >
                  <X />
                </button>
              </div>
            ))}
            {items.length > 6 && (
              <button className="link multi-more" onClick={() => setExpandedList((v) => !v)}>
                {expandedList ? '收起列表' : `展开其余 ${items.length - 6} 个仓库`}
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
                  title={`全部评为 ${n} 星`}
                  aria-label={`全部评为 ${n} 星`}
                  className={hoverStar && n <= hoverStar ? 'lit' : ''}
                  onMouseEnter={() => setHoverStar(n)}
                  onClick={() =>
                    void updateGithubMeta(ids, { rating: n }, `已将 ${ids.length} 个仓库评为 ${n} 星`, true)
                  }
                >
                  <Star fill={hoverStar && n <= hoverStar ? 'currentColor' : 'none'} />
                </button>
              ))}
              <button
                className="link multi-clear-star"
                onClick={() =>
                  void updateGithubMeta(ids, { rating: 0 }, `已清除 ${ids.length} 个仓库的评分`, true)
                }
              >
                清除
              </button>
            </div>
            <Select
              className="editor-cat"
              ariaLabel="批量修改分类"
              value=""
              displayLabel="批量改分类…"
              actionMode
              align="end"
              options={folders.map(([key, label]) => ({
                value: key,
                label,
                dotColor: colors[key],
              }))}
              onChange={(val) => {
                const category = val as Category
                void updateGithubMeta(
                  ids,
                  { category },
                  `已将 ${ids.length} 个仓库归类为 ${categories[category]}`,
                  true,
                )
              }}
            />
          </div>
          <div className="tag-editor row wrap">
            <input
              placeholder="批量追加标签，Enter 确认"
              aria-label="批量追加标签"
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
              <small>常用</small>
              {suggested.map((t) => (
                <button key={t.tag} title={t.tag} onClick={() => addTag(t.tag)}>
                  + {t.tag}
                </button>
              ))}
            </div>
          )}
          <div className="multi-quick-row">
            <button disabled={!!busy} onClick={() => analyzeGithub(items)}>
              <Sparkles />
              <span>AI 分析 ({items.length})</span>
            </button>
          </div>
        </article>
      </section>

      <footer className="inspector-dock" aria-label="批量云端操作栏">
        <div className="dock-row">
          <button
            className="primary grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: `批量归档 ${items.length} 个 GitHub 仓库？`,
                detail: '归档后这些仓库在 GitHub 上将变为只读状态，不删除任何代码，随时可取消归档。',
                label: '确认批量归档',
                accept: () => setGithubArchived(ids, true),
              })
            }
          >
            <Archive />
            <span>批量归档 ({items.length})</span>
          </button>
          <button
            className="grow"
            disabled={!!busy}
            onClick={() =>
              ask({
                title: `批量取消归档 ${items.length} 个仓库？`,
                detail: '取消归档后这些仓库将恢复可写状态。',
                label: '确认取消归档',
                accept: () => setGithubArchived(ids, false),
              })
            }
          >
            <ArchiveRestore />
            <span>批量取消归档</span>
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
        if (active) setReadme('__ERR__' + err)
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
    <Dialog wide title={'README 预览 · ' + repo.nameWithOwner} close={close}>
      <div className="gh-readme-body scroll">
        <div className="row spread readme-head">
          <div className="row wrap">
            <FileText />
            <GhBadges repo={repo} syncBadge={resolveLocalSyncBadge(repo, localById)} />
          </div>
          <div className="row quick-nav">
            <button className="icon" aria-label="打开 GitHub" onClick={() => api.openUrl(repo.url).catch(fail)}>
              <ExternalLink />
            </button>
            {total > 1 && (
              <>
                <button className="icon" title="上一个仓库 (←)" disabled={index <= 0} onClick={() => step(-1)}>
                  <ChevronLeft />
                </button>
                <small>
                  {index + 1} / {total}
                </small>
                <button
                  className="icon"
                  title="下一个仓库 (→)"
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
          <p className="muted">正在从 GitHub 拉取 README…</p>
        ) : readme.startsWith('__ERR__') ? (
          <p className="red">无法读取 README · {readme.slice(7)}</p>
        ) : readme ? (
          <MarkdownPreview text={readme} />
        ) : (
          <p className="muted">该仓库暂无 README 文件。</p>
        )}
      </div>
      <footer className="row spread">
        <small>只读预览（前 6,000 字符）· 复用本机 gh CLI</small>
        <small>← / → 切换仓库 · Space / Esc 关闭</small>
      </footer>
    </Dialog>
  )
}

export function GitHubView() {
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
        (t) => t,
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
        void updateGithubMeta([active.id], { rating: Number(e.key) }, '评分已保存')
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
  const syncing = busy === '同步 GitHub 仓库'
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
          <button className="icon" aria-label="切换左栏" title="切换左栏" onClick={() => setLeft(!left)}>
            <PanelLeft />
          </button>
          <div className="tool-title row" data-tauri-drag-region>
            <h2 data-tauri-drag-region className="ellipsis">
              GitHub 仓库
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
                ? '上次同步 · ' + time(githubInventory.syncedAt)
                : '复用本机 gh CLI 同步 GitHub 仓库'
            }
          >
            <RefreshCw className={syncing ? 'spin' : ''} />
            <span>同步</span>
          </button>
          <div className="search">
            <Search />
            <input
              type="search"
              ref={searchRef}
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="搜索仓库、描述、语言、Topics"
              aria-label="搜索 GitHub 仓库"
            />
            {query ? (
              <button
                aria-label="清空搜索"
                onClick={() => {
                  search('')
                  searchRef.current?.focus()
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>⌘F</kbd>
            )}
          </div>
          <span className="tool-divider" aria-hidden="true" />
          <div className="segments view-switch" role="group" aria-label="切换视图">
            <button title="卡片网格" aria-label="卡片网格" aria-pressed={!list} onClick={() => setList(false)}>
              <LayoutGrid />
            </button>
            <button title="紧凑列表" aria-label="紧凑列表" aria-pressed={list} onClick={() => setList(true)}>
              <List />
            </button>
          </div>
          <button
            className="icon"
            title="筛选"
            aria-label="筛选"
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
              ariaLabel="排序字段"
              title={'排序 · ' + ghSorting[sort]}
              align="end"
              options={entries(ghSorting).map(([k, v]) => ({ value: k, label: v }))}
              onChange={(v) => sortBy(v as GhSortKey)}
            />
            <button
              className="icon sort-dir"
              aria-label={sortDir === 'asc' ? '当前升序，点击切换降序' : '当前降序，点击切换升序'}
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            >
              {sortDir === 'asc' ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
            </button>
          </div>
          <span className="tool-divider" aria-hidden="true" />
          <button
            className="icon"
            disabled={!rows.length || !!busy}
            title={busy || 'AI 分析选中仓库或全部筛选结果'}
            onClick={() => analyzeGithub(chosen.length ? chosen : rows)}
          >
            {busy && busy.includes('AI') ? <LoaderCircle className="spin" /> : <Sparkles />}
          </button>
          <button
            className="icon"
            title="切换检查器 ⌘I"
            aria-label="切换右栏"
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
                  { value: '', label: '全部归属' },
                  { value: 'own', label: '自有' },
                  { value: 'fork', label: 'Fork' },
                ]
                const visibilityOpts = [
                  { value: '', label: '全部可见性' },
                  { value: 'private', label: '私有' },
                  { value: 'public', label: '公开' },
                ]
                const localOpts = [
                  { value: '', label: '全部状态' },
                  { value: 'cloned', label: '已克隆本地' },
                  { value: 'diff', label: '待推送 / 有差异' },
                  { value: 'cloud', label: '仅云端' },
                ]
                const archivedOpts = [
                  { value: '', label: '全部' },
                  { value: 'active', label: '未归档' },
                  { value: 'archived', label: '已归档' },
                ]
                const ageOpts = [
                  { value: '', label: '全部时间' },
                  { value: 'within_1m', label: '近 1 个月内' },
                  { value: 'gt_1m', label: '超过 1 个月' },
                  { value: 'gt_6m', label: '超过半年' },
                  { value: 'gt_1y', label: '超过 1 年' },
                  { value: 'gt_2y', label: '超过 2 年' },
                  { value: 'gt_3y', label: '3 年及以上' },
                ]
                const langOpts = [
                  { value: '', label: '全部语言' },
                  ...languages.map((l) => ({ value: l, label: l })),
                ]
                const tagOpts = [
                  { value: '', label: '全部标签' },
                  ...tagCounts.map((t) => ({ value: t.tag, label: '#' + t.tag })),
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
                      ariaLabel="归属"
                      value={filters.ownership}
                      displayLabel={labelOf(ownershipOpts, filters.ownership, '归属')}
                      options={ownershipOpts}
                      onChange={(v) => setFilters({ ...filters, ownership: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Lock />}
                      active={!!filters.visibility}
                      ariaLabel="可见性"
                      value={filters.visibility}
                      displayLabel={labelOf(visibilityOpts, filters.visibility, '可见性')}
                      options={visibilityOpts}
                      onChange={(v) => setFilters({ ...filters, visibility: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<HardDrive />}
                      active={!!filters.local}
                      ariaLabel="本地状态"
                      value={filters.local}
                      displayLabel={labelOf(localOpts, filters.local, '本地状态')}
                      options={localOpts}
                      onChange={(v) => setFilters({ ...filters, local: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Archive />}
                      active={!!filters.archived}
                      ariaLabel="归档状态"
                      value={filters.archived}
                      displayLabel={labelOf(archivedOpts, filters.archived, '归档状态')}
                      options={archivedOpts}
                      onChange={(v) => setFilters({ ...filters, archived: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Clock3 />}
                      active={!!filters.age}
                      ariaLabel="最后推送"
                      value={filters.age}
                      displayLabel={labelOf(ageOpts, filters.age, '最后推送')}
                      options={ageOpts}
                      onChange={(v) => setFilters({ ...filters, age: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Code2 />}
                      active={!!filters.language}
                      ariaLabel="主要语言"
                      value={filters.language}
                      displayLabel={labelOf(langOpts, filters.language, '语言')}
                      options={langOpts}
                      onChange={(v) => setFilters({ ...filters, language: v })}
                    />
                    <Select
                      variant="pill"
                      prefix={<Tag />}
                      active={!!filters.tag}
                      ariaLabel="标签"
                      value={filters.tag}
                      displayLabel={labelOf(tagOpts, filters.tag, '标签')}
                      options={tagOpts}
                      onChange={(v) => setFilters({ ...filters, tag: v })}
                    />
                  </>
                )
              })()}
              <div role="group" aria-label="星级评分" className="filter-pill rating-filter" data-active={!!filters.rating}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const isSel = filters.rating === String(n)
                  return (
                    <button
                      key={n}
                      aria-label={'至少 ' + n + ' 星'}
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
                  重置筛选
                </button>
              )}
            </div>
          </div>
        )}

        {unsynced ? (
          <div className="empty gh-empty">
            <div className="gh-empty-card">
              <Cloud size={36} />
              <h3>同步你的 GitHub 云端仓库</h3>
              <p>
                直接复用本机已登录的 <code>gh</code> CLI（无需配置 Token），统一盘点云端仓库并与本地项目建立双向联动。
              </p>
              <button className="primary" disabled={!!busy} onClick={syncGithub}>
                <RefreshCw className={syncing ? 'spin' : ''} />
                <span>{syncing ? '正在同步…' : '立即同步 GitHub'}</span>
              </button>
              {notice?.bad && /gh auth login|未登录|未检测到 gh/i.test(notice.text) && (
                <p className="gh-auth-hint">
                  请先在终端运行 <code>gh auth login</code> 完成登录，再点击上方同步按钮。
                </p>
              )}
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
                  <h3>没有匹配的 GitHub 仓库</h3>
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
                        aria-label={allPicked ? '取消全选' : '全选当前列表'}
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
                      {colSort('仓库名 / 用途', 'name')}
                      <span>状态与标签</span>
                      <span>语言</span>
                      {colSort('远端体积', 'size', true)}
                      {colSort('最后推送', 'pushed', true)}
                      {colSort('Star / 评分', 'stars', true)}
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
                      ? r.meta.tags.map((t) => '#' + t)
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
                              aria-label={'选择 ' + r.name}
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
                                  {r.meta.tags.map((t) => '#' + t).join(' ')}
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
                                aria-label={'选择 ' + r.name}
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
                                    title={r.parentNwo ? `源自 ${r.parentNwo}` : 'Fork'}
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
                                    <span className="muted" title="已归档">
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
                                  title="预览 README (Space)"
                                  aria-label="预览 README"
                                  onClick={() => {
                                    single(r)
                                    setPeek(r.id)
                                  }}
                                >
                                  <Eye />
                                </button>
                                <button
                                  title="AI 分析"
                                  aria-label="AI 分析"
                                  disabled={!!busy}
                                  onClick={() => analyzeGithub([r])}
                                >
                                  <Sparkles />
                                </button>
                                <button
                                  title="浏览器打开"
                                  aria-label="浏览器打开"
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
                                  {r.isPrivate ? '私有' : '公开'}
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
                                      <span className="gh-tag-local">已本地</span>
                                    ))}
                                  {r.isArchived && <span className="gh-tag-archived">已归档</span>}
                                  {r.ai?.category && (
                                    <span className="gh-tag-cat">{categories[r.ai.category]}</span>
                                  )}
                                  {cardTags.slice(0, 2).map((t, i) => (
                                    <span
                                      className={'ellipsis ' + (t.startsWith('#') ? 'user-tag' : '')}
                                      key={i}
                                    >
                                      {t}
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
                  {chosen.length ? `已选 ${chosen.length} 项` : `共 ${rows.length} 个云端仓库`}
                </span>
                <span>·</span>
                <span>远端 {bytes(sum(chosen.length ? chosen : rows, (r) => r.diskUsageBytes))}</span>
                <span>·</span>
                <span className="green">
                  已本地 {(chosen.length ? chosen : rows).filter((r) => r.localProjectIds.length > 0).length}
                </span>
                {(() => {
                  const diffCount = (chosen.length ? chosen : rows).filter(
                    (r) => resolveLocalSyncBadge(r, localById)?.hasDiff,
                  ).length
                  return diffCount > 0 ? (
                    <>
                      <span>·</span>
                      <span className="amber">有差异 {diffCount}</span>
                    </>
                  ) : null
                })()}
              </span>
              <div className="row foot-right">
                <AiFootStatus scope="github" />
                {!list && <ZoomControl zoom={zoom} setZoom={setZoom} />}
                {list && <span className="foot-hint">Space 预览 README · 0–5 评分 · ⌘A 全选</span>}
              </div>
            </div>
          </>
        )}

        {chosen.length >= 2 && (
          <div className="batch-bar row small">
            <strong>{chosen.length} 项</strong>
            <button disabled={!!busy} onClick={() => analyzeGithub(chosen)}>
              <Sparkles />
              <span>分析</span>
            </button>
            <Select
              variant="ghost"
              prefix={<FolderInput />}
              displayLabel="分类"
              ariaLabel="批量改分类"
              title="批量改分类"
              value=""
              actionMode
              options={folders.map(([key, label]) => ({
                value: key,
                label,
                dotColor: colors[key],
              }))}
              onChange={(val) => {
                const category = val as Category
                void updateGithubMeta(
                  chosen.map((r) => r.id),
                  { category },
                  `已更新 ${chosen.length} 个仓库的分类`,
                  true,
                )
              }}
            />
            <button onClick={() => setAddingTag(true)}>
              <Tag />
              <span>标签</span>
            </button>
            <button
              disabled={!!busy}
              onClick={() =>
                ask({
                  title: `批量归档 ${chosen.length} 个 GitHub 仓库？`,
                  detail: '归档后这些仓库在 GitHub 上将变为只读状态，随时可取消归档。',
                  label: '确认批量归档',
                  accept: () =>
                    setGithubArchived(
                      chosen.map((r) => r.id),
                      true,
                    ),
                })
              }
            >
              <Archive />
              <span>批量归档</span>
            </button>
            <button title="取消选择" onClick={clear}>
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
            label="调整右侧检查器宽度"
          />
          <aside className="attributes">
            <div className="row spread" data-tauri-drag-region>
              <h3 data-tauri-drag-region>
                {chosen.length >= 2 ? `已选 ${chosen.length} 项` : active ? '仓库属性' : '云端资产总览'}
              </h3>
              <button className="icon" title="收起检查器" onClick={() => setRight(false)}>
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
        <Dialog title={`为 ${chosen.length} 个仓库追加标签`} close={() => setAddingTag(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const addTags = batchTag
                .split(/[,，]/)
                .map((t) => t.trim())
                .filter(Boolean)
              if (addTags.length) {
                void updateGithubMeta(
                  chosen.map((r) => r.id),
                  { addTags },
                  '标签已保存',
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
                placeholder="多个标签用逗号分隔"
                value={batchTag}
                onChange={(e) => setBatchTag(e.target.value)}
              />
            </div>
            <footer className="row end">
              <button className="primary" disabled={!batchTag.trim()}>
                添加标签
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
