import { describe, expect, it } from 'vitest'
import {
  isWindowsPlatform,
  modKey,
  shiftClickLabel,
  shortcutLabel,
  spacedShortcutLabel,
} from '../platform'
import { shortPath } from '../format'

describe('platform helpers', () => {
  it('detects Windows and macOS navigator signatures accurately', () => {
    expect(
      isWindowsPlatform({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        platform: 'Win32',
      }),
    ).toBe(true)
    expect(isWindowsPlatform({ userAgent: '', platform: 'Win64' })).toBe(true)
    expect(
      isWindowsPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
        platform: 'MacIntel',
      }),
    ).toBe(false)
    expect(isWindowsPlatform(undefined)).toBe(false)
    expect(isWindowsPlatform(null)).toBe(false)
  })

  it('formats modifier and shortcut labels for macOS and Windows', () => {
    expect(modKey(false)).toBe('⌘')
    expect(modKey(true)).toBe('Ctrl')
    expect(shortcutLabel('F', false)).toBe('⌘F')
    expect(shortcutLabel('F', true)).toBe('Ctrl+F')
    expect(shortcutLabel('I', true)).toBe('Ctrl+I')
    expect(spacedShortcutLabel('Click', false)).toBe('⌘ Click')
    expect(spacedShortcutLabel('Click', true)).toBe('Ctrl+Click')
    expect(spacedShortcutLabel('Enter', true)).toBe('Ctrl+Enter')
    expect(shiftClickLabel(false)).toBe('⇧ Click')
    expect(shiftClickLabel(true)).toBe('Shift+Click')
  })

  it('shortens home directory prefixes on both macOS and Windows', () => {
    expect(shortPath('/Users/alice/IdeaProjects/demo')).toBe('~/IdeaProjects/demo')
    expect(shortPath('C:\\Users\\Alice\\IdeaProjects\\demo')).toBe('~\\IdeaProjects\\demo')
  })
})
