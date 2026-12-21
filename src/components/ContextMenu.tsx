import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Archive,
  BrushCleaning,
  Copy,
  Eye,
  Folder,
  FolderSearch,
  Sparkles,
  Star,
  Terminal,
  Trash2,
} from 'lucide-react'
import type { ProjectRecord } from '../types'
import { api } from '../lib/api'
import { bytes, colors, plan } from '../lib/format'
import { folders } from '../lib/library'
import { useWorkspace } from '../lib/workspace'

export function ContextMenu({
  x,
  y,
  target,
  group,
  close,
  preview,
}: {
  x: number
  y: number
  target: ProjectRecord
  group: ProjectRecord[]
  close: () => void
  preview: () => void
}) {
  const { edit, analyze, enqueue, cleanNow, notify, fail, busy } = useWorkspace()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const multi = group.length > 1
  const ids = group.map((p) => p.id)
  const cleanable = group.filter((p) => p.artifactBytes > 0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))
    setPos({ left, top })
  }, [x, y])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [close])

  return (
    <div
      ref={ref}
      role="menu"
      className="ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="ctx-head ellipsis">
        {multi ? `已选 ${group.length} 个项目` : target.name}
      </div>
      {!multi && (
        <button
          role="menuitem"
          onClick={() => {
            close()
            preview()
          }}
        >
          <Eye />
          <span>快速预览 README</span>
          <kbd>Space</kbd>
        </button>
      )}
      <button
        role="menuitem"
        disabled={!!busy}
        onClick={() => {
          close()
          analyze(group)
        }}
      >
        <Sparkles />
        <span>{multi ? `AI 分析这 ${group.length} 项` : 'AI 分析此项目'}</span>
      </button>
      <div className="ctx-sep" />
      <div className="ctx-section">
        <small>快速归类（不移动文件）</small>
        <div className="ctx-cats">
          {folders.map(([cat, label]) => (
            <button
              key={cat}
              role="menuitem"
              className={target.ai?.category === cat && !multi ? 'active-cat' : ''}
              onClick={() => {
                close()
                void edit(
                  ids,
                  { category: cat },
                  `已将 ${ids.length} 个项目归类为 ${label}（未移动物理文件）`,
                  multi,
                )
              }}
            >
              <Folder style={{ color: colors[cat], fill: colors[cat] + '33' }} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="ctx-section">
        <small>星级评分</small>
        <div className="ctx-stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              role="menuitem"
              title={`${n} 星`}
              className={!multi && target.meta.rating >= n ? 'lit' : ''}
              onClick={() => {
                close()
                const next = !multi && target.meta.rating === n ? 0 : n
                void edit(ids, { rating: next }, next ? `已评 ${next} 星` : '已清除评分', multi)
              }}
            >
              <Star fill={!multi && target.meta.rating >= n ? 'currentColor' : 'none'} />
            </button>
          ))}
          <button
            role="menuitem"
            className="clear-star"
            onClick={() => {
              close()
              void edit(ids, { rating: 0 }, '已清除评分', multi)
            }}
          >
            清除
          </button>
        </div>
      </div>
      {!multi && (
        <>
          <div className="ctx-sep" />
          <button
            role="menuitem"
            onClick={() => {
              close()
              api.reveal(target.path).catch(fail)
            }}
          >
            <FolderSearch />
            <span>在 Finder 中显示</span>
          </button>
          <button
            role="menuitem"
            onClick={() => {
              close()
              api.terminal(target.path).catch(fail)
            }}
          >
            <Terminal />
            <span>在终端打开</span>
          </button>
          <button
            role="menuitem"
            onClick={() => {
              close()
              navigator.clipboard
                .writeText(target.path)
                .then(() => notify({ text: '已复制项目路径' }))
                .catch(fail)
            }}
          >
            <Copy />
            <span>复制路径</span>
          </button>
        </>
      )}
      <div className="ctx-sep" />
      <button
        role="menuitem"
        disabled={!cleanable.length || !!busy}
        onClick={() => {
          close()
          cleanNow(
            cleanable.map((p) => ({ project: p })),
            !multi,
          )
        }}
      >
        <BrushCleaning />
        <span>{multi ? '批量瘦身' : '立即瘦身'}</span>
        {cleanable.length > 0 && (
          <small className="green">
            {bytes(cleanable.reduce((s, p) => s + p.artifactBytes, 0))}
          </small>
        )}
      </button>
      <button
        role="menuitem"
        disabled={!!busy}
        onClick={() => {
          close()
          enqueue(
            group.map((p) => plan(p, 'move_project', 'archive')),
            true,
          )
        }}
      >
        <Archive />
        <span>{multi ? `批量归档 (${group.length})` : '归档项目…'}</span>
      </button>
      <button
        role="menuitem"
        className="red"
        disabled={!!busy}
        onClick={() => {
          close()
          enqueue(
            group.map((p) => plan(p, 'trash_project')),
            true,
          )
        }}
      >
        <Trash2 />
        <span>{multi ? `移入废纸篓 (${group.length})…` : '移入废纸篓…'}</span>
      </button>
    </div>
  )
}
