import { useState, type DragEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDownToLine,
  Boxes,
  ChartPie,
  ChevronDown,
  Clock3,
  Cloud,
  Copy,
  Folder,
  FolderClosed,
  GitBranch,
  GitFork,
  Globe,
  HardDrive,
  Hash,
  History,
  Inbox,
  KeyRound,
  Layers3,
  Monitor,
  Moon,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Sun,
  UserCheck,
} from 'lucide-react'
import { useWorkspace } from '../lib/workspace'
import { translate } from '../i18n'
import { byGroup, colors, entries } from '../lib/format'
import {
  ageBuckets,
  folders,
  inAgeBucket,
  inFolder,
  inSizeBucket,
  mime,
  originFolders,
  sizeBuckets,
  smartOptions,
  titleOf,
} from '../lib/library'
import type { MetaPatch, Target, View } from '../types'

function Branch({ name, children }: { name: string; children: ReactNode }) {
  const [opened, setOpen] = useState(true)
  return (
    <section>
      <button className="branch" aria-expanded={opened} onClick={() => setOpen(!opened)}>
        <ChevronDown />
        {name}
      </button>
      {opened && children}
    </section>
  )
}
const smartIcons = {
  heavy: ArrowDownToLine,
  stale: Clock3,
  private: KeyRound,
  noGit: GitBranch,
  star: Star,
}
const originIcons = {
  own: UserCheck,
  fork: GitFork,
  third_party: Globe,
  unknown: Globe,
}
export function Sidebar() {
  const { t } = useTranslation()
  const {
    view,
    target,
    go,
    edit,
    theme,
    setTheme,
    projects,
    duplicates,
    flagged,
    githubInventory,
    scan,
    busy,
    progress,
    queue,
    setModal,
    config,
    dirty,
    tagCounts,
  } = useWorkspace()
  const [over, setOver] = useState('')
  const roots = byGroup(projects, (p) => p.rootLabel)
  function drop(e: DragEvent, targetNext: Target) {
    e.preventDefault()
    setOver('')
    if (!e.dataTransfer.types.includes(mime) || busy) return
    let ids: unknown
    try {
      ids = JSON.parse(e.dataTransfer.getData(mime))
    } catch {
      return
    }
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => projects.some((p) => p.id === id)))
      return
    const patch: MetaPatch = targetNext.category ? { category: targetNext.category } : { addTags: [targetNext.tag!] }
    const label = titleOf(targetNext)
    void edit(
      ids,
      patch,
      targetNext.category
        ? t('common:sidebar.dropCategory', { count: ids.length, label })
        : t('common:sidebar.dropTag', { count: ids.length, label }),
      true,
    )
  }
  function item(icon: ReactNode, targetNext: Target = {}, count?: number, section: View = 'projects') {
    const label = section === 'overview' ? t('common:views.overview') : titleOf(targetNext)
    const hit =
      view === section &&
      ['category', 'origin', 'age', 'size', 'tag', 'root', 'preset', 'tab', 'smart'].every(
        (k) => target[k as keyof Target] === targetNext[k as keyof Target],
      )
    const accept = !!(targetNext.category || targetNext.tag)
    const tooltip =
      targetNext.smart === 'heavy'
        ? t('common:sidebar.smartHeavyTooltip', { label })
        : label
    const title = accept
      ? t(targetNext.tag ? 'common:sidebar.dropHintTag' : 'common:sidebar.dropHintCategory', { label })
      : tooltip
    return (
      <button
        key={label}
        className={'tree-item ' + (over === label ? 'drop-target' : '')}
        aria-current={hit ? 'page' : undefined}
        title={title}
        onClick={() => go(section, targetNext)}
        onDragOver={(e) => {
          if (accept && !busy && e.dataTransfer.types.includes(mime)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setOver(label)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver('')
        }}
        onDrop={accept ? (e) => drop(e, targetNext) : undefined}
      >
        {icon}
        <span className="ellipsis">
          {targetNext.tag
            ? targetNext.tag
            : targetNext.age
              ? ageBuckets().find(([k]) => k === targetNext.age)?.[1] || label
              : targetNext.size
                ? sizeBuckets().find(([k]) => k === targetNext.size)?.[1] || label
                : label}
        </span>
        {count !== undefined && <b>{count}</b>}
      </button>
    )
  }
  const phase =
    progress?.phase === 'discover'
      ? t('common:sidebar.phaseDiscover')
      : t('common:sidebar.phaseMeasure')
  return (
    <aside className="rail">
      <div data-tauri-drag-region className="traffic" />
      <div data-tauri-drag-region className="brand">
        <img src="/app-icon.png" alt="" />
        ProjTidy
        <button
          className="icon"
          aria-label={t('common:sidebar.rescan')}
          title={t('common:sidebar.rescanTitle')}
          disabled={!!busy || !config}
          onClick={scan}
        >
          <RefreshCw className={progress ? 'spin' : ''} />
        </button>
      </div>
      {progress && (
        <div className="scan-status">
          <progress max={progress.total || 1} value={progress.total ? progress.completed : undefined} />
          <p className="ellipsis">
            {t('common:sidebar.scanStatus', {
              phase,
              completed: progress.completed,
              total: progress.total,
              current: progress.current,
            })}
          </p>
        </div>
      )}
      <nav className="scroll" aria-label={t('common:sidebar.projectLibrary')}>
        {item(<Boxes />, {}, projects.length)}
        {item(<Inbox />, { preset: 'unclassified' }, projects.filter((p) => !p.ai).length)}
        {item(<ChartPie />, {}, undefined, 'overview')}
        {item(<Copy />, { tab: 'duplicates' }, duplicates.length, 'risks')}
        {item(<ShieldAlert />, { tab: 'risks' }, flagged.length, 'risks')}
        <button
          className="tree-item"
          aria-current={view === 'github' ? 'page' : undefined}
          title={t('common:sidebar.githubTitle')}
          onClick={() => go('github')}
        >
          <Cloud />
          <span className="ellipsis">{t('common:sidebar.githubRepos')}</span>
          <b>{githubInventory.syncedAt || githubInventory.repos.length ? githubInventory.repos.length : '—'}</b>
        </button>
        <Branch name={t('common:sidebar.folders')}>
          {folders().map(([category]) =>
            item(
              <Folder
                className="category-folder"
                style={{ color: colors[category] }}
                fill="currentColor"
              />,
              { category },
              projects.filter((p) => p.ai?.category === category).length,
            ),
          )}
        </Branch>
        <Branch name={t('common:sidebar.origins')}>
          {originFolders().map(([origin]) => {
            const Icon = originIcons[origin]
            return item(
              <Icon className={origin === 'own' ? '' : 'origin-icon ' + origin} />,
              { origin },
              projects.filter((p) => p.repoOrigin === origin).length,
            )
          })}
        </Branch>
        <Branch name={t('common:sidebar.modified')}>
          {ageBuckets().map(([age]) =>
            item(
              <Clock3 />,
              { age },
              projects.filter((p) => inAgeBucket(p.sourceLastModified, age)).length,
            ),
          )}
        </Branch>
        <Branch name={t('common:sidebar.size')}>
          {sizeBuckets().map(([size]) =>
            item(
              <HardDrive />,
              { size },
              projects.filter((p) => inSizeBucket(p.totalBytes, size)).length,
            ),
          )}
        </Branch>
        <Branch name={t('common:sidebar.smart')}>
          {smartOptions().map(([key]) => {
            const Icon = smartIcons[key]
            return item(
              <Icon />,
              { smart: key },
              projects.filter((p) => inFolder(p, { smart: key })).length,
            )
          })}
          <button
            className="tree-item"
            disabled={!queue.length || !!busy || dirty}
            onClick={() => setModal(true)}
          >
            <Layers3 />
            {t('common:sidebar.queue')}<b className={queue.length ? 'pending' : ''}>{queue.length}</b>
          </button>
        </Branch>
        <Branch name={t('common:sidebar.roots')}>
          {roots.length ? (
            roots.map(([root, list]) => item(<FolderClosed />, { root }, list.length))
          ) : (
            <small>{t('common:sidebar.rootsEmpty')}</small>
          )}
        </Branch>
        <Branch name={t('common:sidebar.tags')}>
          {tagCounts.length ? (
            tagCounts.map(({ tag, count }) => item(<Hash />, { tag }, count))
          ) : (
            <small>{t('common:sidebar.tagsEmpty')}</small>
          )}
        </Branch>
      </nav>
      <div className="rail-bottom">
        <div className="row">
          <button
            className="tree-item"
            aria-current={view === 'history' ? 'page' : undefined}
            title={t('common:sidebar.history')}
            onClick={() => go('history')}
          >
            <History />
            <span className="ellipsis">{t('common:sidebar.history')}</span>
          </button>
          <button
            className="tree-item"
            aria-current={view === 'settings' ? 'page' : undefined}
            title={t('common:sidebar.settings')}
            onClick={() => go('settings')}
          >
            <Settings2 />
            <span className="ellipsis">{t('common:sidebar.settings')}</span>
          </button>
        </div>
        <div className="segments" role="group" aria-label={t('common:sidebar.themeGroup')}>
          {entries({ system: Monitor, light: Sun, dark: Moon }).map(([themeKey, Icon]) => (
            <button key={themeKey} aria-pressed={theme === themeKey} onClick={() => setTheme(themeKey)}>
              <Icon />
              {translate(`common:theme.${themeKey}`)}
            </button>
          ))}
        </div>
        <div className="row safety">
          <ShieldCheck />
          {t('common:sidebar.safety')}
        </div>
      </div>
    </aside>
  )
}
