import { useEffect, useRef, useCallback, useState } from 'react'
import { pdfjs } from '@/lib/pdfjs-config'
import { ThumbnailStrip } from './ThumbnailStrip'
import {
  ZoomIn, ZoomOut, ChevronLeft, ChevronRight,
  ChevronsLeft, ChevronsRight, SkipBack, SkipForward,
  FileText, File, Loader2, Maximize2, AlertCircle, PanelLeft,
  Search, X, BookOpen, RotateCw, ChevronDown,
} from 'lucide-react'
import { usePreviewStore } from '@/store/usePreviewStore'
import { useFilesStore } from '@/store/useFilesStore'
import { readFileBase64 } from '@/lib/pdf-bridge'
import { cn, formatFileSize } from '@/lib/utils'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64)
  const arr = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i)
  return arr
}

function getMimeType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg',
    png: 'image/png', bmp: 'image/bmp',
    gif: 'image/gif', tiff: 'image/tiff', tif: 'image/tiff',
  }
  return map[ext] ?? 'application/octet-stream'
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface OutlineItem {
  title: string
  dest: unknown
  items: OutlineItem[]
  bold?: boolean
}

interface SearchMatch {
  page: number
  text: string
}

// ─── Empty / Error states ─────────────────────────────────────────────────────

function EmptyPreview() {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-4 select-none">
      <div className="w-16 h-16 rounded-2xl flex items-center justify-center"
           style={{ background: 'hsl(var(--card))' }}>
        <FileText size={26} style={{ color: 'hsl(var(--text-3))' }} />
      </div>
      <div className="text-center">
        <p className="text-sm font-medium" style={{ color: 'hsl(var(--text-3))' }}>
          Aucun fichier sélectionné
        </p>
        <p className="text-xs mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          Cliquez sur un fichier dans la liste pour l'afficher ici
        </p>
      </div>
      <div className="flex items-center gap-4 text-[11px] mt-2" style={{ color: 'hsl(var(--text-3))' }}>
        <span>← → naviguer entre les pages</span>
        <span>Ctrl + molette pour zoomer</span>
      </div>
    </div>
  )
}

function ErrorPreview({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 px-8">
      <AlertCircle size={28} style={{ color: 'hsl(var(--danger))' }} />
      <p className="text-sm font-medium text-center" style={{ color: 'hsl(var(--danger))' }}>
        Échec de l'aperçu
      </p>
      <p className="text-xs text-center max-w-xs" style={{ color: 'hsl(var(--text-3))' }}>
        {message}
      </p>
    </div>
  )
}

// ─── Doc preview (office files) ──────────────────────────────────────────────

const DOC_LABEL: Record<string, string> = {
  docx: 'DOCX', doc: 'DOC', xlsx: 'XLSX', xls: 'XLS',
  pptx: 'PPTX', ppt: 'PPT', odt: 'ODT', txt: 'TXT',
}

function DocPreview({ fileName, ext, size }: { fileName: string; ext: string; size?: number }) {
  const label = DOC_LABEL[ext] ?? ext.toUpperCase()
  return (
    <div className="flex flex-col items-center justify-center gap-6 select-none px-10 text-center">
      <div
        className="w-20 h-20 rounded-2xl flex items-center justify-center"
        style={{ background: 'hsl(var(--tool-office2pdf) / 0.10)' }}
      >
        <File size={36} style={{ color: 'hsl(var(--tool-office2pdf))' }} />
      </div>

      <div className="flex flex-col items-center gap-2">
        <p
          className="text-[13px] font-semibold truncate max-w-[260px]"
          style={{ color: 'hsl(var(--text))' }}
          title={fileName}
        >
          {fileName}
        </p>
        <div className="flex items-center gap-2">
          <span
            className="text-[10px] font-bold px-1.5 py-0.5 rounded"
            style={{
              background: 'hsl(var(--tool-office2pdf) / 0.12)',
              color: 'hsl(var(--tool-office2pdf))',
            }}
          >
            {label}
          </span>
          {size != null && size > 0 && (
            <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
              {formatFileSize(size)}
            </span>
          )}
        </div>
      </div>

      <p
        className="text-[11px] leading-relaxed max-w-[220px]"
        style={{ color: 'hsl(var(--text-3))' }}
      >
        Aperçu non disponible — utilisez un outil de conversion pour traiter ce fichier.
      </p>
    </div>
  )
}

// ─── PDF Canvas ───────────────────────────────────────────────────────────────

function PdfCanvas({
  pdfData, page, zoom, rotation, onLoad, onError,
}: {
  pdfData: Uint8Array
  page: number
  zoom: number
  rotation: number
  onLoad: (total: number, doc: pdfjs.PDFDocumentProxy) => void
  onError: (msg: string) => void
}) {
  const canvasRef     = useRef<HTMLCanvasElement>(null)
  const docRef        = useRef<pdfjs.PDFDocumentProxy | null>(null)
  const renderTaskRef = useRef<pdfjs.RenderTask | null>(null)
  const loadedDataRef = useRef<Uint8Array | null>(null)
  const [docReady, setDocReady] = useState(false)

  useEffect(() => {
    return () => {
      renderTaskRef.current?.cancel()
      docRef.current?.destroy()
      docRef.current = null
    }
  }, [])

  useEffect(() => {
    if (loadedDataRef.current === pdfData) return
    loadedDataRef.current = pdfData
    let cancelled = false
    setDocReady(false)

    const load = async () => {
      try {
        renderTaskRef.current?.cancel()
        await docRef.current?.destroy()
        docRef.current = null
        const doc = await pdfjs.getDocument({ data: pdfData.slice() }).promise
        if (cancelled) { doc.destroy(); return }
        docRef.current = doc
        onLoad(doc.numPages, doc)
        setDocReady(true)
      } catch (err) {
        if (!cancelled) onError(`Impossible de charger le PDF : ${err}`)
      }
    }

    load()
    return () => {
      cancelled = true
      loadedDataRef.current = null
    }
  }, [pdfData, onLoad, onError])

  useEffect(() => {
    if (!docRef.current) return
    let cancelled = false

    const render = async () => {
      if (!docRef.current || !canvasRef.current) return
      try {
        renderTaskRef.current?.cancel()
        const pdfPage  = await docRef.current.getPage(page)
        if (cancelled) return
        const canvas   = canvasRef.current
        const ctx      = canvas.getContext('2d')
        if (!ctx) return
        const dpr      = window.devicePixelRatio || 1
        const viewport = pdfPage.getViewport({ scale: zoom * dpr, rotation })
        canvas.width        = viewport.width
        canvas.height       = viewport.height
        canvas.style.width  = `${viewport.width  / dpr}px`
        canvas.style.height = `${viewport.height / dpr}px`
        const task = pdfPage.render({ canvasContext: ctx, viewport, canvas })
        renderTaskRef.current = task
        await task.promise
      } catch (err: unknown) {
        if (err instanceof Error && err.message !== 'Rendering cancelled') {
          if (!cancelled) onError(`Erreur de rendu : ${err.message}`)
        }
      }
    }

    render()
    return () => { cancelled = true }
  }, [page, zoom, rotation, docReady, onError])

  return (
    <canvas
      ref={canvasRef}
      className="rounded"
      style={{ boxShadow: '0 8px 40px hsl(221 39% 3% / 0.7)' }}
    />
  )
}

// ─── Image preview ────────────────────────────────────────────────────────────

function ImagePreview({ imgSrc, zoom }: { imgSrc: string; zoom: number }) {
  return (
    <img
      src={imgSrc}
      alt="Aperçu"
      className="rounded max-w-full"
      style={{
        transform: `scale(${zoom})`,
        transformOrigin: 'top center',
        transition: 'transform 150ms ease',
        boxShadow: '0 8px 40px hsl(221 39% 3% / 0.7)',
      }}
    />
  )
}

// ─── Toolbar button ───────────────────────────────────────────────────────────

function ToolBtn({ onClick, disabled = false, title, active = false, children }: {
  onClick: () => void
  disabled?: boolean
  title?: string
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'p-1.5 rounded-md transition-all duration-100',
        'disabled:opacity-30 disabled:cursor-not-allowed',
      )}
      style={{
        color: active ? 'hsl(var(--primary))' : 'hsl(var(--text-2))',
        background: active ? 'hsl(var(--primary) / 0.12)' : 'transparent',
      }}
      onMouseEnter={(e) => {
        if (!disabled) {
          e.currentTarget.style.background = active ? 'hsl(var(--primary) / 0.2)' : 'hsl(var(--hover))'
          e.currentTarget.style.color = active ? 'hsl(var(--primary))' : 'hsl(var(--text))'
        }
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = active ? 'hsl(var(--primary) / 0.12)' : 'transparent'
        e.currentTarget.style.color = active ? 'hsl(var(--primary))' : 'hsl(var(--text-2))'
      }}
    >
      {children}
    </button>
  )
}

// ─── Zoom preset picker ───────────────────────────────────────────────────────

const ZOOM_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0]

function ZoomPicker({ zoom, onChange }: { zoom: number; onChange: (z: number) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-0.5 px-2 py-1 rounded-md text-xs tabular-nums font-medium transition-all min-w-[56px] justify-center"
        style={{ color: 'hsl(var(--text-2))' }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = 'hsl(var(--hover))'
          e.currentTarget.style.color = 'hsl(var(--text))'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = 'transparent'
          e.currentTarget.style.color = 'hsl(var(--text-2))'
        }}
        title="Niveaux de zoom"
      >
        {Math.round(zoom * 100)} %
        <ChevronDown size={10} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className="absolute top-full mt-1 left-1/2 -translate-x-1/2 z-50 rounded-lg py-1 min-w-[100px]"
            style={{
              background: 'hsl(var(--surface))',
              border: '1px solid hsl(var(--border))',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            {ZOOM_PRESETS.map(z => (
              <button
                key={z}
                onClick={() => { onChange(z); setOpen(false) }}
                className="w-full px-3 py-1.5 text-xs text-left transition-colors"
                style={{
                  color: Math.abs(zoom - z) < 0.01 ? 'hsl(var(--primary))' : 'hsl(var(--text-2))',
                  background: Math.abs(zoom - z) < 0.01 ? 'hsl(var(--primary) / 0.1)' : 'transparent',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'hsl(var(--hover))')}
                onMouseLeave={(e) => (e.currentTarget.style.background = Math.abs(zoom - z) < 0.01 ? 'hsl(var(--primary) / 0.1)' : 'transparent')}
              >
                {Math.round(z * 100)} %
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// ─── Search panel ─────────────────────────────────────────────────────────────

function SearchPanel({
  pdfDoc,
  onNavigate,
  onClose,
}: {
  pdfDoc: pdfjs.PDFDocumentProxy | null
  onNavigate: (page: number) => void
  onClose: () => void
}) {
  const [query, setQuery]     = useState('')
  const [matches, setMatches] = useState<SearchMatch[]>([])
  const [cursor, setCursor]   = useState(0)
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  const runSearch = useCallback(async (q: string) => {
    if (!pdfDoc || !q.trim()) { setMatches([]); return }
    setSearching(true)
    const results: SearchMatch[] = []
    const lower = q.toLowerCase()
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p)
      const tc = await page.getTextContent()
      const text = tc.items.map((it: unknown) => (it as { str: string }).str).join(' ')
      if (text.toLowerCase().includes(lower)) {
        results.push({ page: p, text: text.substring(0, 80) })
      }
    }
    setMatches(results)
    setCursor(0)
    if (results.length > 0) onNavigate(results[0].page)
    setSearching(false)
  }, [pdfDoc, onNavigate])

  useEffect(() => {
    const t = setTimeout(() => { if (query.trim().length >= 2) runSearch(query) }, 400)
    return () => clearTimeout(t)
  }, [query, runSearch])

  const goTo = (idx: number) => {
    const i = (idx + matches.length) % matches.length
    setCursor(i)
    onNavigate(matches[i].page)
  }

  return (
    <div
      className="flex items-center gap-2 px-3 py-2 border-b"
      style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
    >
      <Search size={13} style={{ color: 'hsl(var(--text-3))', flexShrink: 0 }} />
      <input
        ref={inputRef}
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') goTo(e.shiftKey ? cursor - 1 : cursor + 1)
          if (e.key === 'Escape') onClose()
        }}
        placeholder="Rechercher dans le document…"
        className="flex-1 bg-transparent text-sm outline-none"
        style={{ color: 'hsl(var(--text))' }}
      />
      {searching && <Loader2 size={12} className="animate-spin shrink-0" style={{ color: 'hsl(var(--text-3))' }} />}
      {matches.length > 0 && (
        <span className="text-[11px] shrink-0 tabular-nums" style={{ color: 'hsl(var(--text-3))' }}>
          {cursor + 1} / {matches.length}
        </span>
      )}
      {query && matches.length === 0 && !searching && (
        <span className="text-[11px] shrink-0" style={{ color: 'hsl(var(--danger))' }}>
          Aucun résultat
        </span>
      )}
      {matches.length > 1 && (
        <>
          <ToolBtn onClick={() => goTo(cursor - 1)} title="Précédent (Maj+Entrée)">
            <ChevronLeft size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => goTo(cursor + 1)} title="Suivant (Entrée)">
            <ChevronRight size={13} />
          </ToolBtn>
        </>
      )}
      <ToolBtn onClick={onClose} title="Fermer la recherche (Échap)">
        <X size={13} />
      </ToolBtn>
    </div>
  )
}

// ─── Outline panel ────────────────────────────────────────────────────────────

function OutlineNode({
  item, onNavigate, doc, depth = 0,
}: {
  item: OutlineItem
  onNavigate: (page: number) => void
  doc: pdfjs.PDFDocumentProxy
  depth?: number
}) {
  const [open, setOpen] = useState(depth === 0)

  const handleClick = async () => {
    if (item.items.length > 0) setOpen(o => !o)
    try {
      if (!item.dest) return
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let dest: any = item.dest
      if (typeof dest === 'string') dest = await doc.getDestination(dest)
      if (!Array.isArray(dest)) return
      const ref = dest[0] as { num: number; gen: number }
      const idx = await doc.getPageIndex(ref)
      onNavigate(idx + 1)
    } catch { /* ignore */ }
  }

  return (
    <div>
      <button
        onClick={handleClick}
        className="w-full text-left px-2 py-1 rounded transition-colors text-[11px] flex items-center gap-1.5"
        style={{
          paddingLeft: `${8 + depth * 12}px`,
          color: 'hsl(var(--text-2))',
          fontWeight: item.bold ? 600 : 400,
        }}
        onMouseEnter={(e) => (e.currentTarget.style.background = 'hsl(var(--hover))')}
        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
      >
        {item.items.length > 0 && (
          <ChevronRight
            size={10}
            style={{
              transform: open ? 'rotate(90deg)' : 'none',
              transition: 'transform 150ms',
              flexShrink: 0,
              color: 'hsl(var(--text-3))',
            }}
          />
        )}
        <span className="truncate">{item.title}</span>
      </button>
      {open && item.items.map((child, i) => (
        <OutlineNode key={i} item={child} onNavigate={onNavigate} doc={doc} depth={depth + 1} />
      ))}
    </div>
  )
}

function OutlinePanel({
  doc, onNavigate,
}: {
  doc: pdfjs.PDFDocumentProxy
  onNavigate: (page: number) => void
}) {
  const [outline, setOutline] = useState<OutlineItem[] | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    doc.getOutline().then((o: OutlineItem[] | null) => {
      setOutline(o)
      setLoading(false)
    })
  }, [doc])

  return (
    <div
      className="w-[180px] shrink-0 border-r flex flex-col overflow-hidden"
      style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
    >
      <div
        className="px-3 py-2 border-b shrink-0 flex items-center gap-1.5"
        style={{ borderColor: 'hsl(var(--border-subtle))' }}
      >
        <BookOpen size={12} style={{ color: 'hsl(var(--text-3))' }} />
        <span className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: 'hsl(var(--text-3))' }}>
          Plan
        </span>
      </div>
      <div className="flex-1 overflow-y-auto p-1">
        {loading && (
          <div className="flex items-center justify-center h-12">
            <Loader2 size={14} className="animate-spin" style={{ color: 'hsl(var(--text-3))' }} />
          </div>
        )}
        {!loading && (!outline || outline.length === 0) && (
          <p className="text-[10px] text-center py-4" style={{ color: 'hsl(var(--text-3))' }}>
            Aucun signet disponible
          </p>
        )}
        {outline?.map((item, i) => (
          <OutlineNode key={i} item={item} onNavigate={onNavigate} doc={doc} />
        ))}
      </div>
    </div>
  )
}

// ─── Main PdfViewer ───────────────────────────────────────────────────────────

export function PdfViewer() {
  const {
    previewPath, currentPage, totalPages, zoom, isLoading,
    setCurrentPage, setTotalPages, setLoading,
    zoomIn, zoomOut, resetZoom, setZoom, nextPage, prevPage,
    firstPage, lastPage, skipPages,
  } = usePreviewStore()

  const { files, activeFileId } = useFilesStore()
  const activeFile = files.find((f) => f.id === activeFileId)

  const [pdfData,       setPdfData]       = useState<Uint8Array | null>(null)
  const [imgSrc,        setImgSrc]        = useState<string | null>(null)
  const [txtContent,    setTxtContent]    = useState<string | null>(null)
  const [loadError,     setLoadError]     = useState<string | null>(null)
  const [pageInput,     setPageInput]     = useState('')
  const [isFullscreen,  setFullscreen]    = useState(false)

  // Panel states
  const [showThumbs,    setShowThumbs]    = useState(true)
  const [showOutline,   setShowOutline]   = useState(false)
  const [showSearch,    setShowSearch]    = useState(false)

  // Local view state (not saved to file)
  const [viewRotation,  setViewRotation]  = useState(0)

  // PDF.js document reference (set once loaded, for search/outline)
  const [pdfDoc, setPdfDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)

  // Container ref for fit-to-width calculation
  const containerRef = useRef<HTMLDivElement>(null)

  const ext   = previewPath?.split('.').pop()?.toLowerCase() ?? ''
  const isPdf = ext === 'pdf'
  const isImg = ['jpg', 'jpeg', 'png', 'bmp', 'tiff', 'tif', 'gif'].includes(ext)
  const isTxt = ext === 'txt'
  const isDoc = !isPdf && !isImg  // office + txt

  // Reset panels when file changes
  useEffect(() => {
    setShowSearch(false)
    setViewRotation(0)
    setPdfDoc(null)
  }, [previewPath])

  // ── Load file bytes via Rust ──────────────────────────────────────────────
  useEffect(() => {
    if (!previewPath) {
      setPdfData(null); setImgSrc(null); setTxtContent(null); setLoadError(null); return
    }

    // Office docs (non-txt) : aucun chargement nécessaire, carte info directe
    if (isDoc && !isTxt) {
      setPdfData(null); setImgSrc(null); setTxtContent(null); setLoadError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setPdfData(null); setImgSrc(null); setTxtContent(null); setLoadError(null); setLoading(true)

    const load = async () => {
      try {
        const b64 = await readFileBase64(previewPath)
        if (cancelled) return
        if (isPdf) {
          setPdfData(base64ToUint8Array(b64))
          setLoading(false)
        } else if (isImg) {
          const mime = getMimeType(previewPath)
          setImgSrc(`data:${mime};base64,${b64}`)
          setLoading(false)
        } else if (isTxt) {
          const bytes = base64ToUint8Array(b64)
          setTxtContent(new TextDecoder('utf-8').decode(bytes))
          setLoading(false)
        }
      } catch (err) {
        if (!cancelled) { setLoadError(String(err)); setLoading(false) }
      }
    }

    load()
    return () => { cancelled = true }
  }, [previewPath, isPdf, isImg, isTxt, isDoc, ext, setLoading])

  // ── PdfCanvas callbacks ───────────────────────────────────────────────────
  const handlePdfLoad = useCallback((total: number, doc: pdfjs.PDFDocumentProxy) => {
    setTotalPages(total)
    setPdfDoc(doc)
  }, [setTotalPages])

  const handlePdfError = useCallback((msg: string) => {
    setLoadError(msg)
  }, [])

  // ── Fit to width ──────────────────────────────────────────────────────────
  const fitToWidth = useCallback(async () => {
    if (!pdfDoc || !containerRef.current) return
    const page = await pdfDoc.getPage(currentPage)
    const containerW = containerRef.current.clientWidth - 48 // subtract padding
    const viewport = page.getViewport({ scale: 1.0 })
    const scale = containerW / viewport.width
    setZoom(Math.round(scale * 100) / 100)
  }, [pdfDoc, currentPage, setZoom])

  const fitToPage = useCallback(async () => {
    if (!pdfDoc || !containerRef.current) return
    const page = await pdfDoc.getPage(currentPage)
    const containerW = containerRef.current.clientWidth - 48
    const containerH = containerRef.current.clientHeight - 48
    const viewport = page.getViewport({ scale: 1.0 })
    const scale = Math.min(containerW / viewport.width, containerH / viewport.height)
    setZoom(Math.round(scale * 100) / 100)
  }, [pdfDoc, currentPage, setZoom])

  // ── Keyboard navigation ───────────────────────────────────────────────────
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!previewPath) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT') return
      if (e.key === 'ArrowRight' && e.shiftKey) { skipPages(10); return }
      if (e.key === 'ArrowLeft'  && e.shiftKey) { skipPages(-10); return }
      if (e.key === 'ArrowRight') nextPage()
      if (e.key === 'ArrowLeft')  prevPage()
      if (e.key === 'Home') firstPage()
      if (e.key === 'End')  lastPage()
      if (e.key === '+' || e.key === '=') zoomIn()
      if (e.key === '-') zoomOut()
      if (e.key === '0') resetZoom()
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); setShowSearch(s => !s) }
      if (e.key === 'Escape') { setShowSearch(false); setFullscreen(false) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [previewPath, nextPage, prevPage, firstPage, lastPage, skipPages, zoomIn, zoomOut, resetZoom])

  // ── Ctrl+scroll zoom ──────────────────────────────────────────────────────
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    e.deltaY < 0 ? zoomIn() : zoomOut()
  }, [zoomIn, zoomOut])

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const n = parseInt(pageInput)
    if (!isNaN(n)) setCurrentPage(n)
    setPageInput('')
  }

  if (!previewPath) return <EmptyPreview />
  const fileName = previewPath.split(/[\\/]/).pop() ?? ''

  return (
    <div className="flex flex-col h-full">

      {/* ── Main toolbar ── */}
      <div
        className="flex items-center justify-between px-2 py-1.5 shrink-0 border-b gap-1"
        style={{ borderColor: 'hsl(var(--border-subtle))', background: 'hsl(var(--surface))' }}
      >
        {/* Left — page nav */}
        <div className="flex items-center gap-0.5">
          {isPdf && totalPages > 0 && (
            <>
              <ToolBtn onClick={firstPage} disabled={currentPage <= 1} title="Première page (Début)">
                <SkipBack size={12} />
              </ToolBtn>
              <ToolBtn onClick={() => skipPages(-10)} disabled={currentPage <= 1} title="-10 pages (Maj+←)">
                <ChevronsLeft size={13} />
              </ToolBtn>
              <ToolBtn onClick={prevPage} disabled={currentPage <= 1} title="Page précédente (←)">
                <ChevronLeft size={13} />
              </ToolBtn>

              <form onSubmit={handlePageSubmit} className="flex items-center gap-1 mx-1">
                <input
                  type="text"
                  value={pageInput || String(currentPage)}
                  onChange={(e) => setPageInput(e.target.value)}
                  onFocus={() => setPageInput(String(currentPage))}
                  onBlur={() => setPageInput('')}
                  className="text-center text-xs rounded py-0.5 outline-none w-8"
                  style={{
                    background: 'hsl(var(--card))',
                    border: '1px solid hsl(var(--border))',
                    color: 'hsl(var(--text))',
                  }}
                />
                <span className="text-xs" style={{ color: 'hsl(var(--text-3))' }}>/ {totalPages}</span>
              </form>

              <ToolBtn onClick={nextPage} disabled={currentPage >= totalPages} title="Page suivante (→)">
                <ChevronRight size={13} />
              </ToolBtn>
              <ToolBtn onClick={() => skipPages(10)} disabled={currentPage >= totalPages} title="+10 pages (Maj+→)">
                <ChevronsRight size={13} />
              </ToolBtn>
              <ToolBtn onClick={lastPage} disabled={currentPage >= totalPages} title="Dernière page (Fin)">
                <SkipForward size={12} />
              </ToolBtn>
            </>
          )}
        </div>

        {/* Center — zoom (masqué pour les docs Office) */}
        {!isDoc && (
          <div className="flex items-center gap-0.5">
            <ToolBtn onClick={zoomOut} title="Zoom arrière (-)">
              <ZoomOut size={13} />
            </ToolBtn>
            <ZoomPicker zoom={zoom} onChange={setZoom} />
            <ToolBtn onClick={zoomIn} title="Zoom avant (+)">
              <ZoomIn size={13} />
            </ToolBtn>
            {isPdf && pdfDoc && (
              <>
                <div className="w-px h-4 mx-1" style={{ background: 'hsl(var(--border))' }} />
                <ToolBtn onClick={fitToWidth} title="Ajuster à la largeur">
                  <span className="text-[10px] font-semibold px-0.5">↔</span>
                </ToolBtn>
                <ToolBtn onClick={fitToPage} title="Ajuster à la page">
                  <span className="text-[10px] font-semibold px-0.5">⛶</span>
                </ToolBtn>
              </>
            )}
          </div>
        )}

        {/* Right — panels + tools */}
        <div className="flex items-center gap-0.5">
          {isPdf && totalPages > 0 && (
            <>
              <ToolBtn onClick={() => setShowSearch(s => !s)} active={showSearch} title="Rechercher dans le document (Ctrl+F)">
                <Search size={13} />
              </ToolBtn>
              <ToolBtn
                onClick={() => { setShowOutline(o => !o); setShowThumbs(false) }}
                active={showOutline}
                title="Plan du document"
              >
                <BookOpen size={13} />
              </ToolBtn>
              <ToolBtn
                onClick={() => { setShowThumbs(t => !t); setShowOutline(false) }}
                active={showThumbs}
                title="Vignettes de pages"
              >
                <PanelLeft size={13} />
              </ToolBtn>
              <ToolBtn
                onClick={() => setViewRotation(r => (r + 90) % 360)}
                title="Pivoter la vue de 90° (sans sauvegarder)"
              >
                <RotateCw size={13} />
              </ToolBtn>
            </>
          )}
          <div className="w-px h-4 mx-0.5" style={{ background: 'hsl(var(--border))' }} />
          <span className="text-[10px] truncate max-w-[90px]" style={{ color: 'hsl(var(--text-3))' }} title={fileName}>
            {fileName}
          </span>
          <ToolBtn onClick={() => setFullscreen(!isFullscreen)} title="Plein écran">
            <Maximize2 size={12} />
          </ToolBtn>
        </div>
      </div>

      {/* ── Search panel ── */}
      {showSearch && isPdf && (
        <SearchPanel
          pdfDoc={pdfDoc}
          onNavigate={setCurrentPage}
          onClose={() => setShowSearch(false)}
        />
      )}

      {/* ── Canvas area ── */}
      <div className={cn('flex-1 min-h-0 flex overflow-hidden', isFullscreen && 'fixed inset-0 z-50')}>

        {/* Outline panel — PDF uniquement */}
        {isPdf && pdfDoc && showOutline && !isFullscreen && (
          <OutlinePanel doc={pdfDoc} onNavigate={setCurrentPage} />
        )}

        {/* Thumbnail strip — PDF uniquement */}
        {isPdf && pdfData && showThumbs && !showOutline && totalPages > 0 && !isFullscreen && (
          <div
            className="w-[112px] shrink-0 overflow-y-auto border-r"
            style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
          >
            <ThumbnailStrip
              pdfData={pdfData}
              totalPages={totalPages}
              currentPage={currentPage}
              onPageSelect={setCurrentPage}
            />
          </div>
        )}

        {/* Doc Office — carte info */}
        {isDoc && !isTxt && !isLoading && (
          <div
            className="flex-1 flex items-center justify-center"
            style={{ background: 'hsl(var(--bg))' }}
          >
            <DocPreview fileName={fileName} ext={ext} size={activeFile?.size} />
          </div>
        )}

        {/* TXT — aperçu texte brut */}
        {isTxt && txtContent != null && !isLoading && (
          <div
            className="flex-1 overflow-auto p-6"
            style={{ background: 'hsl(var(--bg))' }}
          >
            <pre
              className="text-[12px] font-mono leading-relaxed whitespace-pre-wrap break-all"
              style={{ color: 'hsl(var(--text-2))' }}
            >
              {txtContent}
            </pre>
          </div>
        )}

        {/* Main canvas — PDF / Image */}
        {!isDoc && (
          <div
            ref={containerRef}
            onWheel={handleWheel}
            className="flex-1 overflow-auto flex items-start justify-center p-6 relative"
            style={{ background: 'hsl(var(--bg))' }}
            onClick={isFullscreen ? () => setFullscreen(false) : undefined}
          >
            {/* Dot grid */}
            <div
              className="absolute inset-0 pointer-events-none opacity-[0.025]"
              style={{
                backgroundImage: 'radial-gradient(circle, hsl(var(--text)) 1px, transparent 1px)',
                backgroundSize: '24px 24px',
              }}
            />

            {/* Loading */}
            {isLoading && (
              <div className="absolute inset-0 flex items-center justify-center z-10">
                <div className="flex flex-col items-center gap-3">
                  <Loader2 size={22} className="animate-spin" style={{ color: 'hsl(var(--text-3))' }} />
                  <p className="text-xs" style={{ color: 'hsl(var(--text-3))' }}>Chargement…</p>
                </div>
              </div>
            )}

            {loadError && <ErrorPreview message={loadError} />}

            {!loadError && !isLoading && (
              <div className="relative">
                {isPdf && pdfData && (
                  <PdfCanvas
                    pdfData={pdfData}
                    page={currentPage}
                    zoom={zoom}
                    rotation={viewRotation}
                    onLoad={handlePdfLoad}
                    onError={handlePdfError}
                  />
                )}
                {isImg && imgSrc && <ImagePreview imgSrc={imgSrc} zoom={zoom} />}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Status bar ── */}
      <div
        className="flex items-center gap-3 px-3 py-1.5 shrink-0 border-t text-[11px]"
        style={{
          borderColor: 'hsl(var(--border-subtle))',
          background: 'hsl(var(--surface))',
          color: 'hsl(var(--text-3))',
        }}
      >
        {isPdf && totalPages > 0 && (
          <>
            <span>Page {currentPage} sur {totalPages}</span>
            <span style={{ color: 'hsl(var(--border))' }}>·</span>
          </>
        )}
        <span>Zoom {Math.round(zoom * 100)} %</span>
        {viewRotation !== 0 && (
          <>
            <span style={{ color: 'hsl(var(--border))' }}>·</span>
            <span>Vue pivotée {viewRotation}°</span>
          </>
        )}
        {activeFile?.size ? (
          <>
            <span style={{ color: 'hsl(var(--border))' }}>·</span>
            <span>{activeFile.extension.toUpperCase()}</span>
          </>
        ) : null}
        <span className="ml-auto truncate max-w-[200px]">{fileName}</span>
      </div>
    </div>
  )
}
