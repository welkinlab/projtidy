import { useState, lazy, Suspense } from 'react'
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
import { ago, bytes, groups, plan, sum, byGroup } from '../lib/format'
import { useWorkspace } from '../lib/workspace'

const Charts = lazy(() => import('./SpaceCharts'))
function Warnings() {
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
          <strong>{warnings.length} 条扫描警告</strong>
        </div>
        <div className="row small">
          {denied.length > 0 && (
            <button onClick={() => api.privacy().catch(fail)}>
              打开系统隐私设置
              <ArrowUpRight />
            </button>
          )}
          <button onClick={() => toggle(!expanded)}>{expanded ? '收起' : '展开全部警告'}</button>
        </div>
      </div>
      {!!denied.length && (
        <p>无法访问 {denied.map((w) => w.path).join('、')}。请在“文件与文件夹”中授权后重新扫描。</p>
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
        <h1>{report.scannedAt ? '当前范围未发现项目' : '从一次只读盘点开始'}</h1>
        <p>
          查看项目分布、可清理空间和 Git 风险。
          <br />
          扫描只读取项目元信息，不移动或修改项目文件。
        </p>
        <button className="primary large" disabled={!!busy || !roots.length} onClick={scan}>
          <ScanLine />
          {busy || '开始只读盘点'}
        </button>
      </div>
      <section className="panel roots">
        <div className="row spread">
          <h3>
            扫描范围 <small>{roots.length} 个目录</small>
          </h3>
          <button className="link" onClick={() => go('settings')}>
            <SlidersHorizontal />
            调整范围
          </button>
        </div>
        {byGroup(roots, (r) => r.group).map(([key, items]) => (
          <div className="root-line" key={key}>
            <FolderClosed />
            <strong>{groups[items[0].group]}</strong>
            <span title={items.map((r) => r.path).join('\n')}>
              {items.map((r) => r.label).join('、')}
            </span>
          </div>
        ))}
        {!roots.length && <p>请先在设置中启用至少一个目录。</p>}
      </section>
      <div className="row hint">
        <ShieldCheck />
        整理前需预演并核对路径。清理项进入 macOS 废纸篓，可在 Finder 中放回原处。
      </div>
    </div>
  )
}

export function OverviewView() {
  const { projects, flagged, duplicates, go, enqueue, report } = useWorkspace()
  const clean = projects.filter((p) => p.ai?.category === 'cleanup')
  const pending = projects.filter((p) => !p.ai)
  const kpis = [
    {
      label: '项目总数',
      value: projects.length,
      icon: Boxes,
      tone: 'blue',
      onClick: () => go('projects'),
    },
    {
      label: '总磁盘占用',
      value: bytes(sum(projects, (p) => p.totalBytes)),
      icon: HardDrive,
      tone: 'muted',
      onClick: () => go('projects'),
    },
    {
      label: '可释放产物空间',
      value: bytes(sum(projects, (p) => p.artifactBytes)),
      icon: Layers,
      tone: 'green',
      onClick: () => go('projects', { preset: 'large' }),
    },
    {
      label: '风险项目',
      value: flagged.length,
      icon: ShieldAlert,
      tone: 'amber',
      onClick: () => go('risks', { tab: 'risks' }),
    },
    {
      label: '疑似重复组',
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
            <h1>空间概览</h1>
            <small>上次盘点于 {ago(report.scannedAt)}</small>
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
          <Suspense fallback={<p>正在绘制空间分布…</p>}>
            <Charts />
          </Suspense>
          <h2>快速整理</h2>
          <div className="shortcuts">
            <button onClick={() => go('projects', { preset: 'large' })}>
              <ChartNoAxesColumn className="green" />
              可释放空间排行
              <ChevronRight />
            </button>
            <button onClick={() => go('projects', { preset: 'unclassified' })}>
              <ListFilter className="blue" />
              未分类项目 · {pending.length}
              <ChevronRight />
            </button>
            <button
              disabled={!clean.length}
              title="预览并确认将建议清理项目移入废纸篓"
              onClick={() => enqueue(clean.map((p) => plan(p, 'trash_project')), true)}
            >
              <Trash2 className="red" />
              建议清理 · {clean.length} 项移入废纸篓…
              <ChevronRight />
            </button>
          </div>
          <p className="row hint">
            <ShieldCheck />
            加入队列不会修改文件。执行前需预演并核对路径，清理项进入 macOS 废纸篓。
          </p>
        </>
      )}
    </div>
  )
}
