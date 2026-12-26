import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown, Undo2, ArrowRight } from 'lucide-react'
import type { ActionLogEntry } from '../types'
import { api, decodeIpcError } from '../lib/api'
import { actions, bytes, entries, sum, time } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { Empty } from './Common'
import { Select } from './Select'

export function LogRow({ log, undo = false }: { log: ActionLogEntry; undo?: boolean }) {
  const { t } = useTranslation()
  const { ask, run, refresh, notify, busy } = useWorkspace()
  function restore() {
    ask({
      title: t('common:history.undoTitle'),
      detail: t('common:history.undoDetail', {
        destination: log.destination,
        source: log.source,
      }),
      label: t('common:history.undoConfirm'),
      accept: () =>
        void run('undoMove', async () => {
          try {
            const result = await api.undo(log.id)
            notify(
              result.status === 'success'
                ? { text: t('common:history.restored') }
                : {
                    text:
                      (result.error && decodeIpcError(result.error)) ||
                      t('common:history.restoreFailed'),
                    bad: true,
                  },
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
    (log.error.startsWith('Skipped') || log.error.startsWith(t('common:history.skippedPrefix')))
  const badgeTone = log.status === 'failed' ? 'red' : skipped ? 'amber' : 'green'
  const badgeLabel =
    log.status === 'failed'
      ? t('common:history.failedStatus')
      : skipped
        ? t('common:history.skippedStatus')
        : t('common:history.successStatus')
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
            {decodeIpcError(log.error)}
          </p>
        )}
      </div>
      {undo && log.action === 'move_project' && log.undoable && log.status === 'success' && (
        <button disabled={!!busy} onClick={restore}>
          <Undo2 />
          {t('common:history.undoMove')}
        </button>
      )}
    </div>
  )
}
export function HistoryView() {
  const { t } = useTranslation()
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
        <h1>{t('common:history.title')}</h1>
        <button disabled={!!busy} onClick={exportIndex}>
          <FileDown />
          {t('common:history.export')}
        </button>
      </div>
      <div className="panel summary">
        <span>
          {t('common:history.total')} <strong>{logs.length}</strong>
        </span>
        <span>
          {t('common:history.success')} <strong>{ok.length}</strong>
        </span>
        <span>
          {t('common:history.freed')}{' '}
          <strong className="green">{bytes(sum(ok, (l) => l.freedBytes))}</strong>
        </span>
      </div>
      <div className="row">
        <Select
          ariaLabel={t('common:history.action')}
          value={action}
          onChange={setAction}
          options={[
            { value: '', label: t('common:history.allActions') },
            ...entries(actions).map(([k, v]) => ({ value: k, label: v })),
          ]}
        />
        <Select
          ariaLabel={t('common:history.status')}
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: t('common:history.allStatuses') },
            { value: 'success', label: t('common:history.successStatus') },
            { value: 'failed', label: t('common:history.failedStatus') },
          ]}
        />
        <small>{t('common:history.trashNote')}</small>
      </div>
      {rows.length ? (
        <div className="panel rows">
          {rows.map((l) => (
            <LogRow key={l.id} log={l} undo />
          ))}
        </div>
      ) : (
        <Empty text={t('common:history.empty')} />
      )}
    </div>
  )
}
