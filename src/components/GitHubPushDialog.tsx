import { useTranslation } from 'react-i18next'
import { AlertTriangle, CloudUpload, GitBranch, ShieldAlert } from 'lucide-react'
import type { GithubRepoRecord, GithubSyncDiff, ProjectRecord } from '../types'
import { ago } from '../lib/format'
import { Dialog } from './Common'

export function GitHubPushDialog({
  repo,
  diff,
  localProject,
  busy,
  onConfirm,
  onClose,
}: {
  repo: GithubRepoRecord
  diff: GithubSyncDiff
  localProject?: ProjectRecord
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const branch = diff.branch || 'HEAD'
  const worktreeChanges = diff.dirtyCount + diff.untrackedCount
  const sensitiveNames = localProject
    ? [...localProject.sensitiveFiles, ...localProject.localDatabases]
    : []
  const showPublicSensitiveWarn = !repo.isPrivate && sensitiveNames.length > 0
  const previewCommits = diff.aheadCommits.slice(0, 6)

  return (
    <Dialog
      title={t('github:pushDialog.title', { branch, repo: repo.nameWithOwner })}
      close={onClose}
      locked={busy}
    >
      <div className="push-confirm-body">
        <dl className="origin-meta push-confirm-meta">
          <div>
            <dt>{t('github:pushDialog.targetRepo')}</dt>
            <dd className="row wrap">
              <code>{repo.nameWithOwner}</code>
              <span className={'gh-pill ' + (repo.isPrivate ? 'private' : 'public')}>
                {repo.isPrivate
                  ? t('github:visibility.private')
                  : t('github:visibility.public')}
              </span>
            </dd>
          </div>
          <div>
            <dt>{t('github:pushDialog.localPath')}</dt>
            <dd>
              <code title={diff.projectPath}>{diff.projectPath}</code>
            </dd>
          </div>
          <div>
            <dt>{t('github:pushDialog.branch')}</dt>
            <dd>
              <span className="row wrap push-branch-line">
                <GitBranch />
                <code>{branch}</code>
                <span className="muted">→</span>
                <code>origin/{branch}</code>
              </span>
              {!diff.upstream && (
                <small className="amber push-upstream-note">
                  {t('github:pushDialog.noUpstreamNote', { branch })}
                </small>
              )}
            </dd>
          </div>
        </dl>

        <div className="push-confirm-commits">
          <div className="row spread">
            <strong>
              {diff.aheadCount > 0
                ? t('github:pushDialog.commitsToPush', { count: diff.aheadCount })
                : t('github:pushDialog.commitsToPushNone', { branch })}
            </strong>
            <small className="muted">{t('github:pushDialog.noUncommitted')}</small>
          </div>
          {previewCommits.length > 0 ? (
            <ul>
              {previewCommits.map((c) => (
                <li key={c.hash}>
                  <code className="commit-hash">{c.hash}</code>
                  <span className="grow ellipsis" title={c.subject}>
                    {c.subject || t('github:sync.noCommitMessage')}
                  </span>
                  <small className="muted">{c.timestamp ? ago(c.timestamp) : ''}</small>
                </li>
              ))}
              {diff.aheadCount > previewCommits.length && (
                <li className="muted push-more-commits">
                  {t('github:pushDialog.otherCommits', {
                    count: diff.aheadCount - previewCommits.length,
                  })}
                </li>
              )}
            </ul>
          ) : (
            <small className="muted">{t('github:pushDialog.willPushLatest')}</small>
          )}
        </div>

        {worktreeChanges > 0 && (
          <div className="push-confirm-warn amber">
            <AlertTriangle />
            <span>{t('github:pushDialog.worktreeWarning', { count: worktreeChanges })}</span>
          </div>
        )}

        {showPublicSensitiveWarn && (
          <div className="push-confirm-warn red">
            <ShieldAlert />
            <span>
              {t('github:pushDialog.publicSensitiveWarning', {
                names:
                  sensitiveNames.slice(0, 5).join(', ') +
                  (sensitiveNames.length > 5
                    ? t('github:pushDialog.otherItems', { count: sensitiveNames.length })
                    : ''),
              })}
            </span>
          </div>
        )}

        <small className="muted push-confirm-safety">
          {t('github:pushDialog.safetyNote')}
        </small>
      </div>
      <footer className="row end">
        <button disabled={busy} onClick={onClose}>
          {t('github:pushDialog.cancel')}
        </button>
        <button className="primary" disabled={busy} onClick={onConfirm}>
          <CloudUpload />
          <span>
            {busy ? t('github:pushDialog.pushing') : t('github:pushDialog.confirm')}
          </span>
        </button>
      </footer>
    </Dialog>
  )
}
