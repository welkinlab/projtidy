import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n, { applyLocale } from '../../i18n'
import type { ConfigView } from '../../types'

vi.mock('../api', () => ({
  api: {
    config: vi.fn(),
    saveConfig: vi.fn(),
    inventory: vi.fn(),
    logs: vi.fn(),
    ides: vi.fn(),
    githubInventory: vi.fn(),
  },
}))

import { api } from '../api'
import { useController } from '../workspace'

const baseConfig: ConfigView = {
  scanRoots: [],
  targetDir: '/tmp/CodeWorkspace',
  mode: 'unified',
  artifactRules: [],
  ignoredPaths: [],
  myGitOwners: [],
  locale: 'system',
  ai: {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    models: [],
    hasApiKey: false,
  },
}

function Harness() {
  const app = useController()
  return (
    <div>
      <span>{app.config ? 'loaded' : 'loading'}</span>
      <span data-testid="resolved">{app.resolvedLocale}</span>
      <button onClick={() => void app.changeLocale('zh-CN')}>switch</button>
    </div>
  )
}

describe('workspace locale persistence', () => {
  beforeEach(async () => {
    vi.mocked(api.config).mockResolvedValue(baseConfig)
    vi.mocked(api.saveConfig).mockImplementation(async (config) => ({
      ...config,
      ai: { ...config.ai, hasApiKey: false },
    }))
    vi.mocked(api.inventory).mockResolvedValue({ projects: [], warnings: [], scannedAt: 0 })
    vi.mocked(api.logs).mockResolvedValue([])
    vi.mocked(api.ides).mockResolvedValue([])
    vi.mocked(api.githubInventory).mockResolvedValue({ login: '', repos: [], syncedAt: 0 })
    localStorage.clear()
    await i18n.changeLanguage('en')
    applyLocale('en')
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
    applyLocale('en')
  })

  it('persists locale via save_config and hot-switches immediately', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('loaded')
    expect(screen.getByTestId('resolved').textContent).toBe('en')

    await user.click(screen.getByRole('button', { name: 'switch' }))

    await waitFor(() =>
      expect(api.saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({ locale: 'zh-CN', targetDir: '/tmp/CodeWorkspace' }),
      ),
    )
    await waitFor(() => expect(screen.getByTestId('resolved').textContent).toBe('zh-CN'))
    expect(i18n.language).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(localStorage.getItem('projtidy_locale')).toBe('zh-CN')
  })
})
