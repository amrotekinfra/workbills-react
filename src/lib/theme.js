export const VALID_THEMES = ['system', 'light', 'dark']

export function normalizeTheme(theme) {
  return VALID_THEMES.includes(theme) ? theme : 'system'
}

export function resolveTheme(theme) {
  const normalized = normalizeTheme(theme)
  if (normalized === 'light' || normalized === 'dark') return normalized
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

export function applyTheme(theme) {
  if (typeof document === 'undefined') return 'light'
  const normalized = normalizeTheme(theme)
  const resolved = resolveTheme(normalized)
  const root = document.documentElement

  if (normalized === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', normalized)
  }
  root.style.colorScheme = resolved

  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#0d1117' : '#0d7a5f')
  }
  return resolved
}

export function nextTheme(theme) {
  const normalized = normalizeTheme(theme)
  const index = VALID_THEMES.indexOf(normalized)
  return VALID_THEMES[(index + 1) % VALID_THEMES.length]
}
