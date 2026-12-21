import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'

export type SelectOption = {
  value: string
  label: string
  hint?: string
  dotColor?: string
  disabled?: boolean
}

export type SelectProps = {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel: string
  title?: string
  disabled?: boolean
  className?: string
  /**
   * Visual variant:
   * - 'control' (default): standard form/inspector/dock control
   * - 'pill': filter bar pill (supports prefix icon + active highlight)
   * - 'ghost': borderless compact trigger for toolbar sort / BatchBar
   */
  variant?: 'control' | 'pill' | 'ghost'
  /** Fixed text shown inside trigger (useful for filter pills or action triggers) */
  displayLabel?: string
  /** Leading icon or node inside trigger */
  prefix?: ReactNode
  /** Active highlight state (e.g., when a filter pill has a non-empty value) */
  active?: boolean
  /** Horizontal alignment preference relative to trigger */
  align?: 'start' | 'end' | 'auto'
  /** Action dropdown: selecting triggers onChange without persisting checkmark state */
  actionMode?: boolean
  /** Minimum width for the floating menu */
  menuMinWidth?: number
}

type MenuPos = {
  left: number
  top?: number
  bottom?: number
  minWidth: number
  maxHeight: number
  placement: 'top' | 'bottom'
  ready: boolean
}

const GAP = 5
const MARGIN = 8
const MAX_MENU_HEIGHT = 280

function findEnabledIndex(options: SelectOption[], from: number, dir: 1 | -1): number {
  const len = options.length
  if (!len) return -1
  let idx = from
  for (let step = 0; step < len; step++) {
    if (idx < 0) idx = len - 1
    else if (idx >= len) idx = 0
    if (!options[idx].disabled) return idx
    idx += dir
  }
  return -1
}

function firstEnabled(options: SelectOption[]): number {
  return options.findIndex((o) => !o.disabled)
}

function lastEnabled(options: SelectOption[]): number {
  for (let i = options.length - 1; i >= 0; i--) {
    if (!options[i].disabled) return i
  }
  return -1
}

export function Select({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  title,
  disabled = false,
  className = '',
  variant = 'control',
  displayLabel,
  prefix,
  active = false,
  align = 'auto',
  actionMode = false,
  menuMinWidth,
}: SelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  const [highlighted, setHighlighted] = useState(-1)
  const [pos, setPos] = useState<MenuPos>({
    left: 0,
    top: 0,
    minWidth: menuMinWidth ?? 0,
    maxHeight: MAX_MENU_HEIGHT,
    placement: 'bottom',
    ready: false,
  })

  const selectedOption = actionMode ? undefined : options.find((o) => o.value === value)
  const shownLabel = displayLabel ?? selectedOption?.label ?? placeholder ?? ''
  const showTriggerDot = !displayLabel && !actionMode && !!selectedOption?.dotColor

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false)
    setPos((prev) => (prev.ready ? { ...prev, ready: false } : prev))
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
    }
  }, [])

  const openMenu = useCallback(
    (prefer: 'selected' | 'first' | 'last' = 'selected') => {
      if (disabled || triggerRef.current?.matches(':disabled')) return
      const dialog = triggerRef.current?.closest('dialog[open]') as HTMLElement | null
      setPortalTarget(dialog ?? document.body)

      let startIdx = -1
      if (prefer === 'first') {
        startIdx = firstEnabled(options)
      } else if (prefer === 'last') {
        startIdx = lastEnabled(options)
      } else {
        const selIdx = actionMode ? -1 : options.findIndex((o) => o.value === value && !o.disabled)
        startIdx = selIdx !== -1 ? selIdx : firstEnabled(options)
      }
      setHighlighted(startIdx)
      setPos((prev) => ({ ...prev, ready: false }))
      setOpen(true)
    },
    [actionMode, disabled, options, value],
  )

  const commitIndex = useCallback(
    (idx: number) => {
      const opt = options[idx]
      if (!opt || opt.disabled) return
      closeMenu(true)
      if (actionMode || opt.value !== value) {
        onChange(opt.value)
      }
    },
    [actionMode, closeMenu, onChange, options, value],
  )

  // Close if disabled changes to true while open
  useEffect(() => {
    if (disabled && open) closeMenu(false)
  }, [disabled, open, closeMenu])

  // Compute menu placement with viewport collision flipping
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return

    const tRect = trigger.getBoundingClientRect()
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const maxAllowedW = Math.max(120, viewportW - MARGIN * 2)
    const minW = Math.min(maxAllowedW, Math.max(Math.ceil(tRect.width), menuMinWidth ?? 0))
    const naturalW = Math.min(maxAllowedW, Math.max(minW, Math.ceil(menu.offsetWidth)))
    const naturalH = Math.ceil(menu.scrollHeight) + 2 // border compensation

    const spaceBelow = viewportH - tRect.bottom - GAP - MARGIN
    const spaceAbove = tRect.top - GAP - MARGIN
    const desiredH = Math.min(MAX_MENU_HEIGHT, naturalH)
    const flipTop = spaceBelow < desiredH && spaceAbove > spaceBelow
    const placement: 'top' | 'bottom' = flipTop ? 'top' : 'bottom'
    const availH = flipTop ? spaceAbove : spaceBelow
    const maxHeight = Math.max(88, Math.min(MAX_MENU_HEIGHT, availH))

    let left = align === 'end' ? tRect.right - naturalW : tRect.left
    if (align === 'auto' && left + naturalW > viewportW - MARGIN) {
      left = tRect.right - naturalW
    }
    left = Math.max(MARGIN, Math.min(left, viewportW - naturalW - MARGIN))

    setPos({
      left,
      top: placement === 'bottom' ? Math.round(tRect.bottom + GAP) : undefined,
      bottom: placement === 'top' ? Math.round(viewportH - tRect.top + GAP) : undefined,
      minWidth: minW,
      maxHeight,
      placement,
      ready: true,
    })
  }, [open, options.length, align, menuMinWidth])

  // Keep highlighted option scrolled into view
  useEffect(() => {
    if (!open || highlighted < 0) return
    const el = menuRef.current?.querySelector<HTMLElement>(`[data-opt-index="${highlighted}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, highlighted])

  // Outside click, scroll, resize, blur, and capture keyboard handlers
  useEffect(() => {
    if (!open) return

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      closeMenu(false)
    }
    const onResize = () => closeMenu(false)
    const onBlur = () => closeMenu(false)
    const onScroll = (e: Event) => {
      const target = e.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      closeMenu(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeMenu(true)
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        setHighlighted((prev) => findEnabledIndex(options, prev < 0 ? 0 : prev + 1, 1))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        setHighlighted((prev) =>
          findEnabledIndex(options, prev < 0 ? options.length - 1 : prev - 1, -1),
        )
        return
      }
      if (e.key === 'Home') {
        e.preventDefault()
        e.stopPropagation()
        setHighlighted(firstEnabled(options))
        return
      }
      if (e.key === 'End') {
        e.preventDefault()
        e.stopPropagation()
        setHighlighted(lastEnabled(options))
        return
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        e.stopPropagation()
        if (highlighted >= 0 && !options[highlighted]?.disabled) {
          commitIndex(highlighted)
        } else {
          closeMenu(true)
        }
        return
      }
      if (e.key === 'Tab') {
        closeMenu(false)
      }
    }

    window.addEventListener('mousedown', onDown)
    window.addEventListener('resize', onResize)
    window.addEventListener('blur', onBlur)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, closeMenu, commitIndex, highlighted, options])

  function onTriggerKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (open || disabled) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      openMenu('selected')
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      openMenu('last')
    }
  }

  const triggerClass = [
    'cselect-trigger',
    `cselect-${variant}`,
    variant === 'pill' ? 'filter-pill' : '',
    active ? 'is-active' : '',
    open ? 'is-open' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const menuStyle: CSSProperties = {
    left: pos.left,
    top: pos.top,
    bottom: pos.bottom,
    minWidth: pos.minWidth || undefined,
    maxHeight: pos.maxHeight,
    visibility: pos.ready ? 'visible' : 'hidden',
  }

  const activeOptId =
    open && highlighted >= 0 ? `${listboxId}-opt-${highlighted}` : undefined

  const menu = open && portalTarget
    ? createPortal(
        <div
          ref={menuRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          data-placement={pos.placement}
          className="cselect-menu"
          style={menuStyle}
        >
          {options.map((opt, idx) => {
            const isSelected = !actionMode && opt.value === value
            const isHighlighted = idx === highlighted
            return (
              <button
                key={`${opt.value}-${idx}`}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                tabIndex={-1}
                disabled={opt.disabled}
                aria-selected={isSelected}
                data-opt-index={idx}
                data-selected={isSelected || undefined}
                data-highlighted={isHighlighted || undefined}
                className="cselect-opt"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => {
                  if (!opt.disabled) setHighlighted(idx)
                }}
                onClick={() => commitIndex(idx)}
              >
                {opt.dotColor && (
                  <span
                    className="cselect-dot"
                    style={{ background: opt.dotColor }}
                    aria-hidden="true"
                  />
                )}
                <span className="cselect-opt-label ellipsis">{opt.label}</span>
                {opt.hint && <span className="cselect-opt-hint ellipsis">{opt.hint}</span>}
                {!actionMode && (
                  <span className="cselect-check" aria-hidden="true">
                    {isSelected && <Check />}
                  </span>
                )}
              </button>
            )
          })}
        </div>,
        portalTarget,
      )
    : null

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptId}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        data-active={active || undefined}
        className={triggerClass}
        onClick={() => (open ? closeMenu(false) : openMenu('selected'))}
        onKeyDown={onTriggerKeyDown}
      >
        {prefix}
        {showTriggerDot && (
          <span
            className="cselect-dot"
            style={{ background: selectedOption!.dotColor }}
            aria-hidden="true"
          />
        )}
        <span className="cselect-label ellipsis">{shownLabel}</span>
        <ChevronDown className="cselect-chevron" aria-hidden="true" />
      </button>
      {menu}
    </>
  )
}
