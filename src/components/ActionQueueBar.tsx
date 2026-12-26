import { useTranslation } from 'react-i18next'
import { Layers3, ChevronRight } from 'lucide-react'
import { useWorkspace } from '../lib/workspace'
import { actions, bytes, entries, sum } from '../lib/format'
export function ActionQueueBar() {
  const { t } = useTranslation()
  const { queue, setQueue, setModal, projects, busy, dirty } = useWorkspace()
  if (!queue.length) return null
  const estimate = sum(queue, (a) => {
    const p = projects.find((p) => p.id === a.projectId)
    if (!p) return 0
    return a.action === 'trash_project'
      ? p.totalBytes
      : sum(
          p.artifacts.filter((i) => a.artifactPaths.includes(i.path)),
          (i) => i.bytes,
        )
  })
  return (
    <footer className="queue row">
      <Layers3 />
      <strong>{t('common:queue.pendingCount', { count: queue.length })}</strong>
      <span className="grow">
        {entries(actions).map(([k, v]) => {
          const count = queue.filter((a) => a.action === k).length
          return count ? (
            <span key={k}>
              {v} {count}{' '}
            </span>
          ) : null
        })}
      </span>
      <span className="estimate">{t('common:queue.estimated', { size: bytes(estimate) })}</span>
      <button className="link" disabled={!!busy} onClick={() => setQueue([])}>
        {t('common:queue.clear')}
      </button>
      <button
        className="primary"
        title={dirty ? t('common:queue.saveFirst') : t('common:queue.previewOnly')}
        disabled={!!busy || dirty}
        onClick={() => setModal(true)}
      >
        {t('common:queue.viewPreview')}
        <ChevronRight />
      </button>
    </footer>
  )
}
