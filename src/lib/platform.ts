export interface NavigatorLike {
  userAgent?: string
  platform?: string
}

export function isWindowsPlatform(...args: [nav?: NavigatorLike | null]): boolean {
  const nav =
    args.length > 0 ? args[0] : typeof navigator !== 'undefined' ? navigator : undefined
  if (!nav) return false
  const ua = nav.userAgent ?? ''
  const platform = nav.platform ?? ''
  return /\bWin(?:dows|32|64|CE)\b/i.test(ua) || /^Win/i.test(platform)
}

export const isWindows: boolean = isWindowsPlatform()

export function modKey(win: boolean = isWindows): 'Ctrl' | '\u2318' {
  return win ? 'Ctrl' : '\u2318'
}

export function shortcutLabel(key: string, win: boolean = isWindows): string {
  return win ? `Ctrl+${key}` : `\u2318${key}`
}

export function spacedShortcutLabel(key: string, win: boolean = isWindows): string {
  return win ? `Ctrl+${key}` : `\u2318 ${key}`
}

export function shiftClickLabel(win: boolean = isWindows): string {
  return win ? 'Shift+Click' : '\u21E7 Click'
}
