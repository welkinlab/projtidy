import { useEffect, useRef, type ReactNode } from 'react'
import { FolderSearch, Terminal, X, ScanLine, GitFork, Globe } from 'lucide-react'
import type { ProjectRecord, RiskFlag } from '../types'
import { api } from '../lib/api'
import { risks, categories } from '../lib/format'
import { useWorkspace } from '../lib/workspace'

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
        <select
          aria-label="IDE 打开"
          disabled={!ides.length}
          value=""
          onChange={(e) => api.ide(p.path, e.target.value).catch(fail)}
        >
          <option value="" disabled>
            {ides.length ? 'IDE 打开' : '未检测到 IDE'}
          </option>
          {ides.map((i) => (
            <option key={i.name}>{i.name}</option>
          ))}
        </select>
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
