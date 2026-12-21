import type { CSSProperties, RefObject } from 'react'
import {
  PanelLeft,
  PanelRight,
  LayoutGrid,
  List,
  Search,
  ListFilter,
  Plus,
  Minus,
  Star,
  BrushCleaning,
  RotateCcw,
  Layers,
  GitBranch,
  GitFork,
  AppWindow,
  Clock3,
  Tag,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Sparkles,
  X,
  LoaderCircle,
} from 'lucide-react'
import { entries, origins, risks } from '../lib/format'
import { cardZoom, sorting, type SortDir, type SortKey } from '../lib/library'
import { useWorkspace } from '../lib/workspace'
import { Select } from './Select'

const sortNames: Record<SortKey, string> = {
  release: '可释放',
  size: '总大小',
  modified: '修改时间',
  category: '分类/标签',
  stack: '技术栈',
  risk: 'Git/风险',
  stars: '评分',
  name: '名称',
}
const dropdowns = {
  origin: { label: '仓库归属', Icon: GitFork },
  ide: { label: '关联 IDE', Icon: AppWindow },
  stack: { label: '技术栈', Icon: Layers },
  risk: { label: 'Git 与风险', Icon: GitBranch },
  age: { label: '最后修改', Icon: Clock3 },
  tag: { label: '自定义标签', Icon: Tag },
}
const ratings = [1, 2, 3, 4, 5]
export const emptyFilters = {
  origin: '',
  ide: '',
  stack: '',
  risk: '',
  age: '',
  rating: '',
  tag: '',
  artifacts: '',
}
export type Filters = typeof emptyFilters
type Props = {
  title: string
  count: number
  list: boolean
  setList: (b: boolean) => void
  zoom: number
  setZoom: (n: number) => void
  query: string
  search: (q: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  expanded: boolean
  expand: (b: boolean) => void
  filters: Filters
  setFilters: (f: Filters) => void
  sort: SortKey
  sortDir: SortDir
  sortBy: (s: SortKey) => void
  flipSortDir: () => void
  analyze: () => void
}
export function ZoomControl({
  zoom,
  setZoom,
}: {
  zoom: number
  setZoom: (n: number) => void
}) {
  const { min, max, step } = cardZoom
  const progress = ((zoom - min) / (max - min)) * 100
  return (
    <div className="zoom-control row" aria-label="卡片缩放">
      <button
        title="缩小卡片"
        aria-label="缩小卡片"
        disabled={zoom <= min}
        onClick={() => setZoom(Math.max(min, zoom - step))}
      >
        <Minus />
      </button>
      <input
        type="range"
        min={min}
        max={max}
        value={zoom}
        style={{ '--progress': progress + '%' } as CSSProperties}
        onChange={(e) => setZoom(Number(e.target.value))}
        aria-label="卡片缩放"
        aria-valuetext={zoom + ' px'}
        title={'卡片最小宽度 ' + zoom + ' px'}
      />
      <button
        title="放大卡片"
        aria-label="放大卡片"
        disabled={zoom >= max}
        onClick={() => setZoom(Math.min(max, zoom + step))}
      >
        <Plus />
      </button>
    </div>
  )
}

export function LibraryToolbar({
  title,
  count,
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
  analyze,
}: Omit<Props, 'zoom' | 'setZoom'>) {
  const { left, right, setLeft, setRight, tagCounts, projects, busy } = useWorkspace()
  const ideNames = [...new Set(projects.flatMap((p) => (p.ideLinks ?? []).map((l) => l.ide)))].sort()
  const options = {
    origin: entries(origins),
    ide: [['__any__', '任意已关联 IDE'], ...ideNames.map((name) => [name, name])],
    stack: [...new Set(projects.flatMap((p) => p.stacks))].sort().map((v) => [v, v]),
    risk: entries(risks).map(([key, [name]]) => [key, name]),
    age: [
      ['within_1m', '近 1 个月内'],
      ['gt_1m', '超过 1 个月'],
      ['gt_6m', '超过半年'],
      ['gt_1y', '超过 1 年'],
      ['gt_2y', '超过 2 年'],
      ['gt_3y', '3 年及以上'],
    ],
    rating: ratings.map((n) => [String(n), '≥ ' + n + ' 星']),
    tag: tagCounts.map((t) => [t.tag, '#' + t.tag]),
    artifacts: [['on', '仅有可清理产物']],
  }
  const active = entries(filters).filter(([, v]) => v)
  function change(k: keyof Filters, v: string) {
    setFilters({ ...filters, [k]: v })
  }
  return (
    <>
      <header className="library-tools row">
        <button className="icon" aria-label="切换左栏" title="切换左栏" onClick={() => setLeft(!left)}>
          <PanelLeft />
        </button>
        <div className="tool-title row" data-tauri-drag-region>
          <h2 data-tauri-drag-region title={title} className="ellipsis">
            {title}
          </h2>
          <small>{count}</small>
        </div>
        <div className="search">
          <Search />
          <input
            type="search"
            ref={searchRef}
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="搜索项目"
            aria-label="搜索项目"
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
          {!!active.length && <b>{active.length}</b>}
        </button>
        <div className="sort-group row">
          <Select
            variant="ghost"
            className="sort-action"
            value={sort}
            displayLabel={sortNames[sort]}
            ariaLabel="排序字段"
            title={'排序 · ' + sorting[sort] + (sortDir === 'asc' ? '（升序）' : '（降序）')}
            align="end"
            options={entries(sorting).map(([k, v]) => ({ value: k, label: v }))}
            onChange={(v) => sortBy(v as SortKey)}
          />
          <button
            className="icon sort-dir"
            aria-label={sortDir === 'asc' ? '当前升序，点击切换降序' : '当前降序，点击切换升序'}
            title={sortDir === 'asc' ? '当前升序（点击切换降序）' : '当前降序（点击切换升序）'}
            onClick={flipSortDir}
          >
            {sortDir === 'asc' ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
          </button>
        </div>
        <span className="tool-divider" aria-hidden="true" />
        <button
          className="icon"
          disabled={!count || !!busy}
          title={busy || 'AI 分析选中项目或全部筛选结果'}
          onClick={analyze}
        >
          {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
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
            {entries(dropdowns).map(([key, { label, Icon }]) => {
              const current = filters[key]
              const currentLabel = current
                ? options[key].find(([v]) => v === current)?.[1] || current
                : label
              return (
                <Select
                  key={key}
                  variant="pill"
                  prefix={<Icon />}
                  active={!!current}
                  ariaLabel={label}
                  title={current ? `${label}：${currentLabel}` : label}
                  value={current}
                  displayLabel={currentLabel}
                  options={[
                    { value: '', label: '全部' + label },
                    ...options[key].map(([v, title]) => ({ value: v, label: title })),
                  ]}
                  onChange={(v) => change(key, v)}
                />
              )
            })}
            <div
              role="group"
              aria-label="星级评分"
              className="filter-pill rating-filter"
              data-active={!!filters.rating}
            >
              {ratings.map((n) => {
                const selected = filters.rating === String(n)
                return (
                  <button
                    key={n}
                    title={selected ? '取消星级筛选' : '至少 ' + n + ' 星'}
                    aria-label={'至少 ' + n + ' 星'}
                    aria-pressed={selected}
                    onClick={() => change('rating', selected ? '' : String(n))}
                  >
                    <Star fill={n <= Number(filters.rating) ? 'currentColor' : 'none'} />
                  </button>
                )
              })}
            </div>
            <button
              className="filter-pill"
              aria-pressed={!!filters.artifacts}
              onClick={() => change('artifacts', filters.artifacts ? '' : 'on')}
            >
              <BrushCleaning />
              仅有可清理产物
            </button>
          </div>
          {!!active.length && (
            <div className="row wrap chips">
              {active.map(([key, val]) => {
                const label = options[key].find(([k]) => k === val)?.[1] || val
                return (
                  <button
                    key={key}
                    aria-label={'移除筛选 ' + label}
                    onClick={() => change(key, '')}
                  >
                    <span className="ellipsis">{label}</span>
                    <X />
                  </button>
                )
              })}
              <button className="link" onClick={() => setFilters(emptyFilters)}>
                <RotateCcw />重置筛选
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}
