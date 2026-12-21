import { useState, type DragEvent, type ReactNode } from 'react'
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
  smart,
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
  function drop(e: DragEvent, t: Target) {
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
    const patch: MetaPatch = t.category ? { category: t.category } : { addTags: [t.tag!] }
    void edit(
      ids,
      patch,
      '已将 ' +
        ids.length +
        ' 个项目' +
        (t.category ? '归类为 ' : '打标为 ') +
        titleOf(t) +
        '（未移动物理文件）',
      true,
    )
  }
  function item(icon: ReactNode, t: Target = {}, count?: number, section: View = 'projects') {
    const label = section === 'overview' ? '空间总览' : titleOf(t)
    const hit =
      view === section &&
      ['category', 'origin', 'age', 'size', 'tag', 'root', 'preset', 'tab', 'smart'].every(
        (k) => target[k as keyof Target] === t[k as keyof Target],
      )
    const accept = !!(t.category || t.tag)
    const tooltip = t.smart === 'heavy' ? label + ' · 可释放空间 >100 MB' : label
    return (
      <button
        key={label}
        className={'tree-item ' + (over === label ? 'drop-target' : '')}
        aria-current={hit ? 'page' : undefined}
        title={accept ? label + ' · 拖放到此处，仅更新' + (t.tag ? '标签' : '分类') : tooltip}
        onClick={() => go(section, t)}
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
        onDrop={accept ? (e) => drop(e, t) : undefined}
      >
        {icon}
        <span className="ellipsis">
          {t.tag
            ? t.tag
            : t.age
              ? ageBuckets.find(([k]) => k === t.age)?.[1] || label
              : t.size
                ? sizeBuckets.find(([k]) => k === t.size)?.[1] || label
                : label}
        </span>
        {count !== undefined && <b>{count}</b>}
      </button>
    )
  }
  return (
    <aside className="rail">
      <div data-tauri-drag-region className="traffic" />
      <div data-tauri-drag-region className="brand">
        <img src="/app-icon.png" alt="" />
        ProjTidy
        <button
          className="icon"
          aria-label="重新扫描"
          title="重新扫描（只读）"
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
            {progress.phase === 'discover' ? '探测目录' : '统计项目'} · {progress.completed}/
            {progress.total} {progress.current}
          </p>
        </div>
      )}
      <nav className="scroll" aria-label="项目资产库">
        {item(<Boxes />, {}, projects.length)}
        {item(<Inbox />, { preset: 'unclassified' }, projects.filter((p) => !p.ai).length)}
        {item(<ChartPie />, {}, undefined, 'overview')}
        {item(<Copy />, { tab: 'duplicates' }, duplicates.length, 'risks')}
        {item(<ShieldAlert />, { tab: 'risks' }, flagged.length, 'risks')}
        <button
          className="tree-item"
          aria-current={view === 'github' ? 'page' : undefined}
          title="GitHub 云端仓库资产库"
          onClick={() => go('github')}
        >
          <Cloud />
          <span className="ellipsis">GitHub 仓库</span>
          <b>{githubInventory.syncedAt || githubInventory.repos.length ? githubInventory.repos.length : '—'}</b>
        </button>
        <Branch name="分类文件夹">
          {folders.map(([category]) =>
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
        <Branch name="仓库归属">
          {originFolders.map(([origin]) => {
            const Icon = originIcons[origin]
            return item(
              <Icon className={origin === 'own' ? '' : 'origin-icon ' + origin} />,
              { origin },
              projects.filter((p) => p.repoOrigin === origin).length,
            )
          })}
        </Branch>
        <Branch name="最后修改">
          {ageBuckets.map(([age]) =>
            item(
              <Clock3 />,
              { age },
              projects.filter((p) => inAgeBucket(p.sourceLastModified, age)).length,
            ),
          )}
        </Branch>
        <Branch name="文件大小">
          {sizeBuckets.map(([size]) =>
            item(
              <HardDrive />,
              { size },
              projects.filter((p) => inSizeBucket(p.totalBytes, size)).length,
            ),
          )}
        </Branch>
        <Branch name="智能文件夹">
          {entries(smart).map(([key]) => {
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
            待执行队列<b className={queue.length ? 'pending' : ''}>{queue.length}</b>
          </button>
        </Branch>
        <Branch name="来源目录">
          {roots.length ? (
            roots.map(([root, list]) => item(<FolderClosed />, { root }, list.length))
          ) : (
            <small>扫描后显示来源目录</small>
          )}
        </Branch>
        <Branch name="标签">
          {tagCounts.length ? (
            tagCounts.map(({ tag, count }) => item(<Hash />, { tag }, count))
          ) : (
            <small>在检查器中添加标签</small>
          )}
        </Branch>
      </nav>
      <div className="rail-bottom">
        <div className="row">
          <button
            className="tree-item"
            aria-current={view === 'history' ? 'page' : undefined}
            onClick={() => go('history')}
          >
            <History />
            操作日志
          </button>
          <button
            className="tree-item"
            aria-current={view === 'settings' ? 'page' : undefined}
            onClick={() => go('settings')}
          >
            <Settings2 />
            设置与 AI
          </button>
        </div>
        <div className="segments">
          {entries({ system: Monitor, light: Sun, dark: Moon }).map(([t, Icon]) => (
            <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)}>
              <Icon />
              {{ system: '系统', light: '浅色', dark: '深色' }[t]}
            </button>
          ))}
        </div>
        <div className="row safety">
          <ShieldCheck />
          废纸篓保护 · 预演优先
        </div>
      </div>
    </aside>
  )
}
