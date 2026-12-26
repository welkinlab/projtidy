import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, ShieldCheck, X, CheckCircle2, AlertCircle, FolderSearch } from 'lucide-react'
import { PANEL_LIMITS, useController, Workspace } from './lib/workspace'
import { api } from './lib/api'
import { isWindows } from './lib/platform'
import { translate } from './i18n'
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
  const { t } = useTranslation()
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
        data-platform={isWindows ? 'windows' : 'macos'}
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
              label={t('common:app.resizeLeft')}
            />
          </>
        )}
        <main>
          {!['projects', 'risks', 'github'].includes(view) && (
            <header className="top row" data-tauri-drag-region>
              <button
                className="icon"
                aria-label={t('common:app.toggleLeft')}
                onClick={() => app.setLeft(!app.left)}
              >
                <PanelLeft />
              </button>
              <h2 data-tauri-drag-region>{views[view]}</h2>
              <div data-tauri-drag-region className="grow" />
              {busy ? (
                <span className="row">
                  <LoaderCircle className="spin" />
                  {translate(`common:busy.${busy}`)}
                </span>
              ) : (
                <small data-tauri-drag-region>
                  {report.scannedAt
                    ? t('common:app.lastScan', { time: time(report.scannedAt) })
                    : t('common:app.notScanned')}
                </small>
              )}
              <span className="row protected" title={t('common:app.previewProtectionTitle')}>
                <ShieldCheck />
                {t('common:app.previewProtection')}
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
                    <h2>{t('common:app.loadFailed')}</h2>
                    <p>{t('common:app.openInDesktop')}</p>
                    <button onClick={app.load}>{t('common:app.retry')}</button>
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
            <button onClick={() => ask(undefined)}>{t('common:app.cancel')}</button>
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
                  <FolderSearch />
                  {t(isWindows ? 'common:app.revealInExplorer' : 'common:app.revealInFinder')}
                </button>
              </>
            )}
          </div>
          <button className="icon" aria-label={t('common:app.closeNotice')} onClick={() => notify(undefined)}>
            <X />
          </button>
        </div>
      )}
    </Workspace.Provider>
  )
}
