import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { pdfjs } from '@/lib/pdfjs-config'

const THUMB_WIDTH = 84 // target canvas width in CSS pixels

// ─── Individual page thumbnail ────────────────────────────────────────────────

function PageThumb({
  doc,
  pageNum,
  isActive,
  onSelect,
}: {
  doc: PDFDocumentProxy
  pageNum: number
  isActive: boolean
  onSelect: () => void
}) {
  const rootRef   = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Scroll active thumbnail into view within the strip
  useEffect(() => {
    if (isActive) {
      rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [isActive])

  // Lazy render via IntersectionObserver
  useEffect(() => {
    const el = rootRef.current
    if (!el) return

    let rendered = false

    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting || rendered) return
        rendered = true
        observer.disconnect()

        try {
          const page     = await doc.getPage(pageNum)
          const vp1      = page.getViewport({ scale: 1 })
          const scale    = THUMB_WIDTH / vp1.width
          const viewport = page.getViewport({ scale })
          const canvas   = canvasRef.current
          if (!canvas) return

          const dpr = window.devicePixelRatio || 1
          canvas.width        = viewport.width  * dpr
          canvas.height       = viewport.height * dpr
          canvas.style.width  = `${viewport.width}px`
          canvas.style.height = `${viewport.height}px`

          const ctx = canvas.getContext('2d')
          if (!ctx) return
          ctx.scale(dpr, dpr)
          await page.render({ canvasContext: ctx, viewport, canvas }).promise
        } catch {
          // doc may have been destroyed while rendering
        }
      },
      { threshold: 0.05 },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [doc, pageNum])

  return (
    <div
      ref={rootRef}
      onClick={onSelect}
      className="flex flex-col items-center gap-1 px-2 py-1.5 cursor-pointer rounded-md transition-all"
      style={{
        background: isActive ? 'hsl(var(--primary) / 0.12)' : 'transparent',
      }}
      onMouseEnter={(e) => {
        if (!isActive) e.currentTarget.style.background = 'hsl(var(--hover))'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = isActive
          ? 'hsl(var(--primary) / 0.12)'
          : 'transparent'
      }}
    >
      {/* Canvas wrapper with active indicator */}
      <div
        className="rounded overflow-hidden"
        style={{
          outline: isActive ? '2px solid hsl(var(--primary))' : '1px solid hsl(var(--border))',
          outlineOffset: isActive ? '1px' : '0',
        }}
      >
        <canvas
          ref={canvasRef}
          className="block rounded"
          style={{ width: THUMB_WIDTH, minHeight: 40, background: 'white' }}
        />
      </div>

      {/* Page number */}
      <span
        className="text-[9px] tabular-nums font-medium"
        style={{ color: isActive ? 'hsl(var(--primary))' : 'hsl(var(--text-3))' }}
      >
        {pageNum}
      </span>
    </div>
  )
}

// ─── Thumbnail Strip ──────────────────────────────────────────────────────────

export function ThumbnailStrip({
  pdfData,
  totalPages,
  currentPage,
  onPageSelect,
}: {
  pdfData: Uint8Array
  totalPages: number
  currentPage: number
  onPageSelect: (page: number) => void
}) {
  const docRef     = useRef<PDFDocumentProxy | null>(null)
  const loadedRef  = useRef<Uint8Array | null>(null)
  const [docReady, setDocReady] = useState(false)

  useEffect(() => {
    if (loadedRef.current === pdfData) return
    loadedRef.current = pdfData

    let cancelled = false
    setDocReady(false)

    pdfjs
      .getDocument({ data: pdfData.slice() })
      .promise.then((doc) => {
        if (cancelled) { doc.destroy(); return }
        docRef.current = doc
        setDocReady(true)
      })
      .catch(() => {})

    return () => {
      cancelled = true
      loadedRef.current = null
      docRef.current?.destroy()
      docRef.current = null
    }
  }, [pdfData])

  if (!docReady || !docRef.current || totalPages === 0) {
    // Skeleton placeholders while loading
    return (
      <div className="flex flex-col gap-1 p-2 overflow-y-auto">
        {Array.from({ length: Math.min(totalPages || 3, 8) }).map((_, i) => (
          <div
            key={i}
            className="skeleton mx-auto rounded"
            style={{ width: THUMB_WIDTH, height: 118 }}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-0.5 py-2 overflow-y-auto">
      {Array.from({ length: totalPages }, (_, i) => (
        <PageThumb
          key={i + 1}
          doc={docRef.current!}
          pageNum={i + 1}
          isActive={currentPage === i + 1}
          onSelect={() => onPageSelect(i + 1)}
        />
      ))}
    </div>
  )
}
