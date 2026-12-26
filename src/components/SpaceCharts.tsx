import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
} from 'recharts'
import { byGroup, bytes, colors, categories, entries, sum, risks } from '../lib/format'
import { useWorkspace } from '../lib/workspace'
import type { ProjectRecord } from '../types'

function BarTip({ row }: { row?: { label: string; source: number; artifact: number } }) {
  const { t } = useTranslation()
  return row ? (
    <div className="chart-tip">
      <strong>{row.label}</strong>
      <div>{t('projects:charts.tooltipSource', { size: bytes(row.source) })}</div>
      <div>{t('projects:charts.tooltipArtifact', { size: bytes(row.artifact) })}</div>
    </div>
  ) : null
}
export default function SpaceCharts() {
  const { t } = useTranslation()
  const { projects, go } = useWorkspace()
  const [risk, setRisk] = useState(false)
  const [tip, setTip] = useState<{ p: ProjectRecord; x: number; y: number }>()
  const roots = byGroup(projects, (p) => p.rootLabel)
    .map(([label, ps]) => ({
      label,
      source: sum(ps, (p) => p.sourceBytes),
      artifact: sum(ps, (p) => p.artifactBytes),
    }))
    .sort((a, b) => b.source + b.artifact - a.source - a.artifact)
  const top = projects
    .filter((p) => p.totalBytes > 0)
    .sort((a, b) => b.totalBytes - a.totalBytes)
    .slice(0, 40)
    .map((p) => ({ name: p.name, value: p.totalBytes, p }))
  const legend = risk
    ? {
        [t('projects:charts.riskNone')]: '#18846e',
        [t('projects:charts.riskCheck')]: '#b87826',
        [t('projects:charts.riskHigh')]: '#bf5847',
      }
    : Object.fromEntries(entries(categories).map(([k, v]) => [v, colors[k]]))
  return (
    <div className="chart-grid">
      <section className="panel chart">
        <div className="row spread">
          <h2>{t('projects:charts.sourceRoots')}</h2>
          <div className="row legend">
            <i className="source" />
            {t('projects:charts.source')}
            <i className="artifact" />
            {t('projects:charts.artifact')}
          </div>
        </div>
        <div className="bar-scroll">
          <ResponsiveContainer width="100%" height={Math.max(255, roots.length * 32 + 32)}>
            <BarChart
              data={roots}
              layout="vertical"
              margin={{ right: 18, left: 0, bottom: 4 }}
              barSize={14}
            >
              <CartesianGrid horizontal={false} stroke="var(--line)" strokeDasharray="3 4" />
              <XAxis
                type="number"
                tickFormatter={bytes}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 10, fill: 'var(--muted)' }}
                minTickGap={22}
              />
              <YAxis
                type="category"
                dataKey="label"
                width={112}
                tickLine={false}
                axisLine={false}
                interval={0}
                tick={{ fontSize: 11, fill: 'var(--text)' }}
                tickFormatter={(s) => (s.length > 17 ? s.slice(0, 15) + '…' : s)}
              />
              <Tooltip
                cursor={{ fill: 'var(--hover)' }}
                content={({ payload }) => <BarTip row={payload?.[0]?.payload} />}
              />
              {['source', 'artifact'].map((key) => (
                <Bar
                  key={key}
                  dataKey={key}
                  stackId="space"
                  fill={'var(--' + key + ')'}
                  cursor="pointer"
                  isAnimationActive={false}
                  onClick={(_, i) => go('projects', { root: roots[i].label })}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="panel chart">
        <div className="row spread">
          <h2>
            {t('projects:charts.largeProjects')}{' '}
            <small>{t('projects:charts.top', { count: top.length })}</small>
          </h2>
          <div className="segments">
            <button aria-pressed={!risk} onClick={() => setRisk(false)}>
              {t('projects:charts.aiCategory')}
            </button>
            <button aria-pressed={risk} onClick={() => setRisk(true)}>
              {t('projects:charts.riskStatus')}
            </button>
          </div>
        </div>
        <div className="tree" onMouseLeave={() => setTip(undefined)}>
          <ResponsiveContainer width="100%" height="100%">
            <Treemap
              data={top}
              dataKey="value"
              label={false}
              isAnimationActive={false}
              nodeGap={3}
              content={(node) => {
                const { x, y, width: w, height: h } = node
                const p = node.p as ProjectRecord
                if (!p || node.depth === 0) return <g />
                const fill = risk
                  ? p.riskFlags.some((r) => risks[r][1] === 'red')
                    ? '#bf5847'
                    : p.riskFlags.length
                      ? '#b87826'
                      : '#18846e'
                  : colors[p.ai?.category ?? 'none']
                const limit = Math.max(1, Math.floor((w - 15) / 10))
                return (
                  <g
                    className="tile"
                    role="button"
                    aria-label={p.name}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') go('projects', { id: p.id })
                    }}
                    onClick={() => go('projects', { id: p.id })}
                    onMouseMove={(e) => setTip({ p, x: e.clientX, y: e.clientY })}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={Math.max(0, w)}
                      height={Math.max(0, h)}
                      fill={fill}
                      rx={4}
                    />
                    {w > 44 && h > 22 && (
                      <text x={x + 7} y={y + 16} fontSize={11} fill="white">
                        {p.name.length > limit ? p.name.slice(0, limit) + '…' : p.name}
                      </text>
                    )}
                    {w > 72 && h > 42 && (
                      <text x={x + 7} y={y + 33} fontSize={10} fill="white" opacity={0.85}>
                        {bytes(p.totalBytes)}
                      </text>
                    )}
                  </g>
                )
              }}
            />
          </ResponsiveContainer>
          {tip && (
            <div
              className="chart-tip floating"
              style={{
                left: Math.min(tip.x + 12, window.innerWidth - 256),
                top: Math.min(tip.y + 12, window.innerHeight - 158),
              }}
            >
              <strong>{tip.p.name}</strong>
              <p>
                {t('projects:charts.tooltipSource', { size: bytes(tip.p.sourceBytes) })} ·{' '}
                {t('projects:charts.tooltipArtifact', { size: bytes(tip.p.artifactBytes) })}
              </p>
              <p>{tip.p.ai?.summary || t('projects:charts.noSummary')}</p>
              <p>{t('projects:charts.tooltipRisks', { count: tip.p.riskFlags.length })}</p>
            </div>
          )}
        </div>
        <div className="row legend wrap">
          {Object.entries(legend).map(([name, color]) => (
            <span className="row" key={name}>
              <i style={{ background: color }} />
              {name}
            </span>
          ))}
        </div>
      </section>
    </div>
  )
}
