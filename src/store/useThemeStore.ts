import { create } from 'zustand'

export type Theme = 'dark' | 'light'

interface ThemeState {
  theme: Theme
  toggle: () => void
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme)
}

// Apply saved theme immediately at module load (before first render)
const saved = (localStorage.getItem('pf-theme') as Theme | null) ?? 'dark'
applyTheme(saved)

export const useThemeStore = create<ThemeState>((set) => ({
  theme: saved,
  toggle: () =>
    set((state) => {
      const next: Theme = state.theme === 'dark' ? 'light' : 'dark'
      localStorage.setItem('pf-theme', next)
      applyTheme(next)
      return { theme: next }
    }),
}))
