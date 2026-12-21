import { useEffect, useRef, useState } from 'react'
import { ArrowRight, RefreshCw, X, ShieldCheck, LoaderCircle, FileDown, AppWindow } from 'lucide-react'
import type { ExecutionReport, PlannedAction } from '../types'
import { api } from '../lib/api'
import { actions, bytes, ideLinkStatus, sum } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import { Dialog, RiskTags } from './Common'
import { LogRow } from './HistoryView'

export function ConfirmModal() {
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
          setError('预演结果与队列不一致，请刷新。')
          return
        }
        setPreview({ queue, report })
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
    }
  }, [queue, revision, result])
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
      setError('执行中止，请核对日志并重新预演。' + String(e))
    } finally {
      try {
        await refresh()
      } catch (e) {
        setError('刷新缓存失败，请核对操作日志。' + String(e))
      }
      sending.current = false
      setWorking(false)
    }
  }
  const failures = result?.logs.some((l) => l.status === 'failed' && l.action !== 'clean_ide_record')
  return (
    <Dialog wide={!result} locked={working} close={close} title={result ? '执行结果' : '队列预演 · Dry-Run'}>
      <div className="modal-body scroll">
        {error && <div className="danger">{error}</div>}
        {result ? (
          <>
            <h3>
              {failures ? '执行遇到错误，后续项目已停止' : '执行完成'} · {result.logs.length} 条记录 ·
              可释放 {bytes(sum(result.logs, (l) => l.freedBytes))}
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
              以下为预演，不会修改文件。清理项进入 macOS 废纸篓，可通过 Finder 放回原处。
            </p>
            {!report && !error && (
              <p className="row">
                <LoaderCircle className="spin" />
                正在重新扫描并核对路径…
              </p>
            )}
            {conflict && (
              <div className="danger row spread">
                请先处理所有冲突。
                <button
                  disabled={working}
                  onClick={() =>
                    remove(items.filter((i) => i.conflict !== null).map((i) => i.projectId))
                  }
                >
                  移除全部冲突项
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
                    {actions[i.action]} · 预计释放 {bytes(i.estimatedBytes)}
                  </h3>
                  <button
                    className="icon"
                    aria-label="从队列移除"
                    title="从队列移除"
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
                {i.action === 'trash_project' && <strong className="red">整个项目将移入废纸篓</strong>}
                {i.action === 'trash_project' && !!(i.ideLinks ?? []).length && (
                  <div className="preview-ide-links">
                    <div className="row preview-ide-head">
                      <AppWindow />
                      <span>关联 IDE 记录</span>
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
                {i.action === 'ignore' && <small>从盘点结果中隐藏，不修改项目文件。</small>}
                {!!i.artifacts.length && (
                  <div>
                    将移入废纸篓的产物
                    {i.artifacts.map((a) => (
                      <div key={a.path} className="row spread">
                        <code>{a.path}</code>
                        <small>{bytes(a.bytes)}</small>
                      </div>
                    ))}
                  </div>
                )}
                <RiskTags flags={i.risks} />
                {i.conflict && <strong className="red">冲突 · {i.conflict}</strong>}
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
              导出 INDEX.md
            </button>
            <div className="row">
              <button
                disabled={working}
                onClick={() => {
                  close()
                  go('history')
                }}
              >
                前往操作日志
              </button>
              <button className="primary" disabled={working} onClick={close}>
                关闭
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
                  移入废纸篓后同步清理关联 IDE 中的项目记录
                </label>
                <small className="muted">
                  Orca 走官方侧边栏隐藏接口；JetBrains / VS Code / Trae 仅在未运行时备份后清理，运行中将自动跳过以防损坏配置
                </small>
              </div>
            )}
            <label className="check-risk">
              <input
                type="checkbox"
                disabled={!report || conflict || working}
                checked={checked}
                onChange={(e) => confirm(e.target.checked)}
              />
              我已逐项核对上述路径与风险提示，理解归档移动与废纸篓影响
            </label>
            <div className="row">
              <strong className="grow">
                {queue.length} 项 · 预计释放 {report ? bytes(sum(items, (i) => i.estimatedBytes)) : '—'}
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
                仅刷新预演（不改文件）
              </button>
              <button className="danger-btn" disabled={!canExecute} onClick={execute}>
                {working ? (
                  <>
                    <LoaderCircle className="spin" />
                    正在执行…
                  </>
                ) : (
                  '正式执行'
                )}
              </button>
            </div>
          </>
        )}
      </footer>
    </Dialog>
  )
}
