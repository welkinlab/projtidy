import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRecord } from '../types'
import { byGroup } from '../lib/format'
import { Copy } from 'lucide-react'
export function comparisonGroups(projects: ProjectRecord[]) {
  return byGroup(projects, (p) => p.duplicateGroupId!)
}
export function DuplicateGroups({
  groups,
  render,
}: {
  groups: ReturnType<typeof comparisonGroups>
  render: (rows: ProjectRecord[]) => ReactNode
}) {
  const { t } = useTranslation()
  return groups.map(([id, rows]) => (
    <section key={id} className="duplicate-set">
      <h3>
        <Copy />
        <span className="ellipsis">{rows[0].git.normalizedRemote || rows[0].name}</span>
        <small>{t('projects:list.duplicate.copies', { count: rows.length })}</small>
      </h3>
      {render(rows)}
    </section>
  ))
}
