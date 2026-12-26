import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, RefreshCw, X, ShieldCheck, LoaderCircle, FileDown, AppWindow } from 'lucide-react'
import type { ExecutionReport, PlannedAction } from '../types'
import { api, decodeIpcError } from '../lib/api'
import { isWindows } from '../lib/platform'
import { actions, bytes, ideLinkStatus, sum } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { Dialog, RiskTags } from './Common'
import { LogRow } from './HistoryView'

export function ConfirmModal() {
  const { t } = useTranslation()
  const { queue, setQueue, setModal, refresh, go, busy, exportIndex, notice } = useWorkspace()
  const [preview, setPreview] = useState<{ queue: PlannedAction[]; report: ExecutionReport }>()
  const [result, setResult] = useState<ExecutionReport>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [checked, confirm] = useState(false)
  const [cleanIdeLinks, setCleanIdeLinks] = useState(true)
  const [working, setWorking] = useState(false)
  const sending = useRef(false)
  const close = () => setModal(false)
  function invalidate() {
    confirm(false)
    setPreview(undefined)
    setError('')
  }
  useEffect(() => {
    if (result || !queue.length || sending.current) return
    let active = true
    invalidate()
    api
      .preview(queue)
      .then((report) => {
        if (!active) return
        if (
          !report.dryRun ||
          report.items.length !== queue.length ||
          report.items.some((i, n) => i.projectId !== queue[n].projectId || i.action !== queue[n].action)
        ) {
          setError(t('common:confirm.previewMismatch'))
          return
        }
        setPreview({ queue, report })
      })
      .catch((e) => {
        if (active) setError(decodeIpcError(e))
      })
    return () => {
      active = false
    }
  }, [queue, revision, result, t])
  const report = preview?.queue === queue ? preview.report : undefined
  const items = report?.items ?? []
  const conflict = items.some((i) => i.conflict !== null)
  const hasTrashIdeLinks = items.some(
    (i) => i.action === 'trash_project' && (i.ideLinks ?? []).length > 0,
  )
  const canExecute = !!report && !!items.length && !conflict && checked && !error && !working && !busy
  function remove(ids: string[]) {
    invalidate()
    const next = queue.filter((a) => !ids.includes(a.projectId))
    setQueue(next)
    if (!next.length) close()
  }
  async function execute() {
    if (!canExecute || sending.current) return
    sending.current = true
    setWorking(true)
    try {
      const outcome = await api.execute(
        queue.map((a, i) => ({
          ...a,
          riskConfirmed: items[i].requiresConfirmation && checked,
          cleanIdeLinks: a.action === 'trash_project' ? cleanIdeLinks : false,
        })),
        false,
      )
      setResult(outcome)
      setQueue([])
    } catch (e) {
      invalidate()
      setError(t('common:confirm.aborted', { error: decodeIpcError(e) }))
    } finally {
      try {
        await refresh()
      } catch (e) {
        setError(t('common:confirm.refreshFailed', { error: decodeIpcError(e) }))
      }
      sending.current = false
      setWorking(false)
    }
  }
  const failures = result?.logs.some((l) => l.status === 'failed' && l.action !== 'clean_ide_record')
  return (
    <Dialog wide={!result} locked={working} close={close} title={t(result ? 'common:confirm.titleResult' : 'common:confirm.titlePreview')}>
      <div className="modal-body scroll">
        {error && <div className="danger">{error}</div>}
        {result ? (
          <>
            <h3>
              {t(failures ? 'common:confirm.resultFailed' : 'common:confirm.resultDone')} ·{' '}
              {t('common:confirm.resultSummary', {
                count: result.logs.length,
                size: bytes(sum(result.logs, (l) => l.freedBytes)),
              })}
            </h3>
            {result.logs.map((log) => (
              <LogRow key={log.id} log={log} />
            ))}
            {notice?.path && <code>{notice.path}</code>}
            {notice?.bad && <p className="red">{notice.text}</p>}
          </>
        ) : (
          <>
            <p className="row muted">
              <ShieldCheck />
              {t(isWindows ? 'common:confirm.previewNoteWin' : 'common:confirm.previewNote')}
            </p>
            {!report && !error && (
              <p className="row">
                <LoaderCircle className="spin" />
                {t('common:confirm.rescanning')}
              </p>
            )}
            {conflict && (
              <div className="danger row spread">
                {t('common:confirm.conflicts')}
                <button
                  disabled={working}
                  onClick={() =>
                    remove(items.filter((i) => i.conflict !== null).map((i) => i.projectId))
                  }
                >
                  {t('common:confirm.removeConflicts')}
                </button>
              </div>
            )}
            {items.map((i) => (
              <article
                key={i.projectId}
                className={
                  'preview ' + (i.conflict ? 'danger' : i.requiresConfirmation ? 'warning' : 'panel')
                }
              >
                <div className="row spread">
                  <h3>
                    {t('common:confirm.itemTitle', {
                      action: actions[i.action],
                      size: bytes(i.estimatedBytes),
                    })}
                  </h3>
                  <button
                    className="icon"
                    aria-label={t('common:confirm.removeFromQueue')}
                    title={t('common:confirm.removeFromQueue')}
                    disabled={working}
                    onClick={() => remove([i.projectId])}
                  >
                    <X />
                  </button>
                </div>
                <code>{i.source}</code>
                {i.destination && (
                  <div className="row">
                    <ArrowRight />
                    <code>{i.destination}</code>
                  </div>
                )}
                {i.action === 'trash_project' && <strong className="red">{t('common:confirm.trashWhole')}</strong>}
                {i.action === 'trash_project' && !!(i.ideLinks ?? []).length && (
                  <div className="preview-ide-links">
                    <div className="row preview-ide-head">
                      <AppWindow />
                      <span>{t('common:confirm.ideRecords')}</span>
                    </div>
                    <div className="preview-ide-list">
                      {i.ideLinks.map((link) => {
                        const status = ideLinkStatus(link)
                        return (
                          <div
                            key={link.ide + ':' + link.recordId}
                            className="row spread preview-ide-row"
                            title={link.note}
                          >
                            <div className="row">
                              <strong className="ide-record-name">{link.ide}</strong>
                              <small className={link.activeAgents > 0 ? 'red' : 'muted'}>
                                {link.note}
                              </small>
                            </div>
                            <span className={'tag ' + status.tone}>{status.label}</span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {i.action === 'ignore' && <small>{t('common:confirm.ignoreNote')}</small>}
                {!!i.artifacts.length && (
                  <div>
                    {t('common:confirm.artifactsTrash')}
                    {i.artifacts.map((a) => (
                      <div key={a.path} className="row spread">
                        <code>{a.path}</code>
                        <small>{bytes(a.bytes)}</small>
                      </div>
                    ))}
                  </div>
                )}
                <RiskTags flags={i.risks} />
                {i.conflict && (
                  <strong className="red">
                    {t('common:confirm.conflict', { reason: decodeIpcError(i.conflict) })}
                  </strong>
                )}
              </article>
            ))}
          </>
        )}
      </div>
      <footer>
        {result ? (
          <div className="row spread">
            <button disabled={working || !!busy} onClick={exportIndex}>
              <FileDown />
              {t('common:confirm.exportIndex')}
            </button>
            <div className="row">
              <button
                disabled={working}
                onClick={() => {
                  close()
                  go('history')
                }}
              >
                {t('common:confirm.goHistory')}
              </button>
              <button className="primary" disabled={working} onClick={close}>
                {t('common:app.close')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {hasTrashIdeLinks && (
              <div className="clean-ide-option">
                <label className="check-ide">
                  <input
                    type="checkbox"
                    disabled={!report || conflict || working}
                    checked={cleanIdeLinks}
                    onChange={(e) => setCleanIdeLinks(e.target.checked)}
                  />
                  {t('common:confirm.cleanIdeOption')}
                </label>
                <small className="muted">{t('common:confirm.cleanIdeNote')}</small>
              </div>
            )}
            <label className="check-risk">
              <input
                type="checkbox"
                disabled={!report || conflict || working}
                checked={checked}
                onChange={(e) => confirm(e.target.checked)}
              />
              {t('common:confirm.riskCheck')}
            </label>
            <div className="row">
              <strong className="grow">
                {t('common:confirm.queueSummary', {
                  count: queue.length,
                  size: report ? bytes(sum(items, (i) => i.estimatedBytes)) : '—',
                })}
              </strong>
              <button
                className="primary"
                disabled={working || (!report && !error)}
                onClick={() => {
                  invalidate()
                  setRevision((n) => n + 1)
                }}
              >
                <RefreshCw />
                {t('common:confirm.refreshPreview')}
              </button>
              <button className="danger-btn" disabled={!canExecute} onClick={execute}>
                {working ? (
                  <>
                    <LoaderCircle className="spin" />
                    {t('common:confirm.executing')}
                  </>
                ) : (
                  t('common:confirm.execute')
                )}
              </button>
            </div>
          </>
        )}
      </footer>
    </Dialog>
  )
}
