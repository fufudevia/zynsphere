import { create } from 'zustand'
import { generateId, isPdf, isImage } from '@/lib/utils'

export type FileStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface PaperFile {
  id: string
  path: string
  name: string
  size: number
  extension: string
  isPdf: boolean
  isImage: boolean
  pageCount?: number
  status: FileStatus
  errorMessage?: string
  // metadata
  title?: string
  author?: string
}

const MAX_HISTORY = 20

interface FilesState {
  files: PaperFile[]
  selectedIds: Set<string>
  activeFileId: string | null

  // Undo / redo
  history: PaperFile[][]
  future:  PaperFile[][]
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void

  addFiles:       (paths: string[]) => PaperFile[]
  removeFiles:    (ids: string[]) => void
  removeSelected: () => void
  clearAll:       () => void
  moveFile:       (id: string, direction: 1 | -1) => void
  reorderFiles:   (fromIndex: number, toIndex: number) => void
  selectFile:     (id: string, multiSelect?: boolean) => void
  selectRange:    (id: string) => void
  selectAll:      () => void
  clearSelection: () => void
  setActiveFile:  (id: string | null) => void
  updateFile:     (id: string, patch: Partial<PaperFile>) => void
}

export const useFilesStore = create<FilesState>((set, get) => ({
  files:       [],
  selectedIds: new Set(),
  activeFileId: null,

  history:  [],
  future:   [],
  canUndo:  false,
  canRedo:  false,

  undo: () =>
    set((state) => {
      if (state.history.length === 0) return state
      const prev    = state.history[state.history.length - 1]
      const history = state.history.slice(0, -1)
      const future  = [state.files, ...state.future].slice(0, MAX_HISTORY)
      return {
        files:       prev,
        history,
        future,
        canUndo:     history.length > 0,
        canRedo:     true,
        selectedIds: new Set(),
        activeFileId: null,
      }
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state
      const next    = state.future[0]
      const future  = state.future.slice(1)
      const history = [...state.history, state.files].slice(-MAX_HISTORY)
      return {
        files:       next,
        history,
        future,
        canUndo:     true,
        canRedo:     future.length > 0,
        selectedIds: new Set(),
        activeFileId: null,
      }
    }),

  addFiles: (paths) => {
    const { files } = get()
    const existingPaths = new Set(files.map((f) => f.path))
    const newFiles: PaperFile[] = []

    for (const path of paths) {
      if (existingPaths.has(path)) continue
      const name      = path.split(/[\\/]/).pop() ?? path
      const extension = name.split('.').pop()?.toLowerCase() ?? ''

      newFiles.push({
        id: generateId(),
        path,
        name,
        size: 0,
        extension,
        isPdf:  isPdf(name),
        isImage: isImage(name),
        status: 'loading',
      })
    }

    if (newFiles.length === 0) return []
    set((state) => ({
      files:   [...state.files, ...newFiles],
      history: [...state.history.slice(-(MAX_HISTORY - 1)), state.files],
      future:  [],
      canUndo: true,
      canRedo: false,
    }))
    return newFiles
  },

  removeFiles: (ids) => {
    set((state) => {
      const newSelected = new Set(state.selectedIds)
      ids.forEach((id) => newSelected.delete(id))
      return {
        files:       state.files.filter((f) => !ids.includes(f.id)),
        selectedIds: newSelected,
        activeFileId: ids.includes(state.activeFileId ?? '') ? null : state.activeFileId,
        history:     [...state.history.slice(-(MAX_HISTORY - 1)), state.files],
        future:      [],
        canUndo:     true,
        canRedo:     false,
      }
    })
  },

  removeSelected: () => {
    const { selectedIds, removeFiles } = get()
    removeFiles([...selectedIds])
  },

  clearAll: () =>
    set((state) => ({
      files:       [],
      selectedIds: new Set(),
      activeFileId: null,
      history:     [...state.history.slice(-(MAX_HISTORY - 1)), state.files],
      future:      [],
      canUndo:     true,
      canRedo:     false,
    })),

  moveFile: (id, direction) => {
    set((state) => {
      const files  = [...state.files]
      const idx    = files.findIndex((f) => f.id === id)
      const newIdx = idx + direction
      if (idx === -1 || newIdx < 0 || newIdx >= files.length) return state
      ;[files[idx], files[newIdx]] = [files[newIdx], files[idx]]
      return {
        files,
        history: [...state.history.slice(-(MAX_HISTORY - 1)), state.files],
        future:  [],
        canUndo: true,
        canRedo: false,
      }
    })
  },

  reorderFiles: (fromIndex, toIndex) => {
    set((state) => {
      const files = [...state.files]
      const [moved] = files.splice(fromIndex, 1)
      files.splice(toIndex, 0, moved)
      return {
        files,
        history: [...state.history.slice(-(MAX_HISTORY - 1)), state.files],
        future:  [],
        canUndo: true,
        canRedo: false,
      }
    })
  },

  selectFile: (id, multiSelect = false) => {
    set((state) => {
      if (multiSelect) {
        const s = new Set(state.selectedIds)
        s.has(id) ? s.delete(id) : s.add(id)
        return { selectedIds: s, activeFileId: id }
      }
      return { selectedIds: new Set([id]), activeFileId: id }
    })
  },

  selectRange: (id) => {
    set((state) => {
      const { files, activeFileId } = state
      const endIdx = files.findIndex((f) => f.id === id)
      if (endIdx === -1) return state
      const startIdx = activeFileId
        ? files.findIndex((f) => f.id === activeFileId)
        : endIdx
      const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
      const rangeIds = files.slice(from, to + 1).map((f) => f.id)
      return {
        selectedIds: new Set([...state.selectedIds, ...rangeIds]),
        activeFileId: id,
      }
    })
  },

  selectAll: () =>
    set((state) => ({ selectedIds: new Set(state.files.map((f) => f.id)) })),

  clearSelection: () => set({ selectedIds: new Set() }),

  setActiveFile: (id) => set({ activeFileId: id }),

  updateFile: (id, patch) =>
    set((state) => ({
      files: state.files.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    })),
}))
