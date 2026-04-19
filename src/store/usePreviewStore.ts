import { create } from 'zustand'

interface PreviewState {
  previewPath: string | null
  currentPage: number
  totalPages: number
  zoom: number
  isLoading: boolean

  setPreviewPath: (path: string | null) => void
  setCurrentPage: (page: number) => void
  setTotalPages: (total: number) => void
  setZoom: (zoom: number) => void
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  nextPage: () => void
  prevPage: () => void
  firstPage: () => void
  lastPage: () => void
  skipPages: (delta: number) => void
  setLoading: (loading: boolean) => void
}

const ZOOM_STEP = 0.25
const MIN_ZOOM = 0.25
const MAX_ZOOM = 4.0

export const usePreviewStore = create<PreviewState>((set, get) => ({
  previewPath: null,
  currentPage: 1,
  totalPages: 0,
  zoom: 1.0,
  isLoading: false,

  setPreviewPath: (path) =>
    set({ previewPath: path, currentPage: 1, totalPages: 0, isLoading: !!path }),

  setCurrentPage: (page) => {
    const { totalPages } = get()
    const clamped = Math.max(1, Math.min(page, totalPages || 1))
    set({ currentPage: clamped })
  },

  setTotalPages: (total) => set({ totalPages: total }),

  setZoom: (zoom) =>
    set({ zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)) }),

  zoomIn: () => {
    const { zoom } = get()
    set({ zoom: Math.min(MAX_ZOOM, Math.round((zoom + ZOOM_STEP) * 100) / 100) })
  },

  zoomOut: () => {
    const { zoom } = get()
    set({ zoom: Math.max(MIN_ZOOM, Math.round((zoom - ZOOM_STEP) * 100) / 100) })
  },

  resetZoom: () => set({ zoom: 1.0 }),

  nextPage: () => {
    const { currentPage, totalPages } = get()
    if (currentPage < totalPages) set({ currentPage: currentPage + 1 })
  },

  prevPage: () => {
    const { currentPage } = get()
    if (currentPage > 1) set({ currentPage: currentPage - 1 })
  },

  firstPage: () => {
    const { totalPages } = get()
    if (totalPages > 0) set({ currentPage: 1 })
  },

  lastPage: () => {
    const { totalPages } = get()
    if (totalPages > 0) set({ currentPage: totalPages })
  },

  skipPages: (delta) => {
    const { currentPage, totalPages } = get()
    if (totalPages <= 0) return
    const next = Math.max(1, Math.min(totalPages, currentPage + delta))
    set({ currentPage: next })
  },

  setLoading: (loading) => set({ isLoading: loading }),
}))
