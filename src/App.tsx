import type { CSSProperties } from 'react'
import { LoaderCircle, ShieldCheck, X, CheckCircle2, AlertCircle, FolderSearch } from 'lucide-react'
import { PANEL_LIMITS, useController, Workspace } from './lib/workspace'
import { api } from './lib/api'
import { time, views } from './lib/format'
import { Sidebar } from './components/Sidebar'
import { OverviewView } from './components/OverviewView'
import { ProjectsView } from './components/ProjectsView'
import { GitHubView } from './components/GitHubView'
import { PanelLeft } from 'lucide-react'
import { HistoryView } from './components/HistoryView'
import { SettingsView } from './components/SettingsView'
import { ActionQueueBar } from './components/ActionQueueBar'
import { ConfirmModal } from './components/ConfirmModal'
import { Dialog, ResizeHandle } from './components/Common'

const pages = {
  overview: OverviewView,
  projects: ProjectsView,
  risks: ProjectsView,
  github: GitHubView,
  history: HistoryView,
  settings: SettingsView,
}
export default function App() {
  const app = useController()
  const { view, busy, config, report, prompt, ask, notice, notify, modal } = app
  const Page = pages[view]
  const maxLeft = Math.min(
    PANEL_LIMITS.left.max,
    Math.max(
      PANEL_LIMITS.left.min,
      window.innerWidth - (app.right && ['projects', 'risks', 'github'].includes(view) ? app.rightWidth : 0) - PANEL_LIMITS.minCanvas,
    ),
  )
  return (
    <Workspace.Provider value={app}>
      <div
        className={'shell ' + (!app.left ? 'no-left' : '')}
        style={
          {
            '--left-width': app.leftWidth + 'px',
            '--right-width': app.rightWidth + 'px',
          } as CSSProperties
        }
      >
        {app.left && (
          <>
            <Sidebar />
            <ResizeHandle
              side="left"
              value={app.leftWidth}
              min={PANEL_LIMITS.left.min}
              max={maxLeft}
              def={PANEL_LIMITS.left.def}
              onChange={app.setLeftWidth}
              label="调整左侧导航栏宽度"
            />
          </>
        )}
        <main>
          {!['projects', 'risks', 'github'].includes(view) && (
            <header className="top row" data-tauri-drag-region>
              <button className="icon" aria-label="切换左栏" onClick={() => app.setLeft(!app.left)}>
                <PanelLeft />
              </button>
              <h2 data-tauri-drag-region>{views[view]}</h2>
              <div data-tauri-drag-region className="grow" />
              {busy ? (
                <span className="row">
                  <LoaderCircle className="spin" />
                  {busy}
                </span>
              ) : (
                <small data-tauri-drag-region>
                  {report.scannedAt ? '上次扫描 · ' + time(report.scannedAt) : '尚未扫描'}
                </small>
              )}
              <span className="row protected" title="整理前必须先预演并确认">
                <ShieldCheck />
                预演保护
              </span>
            </header>
          )}
          <div className="content">
            {config ? (
              <Page key={view + JSON.stringify(app.target)} />
            ) : (
              <div className="empty">
                {busy ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <>
                    <h2>无法加载工作区</h2>
                    <p>请在 ProjTidy 桌面应用中打开工作台。</p>
                    <button onClick={app.load}>重试</button>
                  </>
                )}
              </div>
            )}
          </div>
          <ActionQueueBar />
        </main>
      </div>
      {modal && <ConfirmModal />}
      {prompt && (
        <Dialog title={prompt.title} close={() => ask(undefined)}>
          <p className="prompt">{prompt.detail}</p>
          <footer className="row end">
            <button onClick={() => ask(undefined)}>取消</button>
            <button
              className="primary"
              onClick={() => {
                ask(undefined)
                prompt.accept()
              }}
            >
              {prompt.label}
            </button>
          </footer>
        </Dialog>
      )}
      {notice && !modal && (
        <div role="status" className="toast row">
          {notice.bad ? <AlertCircle className="red" /> : <CheckCircle2 className="green" />}
          <div className="grow">
            {notice.text}
            {notice.path && (
              <>
                <code>{notice.path}</code>
                <button className="link" onClick={() => api.reveal(notice.path!).catch(app.fail)}>
                  <FolderSearch />在 Finder 中显示
                </button>
              </>
            )}
          </div>
          <button className="icon" aria-label="关闭通知" onClick={() => notify(undefined)}>
            <X />
          </button>
        </div>
      )}
    </Workspace.Provider>
  )
}
