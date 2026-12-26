import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n, { applyLocale, type AppLocale } from '../index'
import { SettingsView } from '../../components/SettingsView'
import { AiAssessmentCard } from '../../components/Common'
import { Workspace } from '../../lib/workspace'
import type { ConfigView, ProjectRecord } from '../../types'

const baseConfig: ConfigView = {
  scanRoots: [
    { path: '/tmp/Projects', label: 'Projects', group: 'standalone', enabled: true, depth: 1 },
  ],
  targetDir: '/tmp/CodeWorkspace',
  mode: 'unified',
  artifactRules: [{ name: 'node_modules', enabled: true }],
  ignoredPaths: [],
  myGitOwners: [],
  locale: 'system',
  ai: {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    models: ['deepseek-chat'],
    hasApiKey: false,
  },
}

function makeWorkspace(changeLocale: (next: AppLocale) => Promise<'en' | 'zh-CN'>) {
  const noop = () => {}
  return {
    target: {},
    config: baseConfig,
    setConfig: noop,
    dirty: false,
    setDirty: noop,
    notify: vi.fn(),
    run: (_label: string, job: () => Promise<unknown>) => job(),
    ask: noop,
    busy: '',
    projects: [],
    exportBriefs: vi.fn(),
    update: noop,
    refresh: vi.fn(),
    changeLocale,
  } as unknown as ReturnType<typeof import('../../lib/workspace').useController>
}

describe('Settings language selector', () => {
  beforeEach(async () => {
    localStorage.clear()
    await i18n.changeLanguage('en')
    applyLocale('en')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
    applyLocale('en')
  })

  it('hot-switches language, updates document lang and localStorage', async () => {
    const changeLocale = vi.fn(async (next: AppLocale) => applyLocale(next))
    const user = userEvent.setup()
    render(
      <Workspace.Provider value={makeWorkspace(changeLocale)}>
        <SettingsView />
      </Workspace.Provider>,
    )

    expect(screen.getByRole('heading', { name: 'AI analysis' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save configuration' })).toBeTruthy()

    await user.click(screen.getByRole('combobox', { name: 'Language' }))
    await user.click(screen.getByRole('option', { name: '简体中文' }))

    await waitFor(() => expect(changeLocale).toHaveBeenCalledWith('zh-CN'))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'AI 分析' })).toBeTruthy())
    expect(screen.getByRole('button', { name: '保存配置' })).toBeTruthy()
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(localStorage.getItem('projtidy_locale')).toBe('zh-CN')
    expect(i18n.language).toBe('zh-CN')

    await user.click(screen.getByRole('combobox', { name: '界面语言' }))
    await user.click(screen.getByRole('option', { name: 'English' }))

    await waitFor(() => expect(changeLocale).toHaveBeenLastCalledWith('en'))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'AI analysis' })).toBeTruthy())
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem('projtidy_locale')).toBe('en')
    expect(i18n.language).toBe('en')
  })

  it('shows accurate cached vs target language in AiAssessmentCard mismatch hint', async () => {
    const analyze = vi.fn()
    const ws = {
      ...makeWorkspace(async (next) => applyLocale(next)),
      aiProgress: undefined,
      aiErrors: {},
      clearAiError: vi.fn(),
      analyze,
      analyzeGithub: vi.fn(),
      resolvedLocale: 'en' as const,
    } as unknown as ReturnType<typeof import('../../lib/workspace').useController>

    const zhCachedItem = {
      id: 'p2',
      name: 'clinic-booking',
      ai: {
        summary: '为社区诊所提供在线预约功能。',
        features: ['在线预约'],
        category: 'lab',
        recommendedAction: 'keep',
        reason: '验证阶段',
        confidence: 0.86,
        analyzedAt: 1,
        provider: 'deepseek',
        locale: 'zh-CN',
      },
    } as unknown as ProjectRecord

    const { unmount } = render(
      <Workspace.Provider value={ws}>
        <AiAssessmentCard item={zhCachedItem} />
      </Workspace.Provider>,
    )
    expect(screen.getByText('Cached summary is in Simplified Chinese.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Re-analyze in English' })).toBeTruthy()
    unmount()

    await i18n.changeLanguage('zh-CN')
    applyLocale('zh-CN')
    const enCachedItem = {
      ...zhCachedItem,
      ai: { ...zhCachedItem.ai!, summary: 'Clinic scheduling service.', locale: 'en' as const },
    } as ProjectRecord
    render(
      <Workspace.Provider value={{ ...ws, resolvedLocale: 'zh-CN' }}>
        <AiAssessmentCard item={enCachedItem} />
      </Workspace.Provider>,
    )
    expect(screen.getByText('缓存摘要为英文。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '用简体中文重新分析' })).toBeTruthy()
  })
})
