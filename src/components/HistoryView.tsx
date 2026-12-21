import { useState } from 'react'
import { FileDown, Undo2, ArrowRight } from 'lucide-react'
import type { ActionLogEntry } from '../types'
import { api } from '../lib/api'
import { actions, bytes, entries, sum, time } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { Empty } from './Common'
import { Select } from './Select'

export function LogRow({ log, undo = false }: { log: ActionLogEntry; undo?: boolean }) {
  const { ask, run, refresh, notify, busy } = useWorkspace()
  function restore() {
    ask({
      title: '确认撤销这次移动？',
      detail:
        '将项目从\n' +
        log.destination +
        '\n还原至\n' +
        log.source +
        '\n\n原路径被占用时会停止。此前送入废纸篓的产物需单独放回。',
      label: '确认还原',
      accept: () =>
        void run('撤销移动', async () => {
          try {
            const result = await api.undo(log.id)
            notify(
              result.status === 'success'
                ? { text: '项目已还原' }
                : { text: result.error || '还原失败', bad: true },
            )
          } finally {
            await refresh()
          }
        }),
    })
  }
  const skipped =
    log.action === 'clean_ide_record' &&
    log.status === 'success' &&
    !!log.error &&
    log.error.startsWith('跳过')
  const badgeTone = log.status === 'failed' ? 'red' : skipped ? 'amber' : 'green'
  const badgeLabel = log.status === 'failed' ? '失败' : skipped ? '已跳过' : '成功'
  return (
    <div className="record">
      <div className="grow">
        <div className="row wrap">
          <strong>{actions[log.action]}</strong>
          <span className={'tag ' + badgeTone}>{badgeLabel}</span>
          <small>{time(log.timestamp)}</small>
          {!!log.freedBytes && <span className="green">{bytes(log.freedBytes)}</span>}
        </div>
        <code>{log.source}</code>
        {log.destination && (
          <div className="row">
            <ArrowRight />
            <code>{log.destination}</code>
          </div>
        )}
        {log.error && (
          <p className={log.status === 'failed' ? 'red' : skipped ? 'amber' : 'muted'}>
            {log.error}
          </p>
        )}
      </div>
      {undo && log.action === 'move_project' && log.undoable && log.status === 'success' && (
        <button disabled={!!busy} onClick={restore}>
          <Undo2 />
          撤销移动
        </button>
      )}
    </div>
  )
}
export function HistoryView() {
  const { logs, exportIndex, busy } = useWorkspace()
  const [action, setAction] = useState(''),
    [status, setStatus] = useState('')
  const rows = logs
    .filter((l) => (!action || l.action === action) && (!status || l.status === status))
    .reverse()
  const ok = logs.filter((l) => l.status === 'success')
  return (
    <div className="page">
      <div className="row spread">
        <h1>执行记录</h1>
        <button disabled={!!busy} onClick={exportIndex}>
          <FileDown />
          导出 INDEX.md
        </button>
      </div>
      <div className="panel summary">
        <span>
          总记录 <strong>{logs.length}</strong>
        </span>
        <span>
          成功 <strong>{ok.length}</strong>
        </span>
        <span>
          累计可释放 <strong className="green">{bytes(sum(ok, (l) => l.freedBytes))}</strong>
        </span>
      </div>
      <div className="row">
        <Select
          ariaLabel="动作"
          value={action}
          onChange={setAction}
          options={[
            { value: '', label: '全部动作' },
            ...entries(actions).map(([k, v]) => ({ value: k, label: v })),
          ]}
        />
        <Select
          ariaLabel="状态"
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: '全部状态' },
            { value: 'success', label: '成功' },
            { value: 'failed', label: '失败' },
          ]}
        />
        <small>移入废纸篓后，实际空间取决于后续清空情况。</small>
      </div>
      {rows.length ? (
        <div className="panel rows">
          {rows.map((l) => (
            <LogRow key={l.id} log={l} undo />
          ))}
        </div>
      ) : (
        <Empty text="暂无对应操作记录" />
      )}
    </div>
  )
}
