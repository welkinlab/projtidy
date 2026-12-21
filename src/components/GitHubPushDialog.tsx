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
  const branch = diff.branch || 'HEAD'
  const worktreeChanges = diff.dirtyCount + diff.untrackedCount
  const sensitiveNames = localProject
    ? [...localProject.sensitiveFiles, ...localProject.localDatabases]
    : []
  const showPublicSensitiveWarn = !repo.isPrivate && sensitiveNames.length > 0
  const previewCommits = diff.aheadCommits.slice(0, 6)

  return (
    <Dialog
      title={`推送 ${branch} 到 ${repo.nameWithOwner}？`}
      close={onClose}
      locked={busy}
    >
      <div className="push-confirm-body">
        <dl className="origin-meta push-confirm-meta">
          <div>
            <dt>目标仓库</dt>
            <dd className="row wrap">
              <code>{repo.nameWithOwner}</code>
              <span className={'gh-pill ' + (repo.isPrivate ? 'private' : 'public')}>
                {repo.isPrivate ? '私有' : '公开'}
              </span>
            </dd>
          </div>
          <div>
            <dt>本地路径</dt>
            <dd>
              <code title={diff.projectPath}>{diff.projectPath}</code>
            </dd>
          </div>
          <div>
            <dt>推送分支</dt>
            <dd>
              <span className="row wrap push-branch-line">
                <GitBranch />
                <code>{branch}</code>
                <span className="muted">→</span>
                <code>origin/{branch}</code>
              </span>
              {!diff.upstream && (
                <small className="amber push-upstream-note">
                  当前分支无上游追踪，将自动执行 <code>git push -u origin {branch}</code>
                </small>
              )}
            </dd>
          </div>
        </dl>

        <div className="push-confirm-commits">
          <div className="row spread">
            <strong>
              {diff.aheadCount > 0
                ? `即将推送 ${diff.aheadCount} 个已提交 commit`
                : `将推送分支 ${branch} 并建立上游追踪`}
            </strong>
            <small className="muted">不含未提交改动</small>
          </div>
          {previewCommits.length > 0 ? (
            <ul>
              {previewCommits.map((c) => (
                <li key={c.hash}>
                  <code className="commit-hash">{c.hash}</code>
                  <span className="grow ellipsis" title={c.subject}>
                    {c.subject || '(无提交说明)'}
                  </span>
                  <small className="muted">{c.timestamp ? ago(c.timestamp) : ''}</small>
                </li>
              ))}
              {diff.aheadCount > previewCommits.length && (
                <li className="muted push-more-commits">
                  其余 {diff.aheadCount - previewCommits.length} 个提交未全部展开
                </li>
              )}
            </ul>
          ) : (
            <small className="muted">将直接推送当前分支最新提交状态。</small>
          )}
        </div>

        {worktreeChanges > 0 && (
          <div className="push-confirm-warn amber">
            <AlertTriangle />
            <span>
              工作区另有 <strong>{worktreeChanges}</strong> 处未提交改动；本次推送
              <strong>仅包含已提交的 commit</strong>，不会自动执行 git add / commit。
            </span>
          </div>
        )}

        {showPublicSensitiveWarn && (
          <div className="push-confirm-warn red">
            <ShieldAlert />
            <span>
              警告：这是一个<strong>公开仓库</strong>，且本地检测到敏感文件/数据库（
              {sensitiveNames.slice(0, 5).join('、')}
              {sensitiveNames.length > 5 ? ` 等 ${sensitiveNames.length} 项` : ''}
              ），请务必确认它们未被提交到 Git 历史中！
            </span>
          </div>
        )}

        <small className="muted push-confirm-safety">
          安全保护：仅执行标准快进推送，绝不使用 <code>--force</code> /{' '}
          <code>--force-with-lease</code>。
        </small>
      </div>
      <footer className="row end">
        <button disabled={busy} onClick={onClose}>
          取消
        </button>
        <button className="primary" disabled={busy} onClick={onConfirm}>
          <CloudUpload />
          <span>{busy ? '正在推送…' : '确认推送到云端'}</span>
        </button>
      </footer>
    </Dialog>
  )
}
