import { useState, lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowUpRight,
  ChevronRight,
  ScanLine,
  FolderClosed,
  ShieldAlert,
  ShieldCheck,
  HardDrive,
  Layers,
  Boxes,
  Copy,
  Trash2,
  ListFilter,
  SlidersHorizontal,
  ChartNoAxesColumn,
} from 'lucide-react'
import { api } from '../lib/api'
import { isWindows } from '../lib/platform'
import { ago, bytes, groups, plan, sum, byGroup } from '../lib/format'
import { useWorkspace } from '../lib/workspace'

const Charts = lazy(() => import('./SpaceCharts'))
function Warnings() {
  const { t } = useTranslation()
  const {
    report: { warnings },
    fail,
  } = useWorkspace()
  const [expanded, toggle] = useState(false)
  if (!warnings.length) return null
  const denied = warnings.filter((w) => w.kind === 'permission_denied')
  return (
    <section className="warning">
      <div className="row spread">
        <div className="row">
          <ShieldAlert />
          <strong>{t('projects:overview.warningsCount', { count: warnings.length })}</strong>
        </div>
        <div className="row small">
          {denied.length > 0 && (
            <button onClick={() => api.privacy().catch(fail)}>
              {t('projects:overview.openPrivacy')}
              <ArrowUpRight />
            </button>
          )}
          <button onClick={() => toggle(!expanded)}>
            {expanded ? t('projects:overview.collapse') : t('projects:overview.expandAll')}
          </button>
        </div>
      </div>
      {!!denied.length && (
        <p>{t('projects:overview.accessDenied', { paths: denied.map((w) => w.path).join(', ') })}</p>
      )}
      {expanded && (
        <div className="warning-list">
          {warnings.map((w, i) => (
            <p key={i}>
              <code>{w.path}</code> · {w.reason}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
function Welcome() {
  const { t } = useTranslation()
  const { config, go, scan, busy, report } = useWorkspace()
  const roots = config!.scanRoots.filter((r) => r.enabled)
  return (
    <div className="welcome">
      <div className="intro">
        <div className="folder-art" aria-hidden>
          <i />
          <i />
          <i />
          <ScanLine />
        </div>
        <h1>
          {report.scannedAt
            ? t('projects:overview.welcomeTitleEmpty')
            : t('projects:overview.welcomeTitleNew')}
        </h1>
        <p>
          {t('projects:overview.welcomeDesc1')}
          <br />
          {t('projects:overview.welcomeDesc2')}
        </p>
        <button className="primary large" disabled={!!busy || !roots.length} onClick={scan}>
          <ScanLine />
          {busy ? t('common:busy.scan') : t('projects:overview.startScan')}
        </button>
      </div>
      <section className="panel roots">
        <div className="row spread">
          <h3>
            {t('projects:overview.scanScope')}{' '}
            <small>{t('projects:overview.dirsCount', { count: roots.length })}</small>
          </h3>
          <button className="link" onClick={() => go('settings')}>
            <SlidersHorizontal />
            {t('projects:overview.adjustRange')}
          </button>
        </div>
        {byGroup(roots, (r) => r.group).map(([key, items]) => (
          <div className="root-line" key={key}>
            <FolderClosed />
            <strong>{groups[items[0].group]}</strong>
            <span title={items.map((r) => r.path).join('\n')}>
              {items.map((r) => r.label).join(', ')}
            </span>
          </div>
        ))}
        {!roots.length && <p>{t('projects:overview.rootsEmpty')}</p>}
      </section>
      <div className="row hint">
        <ShieldCheck />
        {t(isWindows ? 'projects:overview.hintWin' : 'projects:overview.hint')}
      </div>
    </div>
  )
}

export function OverviewView() {
  const { t } = useTranslation()
  const { projects, flagged, duplicates, go, enqueue, report } = useWorkspace()
  const clean = projects.filter((p) => p.ai?.category === 'cleanup')
  const pending = projects.filter((p) => !p.ai)
  const kpis = [
    {
      label: t('projects:overview.kpi.projects'),
      value: projects.length,
      icon: Boxes,
      tone: 'blue',
      onClick: () => go('projects'),
    },
    {
      label: t('projects:overview.kpi.disk'),
      value: bytes(sum(projects, (p) => p.totalBytes)),
      icon: HardDrive,
      tone: 'muted',
      onClick: () => go('projects'),
    },
    {
      label: t('projects:overview.kpi.reclaimable'),
      value: bytes(sum(projects, (p) => p.artifactBytes)),
      icon: Layers,
      tone: 'green',
      onClick: () => go('projects', { preset: 'large' }),
    },
    {
      label: t('projects:overview.kpi.risky'),
      value: flagged.length,
      icon: ShieldAlert,
      tone: 'amber',
      onClick: () => go('risks', { tab: 'risks' }),
    },
    {
      label: t('projects:overview.kpi.duplicates'),
      value: duplicates.length,
      icon: Copy,
      tone: 'blue',
      onClick: () => go('risks', { tab: 'duplicates' }),
    },
  ]
  return (
    <div className="page overview">
      <Warnings />
      {projects.length === 0 ? (
        <Welcome />
      ) : (
        <>
          <div className="row spread">
            <h1>{t('projects:overview.title')}</h1>
            <small>{t('projects:overview.lastScanAgo', { ago: ago(report.scannedAt) })}</small>
          </div>
          <div className="metrics">
            {kpis.map(({ label, value, icon: Icon, tone, onClick }) => (
              <button className="panel" key={label} onClick={onClick}>
                <span className="row">
                  <Icon className={tone} />
                  {label}
                </span>
                <strong>{value}</strong>
              </button>
            ))}
          </div>
          <Suspense fallback={<p>{t('projects:overview.chartLoading')}</p>}>
            <Charts />
          </Suspense>
          <h2>{t('projects:overview.quickTidy')}</h2>
          <div className="shortcuts">
            <button onClick={() => go('projects', { preset: 'large' })}>
              <ChartNoAxesColumn className="green" />
              {t('projects:overview.shortcutLarge')}
              <ChevronRight />
            </button>
            <button onClick={() => go('projects', { preset: 'unclassified' })}>
              <ListFilter className="blue" />
              {t('projects:overview.shortcutUnclassified', { count: pending.length })}
              <ChevronRight />
            </button>
            <button
              disabled={!clean.length}
              title={t('projects:overview.shortcutCleanupTitle')}
              onClick={() => enqueue(clean.map((p) => plan(p, 'trash_project')), true)}
            >
              <Trash2 className="red" />
              {t('projects:overview.shortcutCleanup', { count: clean.length })}
              <ChevronRight />
            </button>
          </div>
          <p className="row hint">
            <ShieldCheck />
            {t(isWindows ? 'projects:overview.hintQueueWin' : 'projects:overview.hintQueue')}
          </p>
        </>
      )}
    </div>
  )
}
