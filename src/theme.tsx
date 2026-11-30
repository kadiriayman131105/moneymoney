import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type ThemeName = 'dark' | 'light'

const ThemeContext = createContext<{ theme: ThemeName; toggle: () => void; setTheme: (theme: ThemeName) => void } | null>(null)

function readTheme(): ThemeName {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(readTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('mm-theme', theme)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#18191a' : '#f0f2f5')
  }, [theme])

  const setTheme = (next: ThemeName) => setThemeState(next)
  const toggle = () => setThemeState((current) => (current === 'dark' ? 'light' : 'dark'))

  return <ThemeContext.Provider value={{ theme, toggle, setTheme }}>{children}</ThemeContext.Provider>
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggle } = useTheme()
  const dark = theme === 'dark'
  return (
    <button
      type="button"
      className={`grid h-9 w-9 place-items-center rounded-full bg-soft text-ink ${className}`}
      onClick={toggle}
      aria-label={dark ? 'Passer au mode clair' : 'Passer au mode sombre'}
    >
      {dark ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

function MoonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M16.5 13.2A6.2 6.2 0 0 1 10.8 4.4 6.6 6.6 0 1 0 19.6 13a6.2 6.2 0 0 1-3.1.2Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  )
}

function SunIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.7 4.7l1.6 1.6M17.7 17.7l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.7 19.3l1.6-1.6M17.7 6.3l1.6-1.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme doit être utilisé dans ThemeProvider')
  return value
}
