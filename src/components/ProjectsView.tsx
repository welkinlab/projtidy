import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BrushCleaning,
  Download,
  Sparkles,
  Tag,
  Trash2,
  X,
  FolderInput,
  Info,
} from 'lucide-react'
import { PANEL_LIMITS, useWorkspace } from '../lib/workspace'
import { bytes, colors, plan, sum } from '../lib/format'
import {
  cardZoom,
  compare,
  defaultSortDir,
  folders,
  inFolder,
  matchesAgeFilter,
  mime,
  sorting,
  titleOf,
  type SortDir,
  type SortKey,
} from '../lib/library'
import type { Category, ProjectRecord, RiskFlag } from '../types'
import { AiFootStatus, Dialog, Empty, ResizeHandle } from './Common'
import { LibraryToolbar, ZoomControl, emptyFilters } from './LibraryToolbar'
import { MultiInspector, ProjectInspector, Summary } from './ProjectInspector'
import { ProjectTile } from './ProjectTile'
import { QuickLookModal } from './QuickLookModal'
import { ContextMenu } from './ContextMenu'
import { comparisonGroups, DuplicateGroups } from './DuplicatesRisksView'
import { OverviewView } from './OverviewView'
import { Select } from './Select'

function BatchBar({ chosen, clear }: { chosen: ProjectRecord[]; clear: () => void }) {
  const { busy, edit, enqueue, cleanNow, analyze, exportBriefs } = useWorkspace()
  const [adding, setAdding] = useState(false)
  const [tag, setTag] = useState('')
  const [error, setError] = useState('')
  const ids = chosen.map((p) => p.id)
  const cleanable = chosen.filter((p) => p.artifactBytes > 0)
  return (
    <>
      <div className="batch-bar row small">
        <strong>{chosen.length} 项</strong>
        <button disabled={!!busy} title="AI 批量分析" onClick={() => analyze(chosen)}>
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
            void edit(
              ids,
              { category },
              '已更新 ' + ids.length + ' 个项目的分类（未移动物理文件）',
              true,
            )
          }}
        />
        <button title="批量打标签" onClick={() => setAdding(true)}>
          <Tag />
          <span>标签</span>
        </button>
        <button disabled={!!busy} title="导出摘要" onClick={() => exportBriefs(ids)}>
          <Download />
          <span>摘要</span>
        </button>
        <button
          disabled={!cleanable.length || !!busy}
          title={cleanable.length ? '批量清理构建产物并移入废纸篓' : '已选项目没有可清理产物'}
          onClick={() => cleanNow(cleanable.map((p) => ({ project: p })), false)}
        >
          <BrushCleaning />
          <span>批量瘦身</span>
        </button>
        <button
          disabled={!!busy}
          title="批量归档（打开确认窗口）"
          onClick={() => enqueue(chosen.map((p) => plan(p, 'move_project', 'archive')), true)}
        >
          <Archive />
          <span>归档</span>
        </button>
        <button
          className="batch-trash"
          disabled={!!busy}
          title={`将已选 ${chosen.length} 个项目移入废纸篓（打开确认窗口）`}
          onClick={() => enqueue(chosen.map((p) => plan(p, 'trash_project')), true)}
        >
          <Trash2 />
          <span>移废纸篓</span>
        </button>
        <button title="取消选择" onClick={clear}>
          <X />
        </button>
      </div>
      {adding && (
        <Dialog title={'为 ' + ids.length + ' 个项目追加标签'} close={() => setAdding(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const addTags = tag
                .split(/[,，]/)
                .map((t) => t.trim())
                .filter(Boolean)
              if (addTags.length)
                edit(ids, { addTags }, '标签已保存', true).then(
                  () => {
                    setTag('')
                    setAdding(false)
                  },
                  (e) => setError(String(e)),
                )
            }}
          >
            <div className="prompt">
              <input
                autoFocus
                placeholder="多个标签用逗号分隔"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
              />
              {error && <p className="red">{error}</p>}
            </div>
            <footer className="row end">
              <button className="primary" disabled={!tag.trim()}>
                添加标签
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </>
  )
}
export function ProjectsView() {
  const { projects, target, left, leftWidth, right, setRight, rightWidth, setRightWidth, analyze, edit, report, go } = useWorkspace()
  const title = titleOf(target)
  const [query, search] = useState('')
  const [list, setList] = useState(() => localStorage.getItem('projtidy-list') === 'true')
  const [zoom, setZoom] = useState(() =>
    Math.max(
      cardZoom.min,
      Math.min(cardZoom.max, Number(localStorage.getItem('projtidy-zoom')) || cardZoom.initial),
    ),
  )
  const [filters, setFilters] = useState(emptyFilters)
  const [expanded, expand] = useState(target.tab === 'risks')
  const [sort, setSort] = useState<SortKey>(() => {
    const saved = localStorage.getItem('projtidy-sort') as SortKey | null
    return saved && saved in sorting ? saved : 'release'
  })
  const [sortDir, setSortDir] = useState<SortDir>(() => {
    const saved = localStorage.getItem('projtidy-sort-dir')
    return saved === 'asc' || saved === 'desc' ? saved : defaultSortDir[sort]
  })
  function sortBy(next: SortKey) {
    if (next === sort) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSort(next)
      setSortDir(defaultSortDir[next])
    }
  }
  function flipSortDir() {
    setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
  }
  const [selected, select] = useState<string[]>(target.id ? [target.id] : [])
  const [peek, setPeek] = useState<string>()
  const [menu, setMenu] = useState<{ x: number; y: number; id: string }>()
  const anchor = useRef(target.id)
  const searchRef = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const dragBadge = useRef<HTMLDivElement>(null)
  const duplicate = target.tab === 'duplicates'
  const phrase = query.trim().toLocaleLowerCase()
  const filtered = projects
    .filter(
      (p) =>
        inFolder(p, target) &&
        (!filters.origin || p.repoOrigin === filters.origin) &&
        (!filters.ide ||
          (filters.ide === '__any__'
            ? (p.ideLinks ?? []).length > 0
            : (p.ideLinks ?? []).some((l) => l.ide === filters.ide))) &&
        (!filters.stack || p.stacks.includes(filters.stack)) &&
        (!filters.risk || p.riskFlags.includes(filters.risk as RiskFlag)) &&
        (!filters.tag || p.meta.tags.includes(filters.tag)) &&
        matchesAgeFilter(p.sourceLastModified, filters.age) &&
        p.meta.rating >= Number(filters.rating) &&
        (!filters.artifacts || p.artifactBytes > 0) &&
        (!phrase ||
          [
            p.name,
            p.path,
            p.ai?.summary,
            p.git.remoteUrl,
            p.git.remoteOwner,
            p.git.githubParent,
            p.git.upstreamUrl,
            p.meta.note,
            ...p.stacks,
            ...p.meta.tags,
            ...(p.ideLinks ?? []).map((l) => l.ide),
          ]
            .join(' ')
            .toLocaleLowerCase()
            .includes(phrase)),
    )
    .sort((a, b) => compare(a, b, sort, sortDir))
  const groups = duplicate ? comparisonGroups(filtered) : []
  const rows = duplicate ? groups.flatMap(([, ps]) => ps) : filtered
  const byId = new Map(rows.map((p) => [p.id, p]))
  const chosen = selected.flatMap((id) => byId.get(id) ?? [])
  const active = chosen.at(-1)
  const quick = projects.find((p) => p.id === peek)
  useEffect(() => {
    localStorage.setItem('projtidy-list', String(list))
  }, [list])
  useEffect(() => {
    localStorage.setItem('projtidy-zoom', String(zoom))
  }, [zoom])
  useEffect(() => {
    localStorage.setItem('projtidy-sort', sort)
    localStorage.setItem('projtidy-sort-dir', sortDir)
  }, [sort, sortDir])
  useEffect(() => {
    if (target.id) setRight(true)
  }, [target.id, setRight])
  useEffect(() => {
    if (active)
      canvas.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active?.id, list, right])
  useEffect(() => {
    if (chosen.length !== selected.length) select(chosen.map((p) => p.id))
  }, [chosen.length, selected.length])
  function clear() {
    select([])
    anchor.current = undefined
  }
  function single(p: ProjectRecord) {
    anchor.current = p.id
    select([p.id])
  }
  function choose(p: ProjectRecord, e: MouseEvent, add = false) {
    const start = rows.findIndex((x) => x.id === anchor.current),
      end = rows.indexOf(p)
    if (e.shiftKey && start !== -1) {
      const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((r) => r.id)
      select(start > end ? range.reverse() : range)
    } else if (e.metaKey || e.ctrlKey || add) {
      anchor.current = p.id
      select(selected.includes(p.id) ? selected.filter((id) => id !== p.id) : [...selected, p.id])
    } else single(p)
  }
  function drag(p: ProjectRecord, e: DragEvent) {
    const ids = selected.includes(p.id) ? chosen.map((x) => x.id) : [p.id]
    if (!selected.includes(p.id)) single(p)
    e.dataTransfer.effectAllowed = 'copy'
    e.dataTransfer.setData(mime, JSON.stringify(ids))
    const badge = dragBadge.current
    if (badge) {
      badge.textContent = ids.length + ' 个项目 · 仅整理'
      e.dataTransfer.setDragImage(badge, 12, 12)
    }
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
          select(rows.map((p) => p.id))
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
        void edit([active.id], { rating: Number(e.key) }, '评分已保存')
        return
      }
      if (!rows.length || !['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return
      e.preventDefault()
      const cards = [...canvas.current!.querySelectorAll<HTMLElement>('[data-project]')]
      let index = active ? rows.indexOf(active) : 0
      if (active) {
        const direction = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1
        if (list || e.key === 'ArrowRight' || e.key === 'ArrowLeft') index += direction
        else {
          const here = cards[index]
          const next = cards.filter((el) => (el.offsetTop - here.offsetTop) * direction > 2)
          const edge = direction === 1 ? next[0] : next.at(-1)
          if (edge) {
            const row = next.filter((el) => Math.abs(el.offsetTop - edge.offsetTop) < 2)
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
  function colSort(label: string, key: SortKey, alignRight = false) {
    const activeSort = sort === key
    return (
      <button
        type="button"
        title={
          activeSort
            ? `${label}（当前${sortDir === 'asc' ? '升序' : '降序'}，点击切换）`
            : `按${label}排序`
        }
        className={'col-sort' + (activeSort ? ' active-sort' : '') + (alignRight ? ' right' : '')}
        onClick={() => sortBy(key)}
      >
        <span>{label}</span>
        {activeSort && (sortDir === 'asc' ? <ArrowUp /> : <ArrowDown />)}
      </button>
    )
  }
  function render(items: ProjectRecord[]) {
    const itemIds = items.map((p) => p.id)
    const pickedCount = itemIds.filter((id) => selected.includes(id)).length
    const allPicked = itemIds.length > 0 && pickedCount === itemIds.length
    const somePicked = pickedCount > 0 && !allPicked
    function toggleAllItems() {
      if (!itemIds.length) return
      if (allPicked) {
        const drop = new Set(itemIds)
        select(selected.filter((id) => !drop.has(id)))
        anchor.current = undefined
      } else {
        const next = [...selected]
        for (const id of itemIds) {
          if (!next.includes(id)) next.push(id)
        }
        select(next)
        anchor.current = itemIds[itemIds.length - 1]
      }
    }
    return (
      <div
        role="listbox"
        aria-multiselectable
        className={list ? 'asset-table' : 'asset-grid'}
        style={{ '--zoom': zoom + 'px' } as CSSProperties}
      >
        {list && (
          <div className="asset-line column-head">
            <input
              type="checkbox"
              aria-label={allPicked ? '取消全选' : '全选当前列表'}
              title={allPicked ? '取消全选' : '全选当前列表 (⌘A)'}
              checked={allPicked}
              ref={(el) => {
                if (el) el.indeterminate = somePicked
              }}
              onChange={() => toggleAllItems()}
              onClick={(e) => {
                e.stopPropagation()
                e.currentTarget.blur()
              }}
            />
            {colSort('项目名 / 用途', 'name')}
            {colSort('分类 / 标签', 'category')}
            {colSort('技术栈', 'stack')}
            {colSort('总大小', 'size', true)}
            {colSort('可释放', 'release', true)}
            {colSort('修改于', 'modified', true)}
            {colSort('Git / 风险', 'risk')}
          </div>
        )}
        {items.map((p) => (
          <ProjectTile
            key={p.id}
            p={p}
            selected={selected.includes(p.id)}
            current={active === p}
            list={list}
            duplicate={duplicate}
            choose={(e, multi) => choose(p, e, multi)}
            drag={(e) => drag(p, e)}
            preview={() => {
              single(p)
              setPeek(p.id)
            }}
            context={(e) => {
              e.preventDefault()
              if (!selected.includes(p.id)) single(p)
              setMenu({ x: e.clientX, y: e.clientY, id: p.id })
            }}
          />
        ))}
      </div>
    )
  }
  return (
    <div className="library">
      <section className="canvas">
        <LibraryToolbar
          {...{
            title,
            count: rows.length,
            list,
            setList,
            query,
            search,
            searchRef,
            expanded,
            expand,
            filters,
            setFilters,
            sort,
            sortDir,
            sortBy,
            flipSortDir,
          }}
          analyze={() => analyze(chosen.length ? chosen : rows)}
        />
        {!projects.length ? (
          <OverviewView />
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
                    '[data-project],button,input,.column-head,.cselect-trigger,.cselect-menu',
                  )
                )
                  clear()
              }}
            >
              {!rows.length ? (
                <Empty text="没有匹配的项目" />
              ) : duplicate ? (
                <DuplicateGroups groups={groups} render={render} />
              ) : (
                render(rows)
              )}
            </div>
            <div className="canvas-foot row spread">
              <span className="row foot-stats">
                <span>
                  {chosen.length ? '已选 ' + chosen.length + ' 项' : '共 ' + rows.length + ' 个项目'}
                </span>
                <span>·</span>
                <span>{bytes(sum(chosen.length ? chosen : rows, (p) => p.totalBytes))}</span>
                {sum(chosen.length ? chosen : rows, (p) => p.artifactBytes) > 0 && (
                  <>
                    <span>·</span>
                    <span className="green">
                      可释放 {bytes(sum(chosen.length ? chosen : rows, (p) => p.artifactBytes))}
                    </span>
                  </>
                )}
              </span>
              <div className="row foot-right">
                <AiFootStatus scope="local" />
                {!list && <ZoomControl zoom={zoom} setZoom={setZoom} />}
                {report.warnings.length ? (
                  <button className="link" onClick={() => go('overview')}>
                    <Info />
                    {report.warnings.length} 条扫描警告
                  </button>
                ) : (
                  list && <span className="foot-hint">右键快捷整理 · Space 预览 · 0–5 评分</span>
                )}
              </div>
            </div>
          </>
        )}
        {chosen.length >= 2 && <BatchBar chosen={chosen} clear={clear} />}
        <div ref={dragBadge} className="drag-badge" />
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
                {chosen.length >= 2 ? `已选 ${chosen.length} 项` : active ? '项目属性' : '文件夹信息'}
              </h3>
              <button className="icon" title="收起检查器" onClick={() => setRight(false)}>
                <X />
              </button>
            </div>
            {chosen.length >= 2 ? (
              <MultiInspector
                items={chosen}
                onRemove={(id) => select((prev) => prev.filter((x) => x !== id))}
                onClear={clear}
              />
            ) : active ? (
              <ProjectInspector key={active.id} p={active} preview={() => setPeek(active.id)} />
            ) : (
              <Summary items={rows} title={title} />
            )}
          </aside>
        </>
      )}
      {menu &&
        (() => {
          const item = byId.get(menu.id)
          if (!item) return null
          const group = selected.includes(item.id) && chosen.length ? chosen : [item]
          return (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              target={item}
              group={group}
              close={() => setMenu(undefined)}
              preview={() => {
                single(item)
                setPeek(item.id)
              }}
            />
          )
        })()}
      {quick && (
        <QuickLookModal
          key={quick.id}
          p={quick}
          close={() => setPeek(undefined)}
          index={rows.findIndex((r) => r.id === quick.id)}
          total={rows.length}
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
