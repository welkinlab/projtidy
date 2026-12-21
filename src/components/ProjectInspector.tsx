import { useState, useEffect, useRef, type CSSProperties } from 'react'
import {
  AppWindow,
  BrushCleaning,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderInput,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitFork,
  Info,
  ShieldAlert,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import type { Category, ProjectRecord, Provider, RepoOrigin } from '../types'
import { stack } from './ProjectTile'
import { folders } from '../lib/library'
import { api } from '../lib/api'
import {
  ago,
  bytes,
  categories,
  entries,
  ideLinkStatus,
  origins,
  plan,
  providers,
  recommendations,
  sum,
  time,
} from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { OriginBadge, RiskTags } from './Common'

export function Summary({ items, title }: { items: ProjectRecord[]; title: string }) {
  const total = sum(items, (p) => p.totalBytes),
    artifact = sum(items, (p) => p.artifactBytes)
  return (
    <section className="inspector scroll">
      <article className="folder-summary">
        <FolderOpen />
        <h2>{title}</h2>
        <small>{items.length} 个项目</small>
        <div className="ratio">
          <i style={{ width: ((total - artifact) * 100) / (total || 1) + '%' }} />
        </div>
        <dl>
          {entries({
            总大小: bytes(total),
            源码: bytes(total - artifact),
            可释放: bytes(artifact),
            已标星: items.filter((p) => p.meta.rating).length,
            风险项目: items.filter((p) => p.riskFlags.length).length,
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
          快速预览: 'Space',
          切换项目: '← ↑ ↓ →',
          设置星级: '0 – 5',
          搜索项目: '⌘ F',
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
        <small>拖到左侧分类或标签即可整理，不会移动文件。</small>
      </article>
    </section>
  )
}

export function MetaEditor({ p }: { p: ProjectRecord }) {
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
      (t) => !p.meta.tags.includes(t.tag) && t.tag.toLowerCase().includes(tag.trim().toLowerCase()),
    )
    .slice(0, 4)
  function add(t: string) {
    const val = t.trim()
    if (!val) return
    if ([...val].length > 32 || p.meta.tags.length >= 30) {
      notify({ text: '每个项目最多 30 个标签，每个标签最多 32 字', bad: true })
      return
    }
    void edit([p.id], { addTags: [val] }, '标签已保存')
    setTag('')
  }
  function commit() {
    if (note === saved.current) return
    if ([...note].length > 4000) {
      setStatus('备注最多 4000 个字符')
      return
    }
    setStatus('正在保存…')
    edit([p.id], { note }, '备注已保存').then(
      () => setStatus('已保存'),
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
                title={n === p.meta.rating ? '清除评分' : n + ' 星'}
                aria-label={n + ' 星'}
                aria-pressed={p.meta.rating >= n}
                className={lit ? 'lit' : ''}
                onMouseEnter={() => setHoverStar(n)}
                onClick={() => edit([p.id], { rating: n === p.meta.rating ? 0 : n }, '评分已保存')}
              >
                <Star fill={lit ? 'currentColor' : 'none'} />
              </button>
            )
          })}
        </div>
        <select
          className="editor-cat"
          aria-label="手动分类"
          value={p.ai?.category || ''}
          onChange={(e) =>
            edit([p.id], { category: e.target.value as Category }, '分类已保存，未移动文件')
          }
        >
          <option value="" disabled>
            未分类
          </option>
          {folders.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="tag-editor row wrap">
        {p.meta.tags.map((t) => (
          <button
            key={t}
            aria-label={'删除标签 ' + t}
            onClick={() => edit([p.id], { removeTags: [t] }, '已移除标签')}
          >
            #{t}
            <X />
          </button>
        ))}
        <input
          placeholder="添加标签，Enter 确认"
          aria-label="添加标签"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add(tag)
            } else if (e.key === 'Backspace' && !tag && p.meta.tags.length) {
              const last = p.meta.tags[p.meta.tags.length - 1]
              void edit([p.id], { removeTags: [last] }, '已移除标签 #' + last)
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
          aria-label="项目备注"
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
          placeholder="记一句这个项目的背景、客户或用途…"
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
  const { ides, notify, fail, analyze, busy, enqueue, edit } = useWorkspace()
  const [chosen, setChosen] = useState<string[]>([])
  const [destination, setDestination] = useState<Category>('archive')
  const [cleanFirst, setClean] = useState(false)
  const { ai, git, artifacts } = p
  const ideLinks = p.ideLinks ?? []
  const { Icon, name, color } = stack(p)
  const selected = artifacts.filter((a) => chosen.includes(a.path))
  const paths = selected.map((a) => a.path)
  const selectedBytes = sum(selected, (a) => a.bytes)
  const cleanTargetPaths = paths.length ? paths : artifacts.map((a) => a.path)
  const cleanTargetBytes = paths.length ? selectedBytes : p.artifactBytes
  const aiSource = ai
    ? (providers[ai.provider as Provider] ??
      ({ manual: '手动', import: '导入' }[ai.provider] || ai.provider))
    : ''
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
    { value: 'auto', label: '自动' },
    { value: 'own', label: '我的' },
    { value: 'fork', label: 'Fork' },
    { value: 'third_party', label: '外部' },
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
              title="复制路径"
              aria-label="复制项目路径"
              onClick={() =>
                navigator.clipboard
                  .writeText(p.path)
                  .then(() => notify({ text: '已复制项目路径' }))
                  .catch(fail)
              }
            >
              <Copy />
            </button>
          </div>
          <div className="hero-actions">
            <div className="hero-open-row">
              <button onClick={() => api.reveal(p.path).catch(fail)} title="在 Finder 中显示">
                <FolderSearch />
                Finder
              </button>
              <button onClick={() => api.terminal(p.path).catch(fail)} title="在终端打开">
                <Terminal />
                终端
              </button>
              <select
                aria-label="IDE 打开"
                disabled={!ides.length}
                value=""
                onChange={(e) => api.ide(p.path, e.target.value).catch(fail)}
              >
                <option value="" disabled>
                  {ides.length ? 'IDE' : '无 IDE'}
                </option>
                {ides.map((i) => (
                  <option key={i.name} value={i.name}>
                    {i.name}
                  </option>
                ))}
              </select>
            </div>
            {!quick && (
              <button className="peek" onClick={preview}>
                <Eye />
                <span>快速预览 README</span>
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
                <small>仅检测文件名，未读取内容</small>
              </div>
            )}
          </article>
        )}

        <article className="inspector-ai">
          <div className="row spread ai-head">
            <div className="row ai-title-wrap">
              <h3>
                <Sparkles />
                AI 评估
              </h3>
              {ai && (
                <span className="ai-meta-pill" title={`来源：${aiSource}`}>
                  {aiSource} · {Math.round(ai.confidence * 100)}%
                </span>
              )}
            </div>
            {!quick && (
              <button
                className="ai-analyze-btn"
                disabled={!!busy}
                onClick={() => analyze([p])}
                title={ai ? '重新运行 AI 分析' : '使用脱敏摘要生成用途和建议'}
              >
                <Sparkles />
                {ai ? '重新分析' : '分析'}
              </button>
            )}
          </div>
          {ai ? (
            <div className="ai-body">
              <p className="ai-summary">{ai.summary || '尚无用途摘要'}</p>
              <p className="ai-advice">
                建议{recommendations[ai.recommendedAction]}
                {ai.reason ? ' · ' + ai.reason : ''}
              </p>
            </div>
          ) : (
            <p className="muted ai-empty">尚未生成用途摘要，点击右上角「分析」获取整理建议。</p>
          )}
        </article>

        {/* Layer 3: High-frequency Curation (MetaEditor) */}
        <MetaEditor p={p} />

        {/* Layer 4: Storage & Cleanable Artifacts */}
        <article className="inspector-storage">
          <div className="size-strip">
            <div className="size-cell">
              <small>总大小</small>
              <strong>{bytes(p.totalBytes)}</strong>
            </div>
            <div className="size-cell">
              <small>源码</small>
              <strong>{bytes(Math.max(0, p.totalBytes - p.artifactBytes))}</strong>
            </div>
            <div className="size-cell">
              <small>可释放</small>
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
                    可清理产物 ({artifacts.length})
                    {paths.length > 0 && (
                      <span className="artifact-picked"> · 已选 {bytes(selectedBytes)}</span>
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
                    {paths.length === artifacts.length ? '取消全选' : '全选'}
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
              <small className="muted storage-empty">未检测到可清理构建产物</small>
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
                <span>仓库与 Git</span>
              </span>
              <span className="drawer-summary">
                <span className={'drawer-pill origin-' + originTone}>{origins[p.repoOrigin]}</span>
                {git.isRepo && git.branch && (
                  <span className="drawer-pill mono ellipsis" title={git.branch}>
                    {git.branch}
                  </span>
                )}
                {git.aheadCount > 0 ? (
                  <span className="drawer-pill red">未推送 {git.aheadCount}</span>
                ) : git.dirtyCount > 0 ? (
                  <span className="drawer-pill amber">改动 {git.dirtyCount}</span>
                ) : (
                  git.isRepo &&
                  !git.hasUpstream && <span className="drawer-pill amber">无上游</span>
                )}
              </span>
            </summary>
            <div className="drawer-body">
              <div className="segments" role="group" aria-label="仓库归属设置">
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
                        next ? '已标记为' + origins[next] : '已恢复自动识别',
                      )
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <dl className="origin-meta">
                <div>
                  <dt>识别依据</dt>
                  <dd>{p.originReason || '待扫描识别'}</dd>
                </div>
                {git.remoteOwner && (
                  <div>
                    <dt>远程归属</dt>
                    <dd>
                      <code>{git.remoteOwner}</code>
                    </dd>
                  </div>
                )}
                {git.isRepo && (
                  <div>
                    <dt>远程地址</dt>
                    <dd>
                      <code title={git.remoteUrl || ''}>{git.remoteUrl || '无远程地址'}</code>
                    </dd>
                  </div>
                )}
                {upstreamDisplay && (
                  <div>
                    <dt>上游仓库</dt>
                    <dd>
                      <code title={upstreamDisplay}>{git.githubParent || upstreamDisplay}</code>
                    </dd>
                  </div>
                )}
                {git.isRepo && (
                  <div>
                    <dt>分支状态</dt>
                    <dd className={hasGitAlert ? 'amber' : undefined}>
                      {git.branch || '未知分支'} · {git.hasUpstream ? '已关联上游' : '无上游分支'}
                    </dd>
                  </div>
                )}
              </dl>
              {git.isRepo ? (
                <>
                  <div className="git-stats">
                    {entries({
                      领先: git.aheadCount,
                      落后: git.behindCount,
                      改动: git.dirtyCount,
                      未跟踪: git.untrackedCount,
                      储藏: git.stashCount,
                    }).map(([k, v]) => (
                      <div key={k}>
                        <strong
                          className={
                            k === '领先' && v > 0
                              ? 'red'
                              : (k === '改动' || k === '未跟踪') && v > 0
                                ? 'amber'
                                : undefined
                          }
                        >
                          {v}
                        </strong>
                        <small>{k}</small>
                      </div>
                    ))}
                  </div>
                  <div className="drawer-commits">
                    <div className="row spread">
                      <small className="drawer-subhead">最近提交</small>
                      <small>{git.lastCommitAt ? time(git.lastCommitAt) : '无'}</small>
                    </div>
                    {git.recentCommitSubjects.length ? (
                      <ul>
                        {git.recentCommitSubjects.slice(0, 8).map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    ) : (
                      <small className="muted">无提交记录</small>
                    )}
                  </div>
                </>
              ) : (
                <small className="muted">未发现 Git 仓库</small>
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
                  <span>关联 IDE</span>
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
                    <small className="muted">无</small>
                  )}
                  {hasActiveAgent && <span className="drawer-dot red" title="存在活跃 Agent 会话" />}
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
                              <span className="tag red">{link.activeAgents} 个活跃 Agent</span>
                            ) : link.cleanable ? (
                              <span className="tag green">可安全清理</span>
                            ) : (
                              <span className="tag amber">运行中</span>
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
                  <small className="muted">未检测到 IDE 最近项目关联</small>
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
                <span>更多属性</span>
              </span>
              <span className="drawer-summary">
                <small className="muted ellipsis">修改于 {ago(p.sourceLastModified)}</small>
              </span>
            </summary>
            <div className="drawer-body">
              <dl className="origin-meta">
                <div>
                  <dt>源码修改</dt>
                  <dd>{time(p.sourceLastModified)}</dd>
                </div>
                <div>
                  <dt>来源目录</dt>
                  <dd>{p.rootLabel}</dd>
                </div>
                <div>
                  <dt>完整技术栈</dt>
                  <dd>{p.stacks.join(' · ') || '未识别'}</dd>
                </div>
                <div>
                  <dt>项目路径</dt>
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
        <footer className="inspector-dock" aria-label="快捷处置栏">
          <div className="dock-row">
            <select
              className="dock-select"
              aria-label="移动分类"
              value={destination}
              onChange={(e) => setDestination(e.target.value as Category)}
            >
              {entries(categories)
                .filter(([k]) => !['none', 'cleanup'].includes(k))
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            {paths.length > 0 && (
              <label className="dock-clean-opt" title="移动前先清理已选构建产物">
                <input
                  type="checkbox"
                  checked={cleanFirst}
                  onChange={(e) => setClean(e.target.checked)}
                />
                <span>先清产物</span>
              </label>
            )}
            <button
              className="primary grow dock-move"
              title="加入移动队列（需预演与确认后执行）"
              onClick={() =>
                enqueue([
                  plan(p, 'move_project', destination, cleanFirst && paths.length ? paths : []),
                ])
              }
            >
              <FolderInput />
              <span>加入移动队列</span>
            </button>
          </div>
          <div className="dock-row">
            <button
              className="grow dock-clean"
              disabled={!artifacts.length}
              title={
                !artifacts.length
                  ? '没有可清理产物'
                  : paths.length
                    ? `将已选 ${paths.length} 项产物加入瘦身队列（预计释放 ${bytes(cleanTargetBytes)}）`
                    : `将全部 ${artifacts.length} 项产物加入瘦身队列（预计释放 ${bytes(cleanTargetBytes)}）`
              }
              onClick={() => enqueue([plan(p, 'clean_artifacts', null, cleanTargetPaths)])}
            >
              <BrushCleaning />
              <span>{artifacts.length ? `瘦身 · ${bytes(cleanTargetBytes)}` : '瘦身'}</span>
            </button>
            <button
              className="dock-trash"
              title="移入废纸篓队列（需预演与确认后执行）"
              onClick={() => enqueue([plan(p, 'trash_project')])}
            >
              <Trash2 />
              <span>移废纸篓</span>
            </button>
            <button
              className="dock-ignore"
              title="忽略此项目"
              aria-label="忽略此项目"
              onClick={() => enqueue([plan(p, 'ignore')])}
            >
              <EyeOff />
            </button>
          </div>
        </footer>
      )}
    </>
  )
}
