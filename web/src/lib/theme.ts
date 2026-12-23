// Light/dark preference. "system" follows the OS; an explicit choice sets
// data-theme on <html>, which the CSS tokens key off.
import { useEffect, useState } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
const KEY = 'journal:theme'

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* storage unavailable */
  }
  return 'system'
}

export function applyTheme(pref: ThemePref) {
  const root = document.documentElement
  if (pref === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', pref)
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', dark ? '#15161a' : '#f8f6f1')
    m.removeAttribute('media')
  })
}

export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>(getThemePref)
  useEffect(() => applyTheme(pref), [pref])
  return [
    pref,
    (p) => {
      try {
        if (p === 'system') localStorage.removeItem(KEY)
        else localStorage.setItem(KEY, p)
      } catch {
        /* storage unavailable */
      }
      setPref(p)
    },
  ]
}
