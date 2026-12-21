import { Layers3, ChevronRight } from 'lucide-react'
import { useWorkspace } from '../lib/workspace'
import { actions, bytes, entries, sum } from '../lib/format'
export function ActionQueueBar() {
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
      <strong>待执行 · {queue.length}</strong>
      <span className="grow">
        {entries(actions).map(([k, v]) => {
          const count = queue.filter((a) => a.action === k).length
          return count ? (
            <span key={k}>
              {v} {count}　
            </span>
          ) : null
        })}
      </span>
      <span className="estimate">预计释放 {bytes(estimate)}</span>
      <button className="link" disabled={!!busy} onClick={() => setQueue([])}>
        清空队列
      </button>
      <button
        className="primary"
        title={dirty ? '请先保存设置或撤销修改' : '仅核对路径'}
        disabled={!!busy || dirty}
        onClick={() => setModal(true)}
      >
        查看队列并预演
        <ChevronRight />
      </button>
    </footer>
  )
}
