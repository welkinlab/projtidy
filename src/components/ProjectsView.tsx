import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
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
import { shortcutLabel } from '../lib/platform'
import {
  cardZoom,
  compare,
  defaultSortDir,
  folders,
  inFolder,
  matchesAgeFilter,
  mime,
  sortKeys,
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
  const { t } = useTranslation()
  const { busy, edit, enqueue, cleanNow, analyze, exportBriefs } = useWorkspace()
  const [adding, setAdding] = useState(false)
  const [tag, setTag] = useState('')
  const [error, setError] = useState('')
  const ids = chosen.map((p) => p.id)
  const cleanable = chosen.filter((p) => p.artifactBytes > 0)
  return (
    <>
      <div className="batch-bar row small">
        <strong>{t('projects:list.batch.selected', { count: chosen.length })}</strong>
        <button disabled={!!busy} title={t('projects:list.batch.aiAnalyzeTitle')} onClick={() => analyze(chosen)}>
          <Sparkles />
          <span>{t('projects:list.batch.analyze')}</span>
        </button>
        <Select
          variant="ghost"
          prefix={<FolderInput />}
          displayLabel={t('projects:list.batch.classify')}
          ariaLabel={t('projects:list.batch.batchClassify')}
          title={t('projects:list.batch.batchClassify')}
          value=""
          actionMode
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
              t('projects:list.batch.categoryUpdated', { count: ids.length }),
              true,
            )
          }}
        />
        <button title={t('projects:list.batch.batchTags')} onClick={() => setAdding(true)}>
          <Tag />
          <span>{t('projects:list.batch.tags')}</span>
        </button>
        <button disabled={!!busy} title={t('projects:list.batch.exportBriefs')} onClick={() => exportBriefs(ids)}>
          <Download />
          <span>{t('projects:list.batch.briefs')}</span>
        </button>
        <button
          disabled={!cleanable.length || !!busy}
          title={cleanable.length ? t('projects:list.batch.bulkCleanTitle') : t('projects:list.batch.bulkCleanEmpty')}
          onClick={() => cleanNow(cleanable.map((p) => ({ project: p })), false)}
        >
          <BrushCleaning />
          <span>{t('projects:list.batch.bulkClean')}</span>
        </button>
        <button
          disabled={!!busy}
          title={t('projects:list.batch.archiveTitle')}
          onClick={() => enqueue(chosen.map((p) => plan(p, 'move_project', 'archive')), true)}
        >
          <Archive />
          <span>{t('projects:list.batch.archive')}</span>
        </button>
        <button
          className="batch-trash"
          disabled={!!busy}
          title={t('projects:list.batch.trashTitle', { count: chosen.length })}
          onClick={() => enqueue(chosen.map((p) => plan(p, 'trash_project')), true)}
        >
          <Trash2 />
          <span>{t('projects:list.batch.trash')}</span>
        </button>
        <button title={t('projects:list.batch.clearSelection')} onClick={clear}>
          <X />
        </button>
      </div>
      {adding && (
        <Dialog title={t('projects:list.batch.addTagsTitle', { count: ids.length })} close={() => setAdding(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const addTags = tag
                .split(/[,\uFF0C]/)
                .map((item) => item.trim())
                .filter(Boolean)
              if (addTags.length)
                edit(ids, { addTags }, t('projects:list.batch.tagsSaved'), true).then(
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
                placeholder={t('projects:list.batch.tagsPlaceholder')}
                value={tag}
                onChange={(e) => setTag(e.target.value)}
              />
              {error && <p className="red">{error}</p>}
            </div>
            <footer className="row end">
              <button className="primary" disabled={!tag.trim()}>
                {t('projects:list.batch.addTags')}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </>
  )
}
export function ProjectsView() {
  const { t } = useTranslation()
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
    return saved && sortKeys.includes(saved) ? saved : 'release'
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
      badge.textContent = t('projects:list.dragBadge', { count: ids.length })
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
        void edit([active.id], { rating: Number(e.key) }, t('projects:list.ratingSaved'))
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
            ? t('projects:list.colSortCurrent', {
                label,
                direction: t(sortDir === 'asc' ? 'projects:list.asc' : 'projects:list.desc'),
              })
            : t('projects:list.colSortBy', { label })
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
              aria-label={allPicked ? t('projects:list.deselectAll') : t('projects:list.selectAll')}
              title={
                allPicked
                  ? t('projects:list.deselectAll')
                  : t('projects:list.selectAllTitle', { shortcut: shortcutLabel('A') })
              }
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
            {colSort(t('projects:list.columns.namePurpose'), 'name')}
            {colSort(t('projects:list.columns.categoryTags'), 'category')}
            {colSort(t('projects:list.columns.stack'), 'stack')}
            {colSort(t('projects:list.columns.size'), 'size', true)}
            {colSort(t('projects:list.columns.release'), 'release', true)}
            {colSort(t('projects:list.columns.modified'), 'modified', true)}
            {colSort(t('projects:list.columns.gitRisk'), 'risk')}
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
  const totals = chosen.length ? chosen : rows
  const reclaimable = sum(totals, (p) => p.artifactBytes)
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
                <Empty text={t('projects:list.noMatch')} />
              ) : duplicate ? (
                <DuplicateGroups groups={groups} render={render} />
              ) : (
                render(rows)
              )}
            </div>
            <div className="canvas-foot row spread">
              <span className="row foot-stats">
                <span>
                  {chosen.length
                    ? t('projects:list.foot.selected', { count: chosen.length })
                    : t('projects:list.foot.total', { count: rows.length })}
                </span>
                <span>·</span>
                <span>{bytes(sum(totals, (p) => p.totalBytes))}</span>
                {reclaimable > 0 && (
                  <>
                    <span>·</span>
                    <span className="green">
                      {t('projects:list.foot.reclaimable', { size: bytes(reclaimable) })}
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
                    {t('projects:list.foot.warnings', { count: report.warnings.length })}
                  </button>
                ) : (
                  list && <span className="foot-hint">{t('projects:list.foot.hint')}</span>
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
            label={t('projects:list.resizeRight')}
          />
          <aside className="attributes">
            <div className="row spread" data-tauri-drag-region>
              <h3 data-tauri-drag-region>
                {chosen.length >= 2
                  ? t('projects:list.inspectorTitle.selected', { count: chosen.length })
                  : active
                    ? t('projects:list.inspectorTitle.project')
                    : t('projects:list.inspectorTitle.folder')}
              </h3>
              <button
                className="icon"
                title={t('projects:list.collapseInspector')}
                onClick={() => setRight(false)}
              >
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
