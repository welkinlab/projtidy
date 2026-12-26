import type { CSSProperties, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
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
import { translate } from '../i18n'
import { entries, origins, risks } from '../lib/format'
import { shortcutLabel } from '../lib/platform'
import { cardZoom, sortKeys, sorting, type SortDir, type SortKey } from '../lib/library'
import { useWorkspace } from '../lib/workspace'
import { Select } from './Select'

const dropdowns = {
  origin: { labelKey: 'projects:toolbar.dropdowns.origin', allKey: 'projects:toolbar.allOrigin', Icon: GitFork },
  ide: { labelKey: 'projects:toolbar.dropdowns.ide', allKey: 'projects:toolbar.allIde', Icon: AppWindow },
  stack: { labelKey: 'projects:toolbar.dropdowns.stack', allKey: 'projects:toolbar.allStack', Icon: Layers },
  risk: { labelKey: 'projects:toolbar.dropdowns.risk', allKey: 'projects:toolbar.allRisk', Icon: GitBranch },
  age: { labelKey: 'projects:toolbar.dropdowns.age', allKey: 'projects:toolbar.allAge', Icon: Clock3 },
  tag: { labelKey: 'projects:toolbar.dropdowns.tag', allKey: 'projects:toolbar.allTag', Icon: Tag },
} as const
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
  const { t } = useTranslation()
  const { min, max, step } = cardZoom
  const progress = ((zoom - min) / (max - min)) * 100
  return (
    <div className="zoom-control row" aria-label={t('projects:toolbar.zoomAria')}>
      <button
        title={t('projects:toolbar.zoomOut')}
        aria-label={t('projects:toolbar.zoomOut')}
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
        aria-label={t('projects:toolbar.zoomAria')}
        aria-valuetext={zoom + ' px'}
        title={t('projects:toolbar.zoomMinWidth', { zoom })}
      />
      <button
        title={t('projects:toolbar.zoomIn')}
        aria-label={t('projects:toolbar.zoomIn')}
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
  const { t } = useTranslation()
  const { left, right, setLeft, setRight, tagCounts, projects, busy } = useWorkspace()
  const ideNames = [...new Set(projects.flatMap((p) => (p.ideLinks ?? []).map((l) => l.ide)))].sort()
  const sortNames = Object.fromEntries(
    sortKeys.map((key) => [key, t(`projects:library.sorting.${key}`)]),
  ) as Record<SortKey, string>
  const allLabels = Object.fromEntries(
    entries(dropdowns).map(([key, meta]) => [key, t(meta.allKey)]),
  ) as Record<keyof typeof dropdowns, string>
  const options: Record<keyof typeof dropdowns | 'rating' | 'artifacts', [string, string][]> = {
    origin: entries(origins),
    ide: [['__any__', t('projects:toolbar.anyIde')], ...ideNames.map((name): [string, string] => [name, name])],
    stack: [...new Set(projects.flatMap((p) => p.stacks))].sort().map((v): [string, string] => [v, v]),
    risk: entries(risks).map(([key, [name]]): [string, string] => [key, name]),
    age: [
      ['within_1m', t('projects:toolbar.ageWithin1m')],
      ['gt_1m', t('projects:toolbar.ageGt1m')],
      ['gt_6m', t('projects:toolbar.ageGt6m')],
      ['gt_1y', t('projects:toolbar.ageGt1y')],
      ['gt_2y', t('projects:toolbar.ageGt2y')],
      ['gt_3y', t('projects:toolbar.ageGt3y')],
    ],
    rating: ratings.map((n) => [String(n), t('projects:toolbar.ratingAtLeast', { n })]),
    tag: tagCounts.map((entry) => [entry.tag, '#' + entry.tag]),
    artifacts: [['on', t('projects:toolbar.onlyCleanable')]],
  }
  const active = entries(filters).filter(([, v]) => v)
  function change(k: keyof Filters, v: string) {
    setFilters({ ...filters, [k]: v })
  }
  return (
    <>
      <header className="library-tools row">
        <button
          className="icon"
          aria-label={t('projects:toolbar.toggleLeft')}
          title={t('projects:toolbar.toggleLeft')}
          onClick={() => setLeft(!left)}
        >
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
            placeholder={t('projects:toolbar.searchPlaceholder')}
            aria-label={t('projects:toolbar.searchAria')}
          />
          {query ? (
            <button
              aria-label={t('projects:toolbar.clearSearch')}
              onClick={() => {
                search('')
                searchRef.current?.focus()
              }}
            >
              <X />
            </button>
          ) : (
            <kbd>{shortcutLabel('F')}</kbd>
          )}
        </div>
        <span className="tool-divider" aria-hidden="true" />
        <div className="segments view-switch" role="group" aria-label={t('projects:toolbar.viewSwitch')}>
          <button
            title={t('projects:toolbar.grid')}
            aria-label={t('projects:toolbar.grid')}
            aria-pressed={!list}
            onClick={() => setList(false)}
          >
            <LayoutGrid />
          </button>
          <button
            title={t('projects:toolbar.list')}
            aria-label={t('projects:toolbar.list')}
            aria-pressed={list}
            onClick={() => setList(true)}
          >
            <List />
          </button>
        </div>
        <button
          className="icon"
          title={t('projects:toolbar.filter')}
          aria-label={t('projects:toolbar.filter')}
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
            ariaLabel={t('projects:toolbar.sortField')}
            title={t(sortDir === 'asc' ? 'projects:toolbar.sortTitleAsc' : 'projects:toolbar.sortTitleDesc', {
              field: sorting()[sort],
            })}
            align="end"
            options={entries(sorting()).map(([k, v]) => ({ value: k, label: v }))}
            onChange={(v) => sortBy(v as SortKey)}
          />
          <button
            className="icon sort-dir"
            aria-label={t(
              sortDir === 'asc'
                ? 'projects:toolbar.ascending'
                : 'projects:toolbar.descending',
            )}
            title={t(
              sortDir === 'asc'
                ? 'projects:toolbar.ascendingShort'
                : 'projects:toolbar.descendingShort',
            )}
            onClick={flipSortDir}
          >
            {sortDir === 'asc' ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
          </button>
        </div>
        <span className="tool-divider" aria-hidden="true" />
        <button
          className="icon"
          disabled={!count || !!busy}
          title={busy ? translate(`common:busy.${busy}`) : t('projects:toolbar.aiAnalyze')}
          onClick={analyze}
        >
          {busy ? <LoaderCircle className="spin" /> : <Sparkles />}
        </button>
        <button
          className="icon"
          title={t('projects:toolbar.toggleInspector', { shortcut: shortcutLabel('I') })}
          aria-label={t('projects:toolbar.toggleRight')}
          aria-pressed={right}
          onClick={() => setRight(!right)}
        >
          <PanelRight />
        </button>
      </header>
      {expanded && (
        <div className="filter-strip">
          <div className="filter-options row wrap">
            {entries(dropdowns).map(([key, { labelKey, Icon }]) => {
              const label = t(labelKey)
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
                  title={current ? t('projects:toolbar.filterTitle', { label, value: currentLabel }) : label}
                  value={current}
                  displayLabel={currentLabel}
                  options={[
                    { value: '', label: allLabels[key] },
                    ...options[key].map(([v, optionTitle]) => ({ value: v, label: optionTitle })),
                  ]}
                  onChange={(v) => change(key, v)}
                />
              )
            })}
            <div
              role="group"
              aria-label={t('projects:toolbar.ratingGroup')}
              className="filter-pill rating-filter"
              data-active={!!filters.rating}
            >
              {ratings.map((n) => {
                const selected = filters.rating === String(n)
                return (
                  <button
                    key={n}
                    title={selected ? t('projects:toolbar.clearRatingFilter') : t('projects:toolbar.ratingAtLeast', { n })}
                    aria-label={t('projects:toolbar.ratingAria', { n })}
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
              {t('projects:toolbar.onlyCleanable')}
            </button>
          </div>
          {!!active.length && (
            <div className="row wrap chips">
              {active.map(([key, val]) => {
                const label = options[key].find(([k]) => k === val)?.[1] || val
                return (
                  <button
                    key={key}
                    aria-label={t('projects:toolbar.removeFilter', { label })}
                    onClick={() => change(key, '')}
                  >
                    <span className="ellipsis">{label}</span>
                    <X />
                  </button>
                )
              })}
              <button className="link" onClick={() => setFilters(emptyFilters)}>
                <RotateCcw />{t('projects:toolbar.resetFilters')}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}
