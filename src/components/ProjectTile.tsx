import type { CSSProperties, MouseEvent, DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Atom,
  Triangle,
  Zap,
  Hexagon,
  Braces,
  Coffee,
  Workflow,
  Wind,
  Settings2,
  Hammer,
  FolderCode,
  ShieldAlert,
  Layers3,
  Eye,
  Sparkles,
  FolderSearch,
  Star,
  StickyNote,
  GitCommitHorizontal,
} from 'lucide-react'
import type { ProjectRecord } from '../types'
import { api } from '../lib/api'
import { isWindows } from '../lib/platform'
import { ago, bytes, risks, shortPath } from '../lib/format'
import { purposeInfo } from '../lib/library'
import { useWorkspace } from '../lib/workspace'
import { Classification, OriginBadge } from './Common'

const stacks = [
  ['Next', Triangle, '#647385'],
  ['React', Atom, '#258cb1'],
  ['Vite', Zap, '#8263c5'],
  ['TypeScript', Braces, '#4078bd'],
  ['Node', Hexagon, '#398965'],
  ['Java', Coffee, '#c36b42'],
  ['Python', Workflow, '#a48327'],
  ['Go', Wind, '#198d96'],
  ['Rust', Settings2, '#bb6751'],
  ['Xcode', Hammer, '#4875b6'],
  ['Unknown', FolderCode, '#637d8b'],
] as const
export function stack(p: ProjectRecord) {
  const [name, Icon, color] = stacks.find(([s]) => p.stacks.includes(s)) ?? stacks[stacks.length - 1]
  return { name: name === 'Unknown' ? p.stacks[0] || 'Unknown' : name, Icon, color }
}
type Props = {
  p: ProjectRecord
  selected: boolean
  current: boolean
  list: boolean
  duplicate: boolean
  choose: (e: MouseEvent, multi?: boolean) => void
  drag: (e: DragEvent) => void
  preview: () => void
  context: (e: MouseEvent) => void
}
export function ProjectTile({
  p,
  selected,
  current,
  list,
  duplicate,
  choose,
  drag,
  preview,
  context,
}: Props) {
  const { t } = useTranslation()
  const { queue, analyze, fail, busy } = useWorkspace()
  const { Icon, name, color } = stack(p)
  const git = p.git
  const state = !git.isRepo
    ? 'muted'
    : git.hasTimeoutOrError || git.aheadCount
      ? 'red'
      : git.dirtyCount + git.untrackedCount || !git.hasUpstream
        ? 'amber'
        : 'green'
  const badges = (
    <span className="signals">
      {p.meta.rating > 0 && (
        <span className="amber">
          <Star fill="currentColor" />
          {p.meta.rating}
        </span>
      )}
      {queue.some((a) => a.projectId === p.id) && <Layers3 aria-label={t('projects:tile.queued')} />}
      {!!p.riskFlags.length && (
        <span className={p.riskFlags.some((flag) => risks[flag][1] === 'red') ? 'red' : 'amber'}>
          <ShieldAlert />
          {p.riskFlags.length}
        </span>
      )}
      <i
        className={state}
        title={
          git.isRepo
            ? t('projects:tile.gitTooltip', {
                branch: git.branch,
                ahead: git.aheadCount,
                dirty: git.dirtyCount + git.untrackedCount,
              })
            : t('projects:tile.noGit')
        }
      />
    </span>
  )
  const check = (
    <input
      type="checkbox"
      aria-label={t('projects:tile.select', { name: p.name })}
      checked={selected}
      readOnly
      onClick={(e) => {
        e.stopPropagation()
        choose(e, true)
        e.currentTarget.blur()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  )
  const info = purposeInfo(p)
  const desc = info.text
  const userTags = p.meta.tags.map((tag) => '#' + tag)
  const secondaryStacks = p.stacks.filter((s) => s !== name && s !== 'Unknown')
  const cardTags = userTags.length ? userTags : secondaryStacks.slice(0, 2)
  const total = bytes(p.totalBytes),
    free = bytes(p.artifactBytes)
  const SourceIcon =
    info.source === 'note'
      ? StickyNote
      : info.source === 'ai'
        ? Sparkles
        : info.source === 'git'
          ? GitCommitHorizontal
          : null
  return (
    <article
      role="option"
      tabIndex={current ? 0 : -1}
      aria-label={p.name}
      aria-selected={selected}
      data-current={current}
      data-project={p.id}
      className={list ? 'asset asset-line' : 'asset asset-card'}
      style={{ '--stack': color } as CSSProperties}
      draggable
      onDragStart={drag}
      onClick={(e) => choose(e)}
      onDoubleClick={preview}
      onContextMenu={context}
    >
      {list ? (
        <>
          {check}
          <div className="line-name">
            <div className="line-title">
              <strong className="ellipsis" title={p.path}>
                {p.name}
              </strong>
              <OriginBadge p={p} />
            </div>
            <small className="ellipsis" title={desc}>
              {desc}
            </small>
            <span className="line-path ellipsis" title={p.path}>
              {shortPath(p.path)}
            </span>
          </div>
          <div className="line-tags">
            <Classification p={p} />
            <small className="ellipsis" title={p.meta.tags.join(' · ')}>
              {p.meta.tags.map((tag) => '#' + tag).join(' ')}
            </small>
          </div>
          <span className="ellipsis" title={p.stacks.join(' · ')}>
            {name}
          </span>
          <span>{total}</span>
          <span className={p.artifactBytes > 0 ? 'green' : 'muted'}>
            {p.artifactBytes > 0 ? free : '—'}
          </span>
          <span>{ago(p.sourceLastModified)}</span>
          {badges}
        </>
      ) : (
        <>
          <div className="preview-art">
            {check}
            <Icon className="emblem" />
            <div className="tech-wrap">
              <strong className="tech">
                <Icon />
                {name}
              </strong>
              <OriginBadge p={p} />
            </div>
            {badges}
            <div
              className="quick-actions"
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <button title={t('projects:tile.quickPreview')} onClick={preview}>
                <Eye />
              </button>
              <button title={t('projects:tile.aiAnalyze')} disabled={!!busy} onClick={() => analyze([p])}>
                <Sparkles />
              </button>
              <button
                title={t(isWindows ? 'projects:tile.explorer' : 'projects:tile.finder')}
                onClick={() => api.reveal(p.path).catch(fail)}
              >
                <FolderSearch />
              </button>
            </div>
          </div>
          <div className="asset-info">
            <div className="row">
              <strong title={p.name} className="grow ellipsis">
                {p.name}
              </strong>
              <Classification p={p} />
            </div>
            {!duplicate && (
              <span className="card-path ellipsis" title={p.path}>
                {shortPath(p.path)}
              </span>
            )}
            <p className={'desc ' + info.source} title={desc}>
              {SourceIcon && <SourceIcon className="desc-icon" aria-hidden="true" />}
              {desc}
            </p>
            {!!cardTags.length && (
              <div className="asset-tags" title={cardTags.join(' · ')}>
                {cardTags.slice(0, 3).map((tag, i) => (
                  <span className={'ellipsis ' + (tag.startsWith('#') ? 'user-tag' : '')} key={i}>
                    {tag}
                  </span>
                ))}
                {cardTags.length > 3 && <small>+{cardTags.length - 3}</small>}
              </div>
            )}
            {duplicate && (
              <div className="comparison-meta">
                <code>{p.path}</code>
                <span>
                  {git.branch || t('projects:tile.noGitBranch')} ·{' '}
                  {t('projects:tile.uncommitted', { count: git.dirtyCount + git.untrackedCount })} ·{' '}
                  {t('projects:tile.unpushed', { count: git.aheadCount })}
                </span>
                <span>{p.sensitiveFiles.join(' · ') || t('projects:tile.noSensitive')}</span>
                {p.ai?.summary && p.meta.note && <p>{p.ai.summary}</p>}
              </div>
            )}
            <div
              className="ratio"
              title={t('projects:tile.sourceRatio', {
                source: bytes(p.sourceBytes),
                artifacts: free,
              })}
            >
              <i style={{ width: (100 * p.sourceBytes) / (p.totalBytes || 1) + '%' }} />
            </div>
            <div className="asset-size">
              <span className="total-num">{total}</span>
              {p.artifactBytes > 0 && (
                <span className="green">{t('projects:tile.reclaimable', { size: free })}</span>
              )}
              <small>{ago(p.sourceLastModified)}</small>
            </div>
          </div>
        </>
      )}
    </article>
  )
}
