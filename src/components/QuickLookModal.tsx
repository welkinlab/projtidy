import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, FileText, GitCommitHorizontal } from 'lucide-react'
import type { ProjectRecord } from '../types'
import { api } from '../lib/api'
import { Dialog } from './Common'
import { ProjectInspector } from './ProjectInspector'
import { useWorkspace } from '../lib/workspace'

function inlineCode(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
      <code key={i} className="md-inline">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  )
}

export function MarkdownPreview({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      i++
      blocks.push(
        <pre key={blocks.length} className="md-code">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      blocks.push(
        <div key={blocks.length} className={'md-h md-h' + level}>
          {inlineCode(heading[2].trim())}
        </div>,
      )
      i++
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, '').trim())
        i++
      }
      blocks.push(
        <ul key={blocks.length} className="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{inlineCode(item)}</li>
          ))}
        </ul>,
      )
      continue
    }
    if (line.trim().startsWith('>')) {
      const quote: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''))
        i++
      }
      blocks.push(
        <blockquote key={blocks.length} className="md-quote">
          {inlineCode(quote.join(' '))}
        </blockquote>,
      )
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>')
    ) {
      para.push(lines[i].trim())
      i++
    }
    blocks.push(
      <p key={blocks.length} className="md-p">
        {inlineCode(para.join(' '))}
      </p>,
    )
  }
  return <div className="md-body">{blocks}</div>
}

export function QuickLookModal({
  p,
  close,
  index,
  total,
  step,
}: {
  p: ProjectRecord
  close: () => void
  index?: number
  total?: number
  step?: (delta: -1 | 1) => void
}) {
  const { t } = useTranslation()
  const [readme, setReadme] = useState<string>()
  const { notice } = useWorkspace()
  useEffect(() => {
    let active = true
    setReadme(undefined)
    api.readme(p.id).then(
      (text) => {
        if (active) setReadme(text || '')
      },
      (error) => {
        if (active) setReadme('__ERR__' + String(error))
      },
    )
    return () => {
      active = false
    }
  }, [p.id])
  useEffect(() => {
    if (!step) return
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (document.querySelector('.cselect-menu')) return
      if (el.matches('input,textarea,select') || el.isContentEditable) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        step?.(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        step?.(1)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [step])
  function dismiss() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    close()
  }
  const hasNav = step && typeof index === 'number' && typeof total === 'number' && total > 1
  return (
    <Dialog wide title={t('projects:quickLook.title', { name: p.name })} close={dismiss}>
      <div className="quick-look">
        <ProjectInspector p={p} quick />
        <section className="scroll readme">
          <div className="row spread readme-head">
            <h3>
              <FileText />
              {t('projects:quickLook.readme')} <small>{t('projects:quickLook.firstChars')}</small>
            </h3>
            {hasNav && (
              <div className="row quick-nav">
                <button
                  className="icon"
                  title={t('projects:quickLook.prev')}
                  disabled={index <= 0}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </button>
                <small>
                  {index + 1} / {total}
                </small>
                <button
                  className="icon"
                  title={t('projects:quickLook.next')}
                  disabled={index >= total - 1}
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
          {readme === undefined ? (
            <p className="muted">{t('projects:quickLook.loading')}</p>
          ) : readme.startsWith('__ERR__') ? (
            <p className="red">{t('projects:quickLook.error', { error: readme.slice(7) })}</p>
          ) : readme ? (
            <MarkdownPreview text={readme} />
          ) : (
            <p className="muted">{t('projects:quickLook.empty')}</p>
          )}
          <div className="readme-commits">
            <h3>
              <GitCommitHorizontal />
              {t('projects:quickLook.recentCommits')}
            </h3>
            {p.git.recentCommitSubjects.slice(0, 8).map((s, i) => (
              <p key={i} className="commit-item">
                {s}
              </p>
            ))}
            {!p.git.recentCommitSubjects.length && <small>{t('projects:quickLook.noCommits')}</small>}
          </div>
        </section>
      </div>
      <footer className="row spread">
        <small className={notice?.bad ? 'red' : ''}>
          {notice?.text || t('projects:quickLook.footerNote')}
        </small>
        <small>{t('projects:quickLook.footerNav')}</small>
      </footer>
    </Dialog>
  )
}
