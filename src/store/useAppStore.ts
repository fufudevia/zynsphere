import { create } from 'zustand'

export type ActiveTool =
  | 'merge'
  | 'split'
  | 'extract'
  | 'delete-pages'
  | 'rotate'
  | 'compress'
  | 'rename'
  | 'metadata'
  | 'clear-metadata'
  | 'images-to-pdf'
  | 'pdf-to-images'
  | 'signature'
  // Nouveaux outils
  | 'unlock-pdf'
  | 'protect-pdf'
  | 'watermark'
  | 'page-numbers'
  | 'flatten-pdf'
  | 'repair-pdf'
  | 'pdf-to-office'
  | 'office-to-pdf'
  | 'html-to-pdf'
  | 'compare-pdf'
  | 'redact-pdf'
  | 'fill-form'

export interface HistoryEntry {
  id: string
  tool: ActiveTool
  toolLabel: string
  outputPath: string
  fileName: string
  timestamp: number
  /** Fichier actif avant l'opération — permet de le restaurer à l'annulation. */
  previousActiveFileId: string | null
  /** Outil actif avant l'opération. */
  previousActiveTool: ActiveTool
  /** ID du fichier ajouté à la liste après l'opération (output) — null si pas ajouté. */
  addedFileId: string | null
  /** Flag interne empêchant de ré-annuler une entrée déjà annulée. */
  undone?: boolean
}

export interface Toast {
  id: string
  type: 'success' | 'error' | 'info' | 'loading'
  title: string
  description?: string
}

interface AppState {
  activeTool: ActiveTool
  isProcessing: boolean
  progress: number
  progressLabel: string
  /** Timestamp (Date.now()) du début de l'opération en cours — null si aucune. */
  operationStartedAt: number | null
  lastOutputPath: string | null
  history: HistoryEntry[]

  setActiveTool: (tool: ActiveTool) => void
  setProcessing: (processing: boolean, label?: string) => void
  setProgress: (progress: number) => void
  setLastOutputPath: (path: string | null) => void
  resetProgress: () => void
  addHistory: (entry: Omit<HistoryEntry, 'id' | 'timestamp'>) => HistoryEntry
  clearHistory: () => void
  /**
   * Marque une entrée d'historique comme annulée. Retourne l'entrée pour que
   * l'appelant puisse exécuter les effets de bord (retirer le fichier ajouté,
   * restaurer l'outil/fichier actif précédents) — le store ne touche pas à
   * useFilesStore pour éviter une dépendance croisée.
   */
  markHistoryUndone: (id: string) => HistoryEntry | null
}

export const useAppStore = create<AppState>((set) => ({
  activeTool: 'merge',
  isProcessing: false,
  progress: 0,
  progressLabel: '',
  operationStartedAt: null,
  lastOutputPath: null,
  history: [],

  setActiveTool: (tool) => set({ activeTool: tool }),

  setProcessing: (processing, label = '') =>
    set((state) => {
      const startingFresh = processing && !state.isProcessing
      return {
        isProcessing: processing,
        progressLabel: label,
        // Ne réinitialise progress qu'au tout début d'une opération, pas sur les
        // mises à jour de label en cours de route (ex. callback de progression).
        progress: startingFresh ? 0 : processing ? state.progress : 100,
        // Capture le timestamp au premier passage à isProcessing=true, conservé
        // pendant toute l'opération pour permettre le calcul de durée en fin.
        operationStartedAt: processing
          ? (state.operationStartedAt ?? Date.now())
          : state.operationStartedAt,
      }
    }),

  setProgress: (progress) => set({ progress }),

  setLastOutputPath: (path) => set({ lastOutputPath: path }),

  resetProgress: () =>
    set({ progress: 0, progressLabel: '', isProcessing: false, operationStartedAt: null }),

  addHistory: (entry) => {
    const full: HistoryEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random()}`,
      timestamp: Date.now(),
    }
    set((state) => ({ history: [full, ...state.history].slice(0, 10) }))
    return full
  },

  clearHistory: () => set({ history: [] }),

  markHistoryUndone: (id) => {
    let found: HistoryEntry | null = null
    set((state) => {
      const history = state.history.map((h) => {
        if (h.id !== id || h.undone) return h
        found = { ...h, undone: true }
        return found
      })
      return found ? { history } : state
    })
    return found
  },
}))
