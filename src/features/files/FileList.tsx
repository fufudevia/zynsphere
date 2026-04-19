import { useCallback, useEffect } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  FileText,
  ImageIcon,
  File,
  X,
  GripVertical,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
} from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useFilesStore, type PaperFile } from '@/store/useFilesStore'
import { usePreviewStore } from '@/store/usePreviewStore'
import { getFileInfo, getPdfInfo, openAllFilesDialog } from '@/lib/pdf-bridge'
import { cn, formatFileSize } from '@/lib/utils'

// ─── File type badge ─────────────────────────────────────────────────────────
// Uses CSS variables (--type-*) so colors auto-adapt to dark/light theme.

const TYPE_META: Record<string, { cssVar: string; label: string }> = {
  // PDF & images
  pdf:  { cssVar: '--type-pdf',  label: 'PDF'  },
  jpg:  { cssVar: '--type-img',  label: 'JPG'  },
  jpeg: { cssVar: '--type-img',  label: 'JPEG' },
  png:  { cssVar: '--type-img',  label: 'PNG'  },
  bmp:  { cssVar: '--type-bmp',  label: 'BMP'  },
  tiff: { cssVar: '--type-tiff', label: 'TIFF' },
  tif:  { cssVar: '--type-tiff', label: 'TIF'  },
  gif:  { cssVar: '--type-gif',  label: 'GIF'  },
  // Documents Office
  docx: { cssVar: '--tool-office2pdf', label: 'DOCX' },
  doc:  { cssVar: '--tool-office2pdf', label: 'DOC'  },
  xlsx: { cssVar: '--tool-office2pdf', label: 'XLSX' },
  xls:  { cssVar: '--tool-office2pdf', label: 'XLS'  },
  pptx: { cssVar: '--tool-office2pdf', label: 'PPTX' },
  ppt:  { cssVar: '--tool-office2pdf', label: 'PPT'  },
  odt:  { cssVar: '--tool-office2pdf', label: 'ODT'  },
  txt:  { cssVar: '--tool-office2pdf', label: 'TXT'  },
}

function TypeBadge({ ext }: { ext: string }) {
  const meta = TYPE_META[ext]
  const bg    = meta ? `hsl(var(${meta.cssVar}) / 0.12)` : 'hsl(var(--card))'
  const color = meta ? `hsl(var(${meta.cssVar}))`        : 'hsl(var(--text-3))'
  const label = meta?.label ?? ext.toUpperCase()
  return (
    <span
      className="text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
      style={{ background: bg, color }}
    >
      {label}
    </span>
  )
}

// ─── Sortable File Item ───────────────────────────────────────────────────────

function FileItem({ file, index }: { file: PaperFile; index: number }) {
  const { selectedIds, activeFileId, selectFile, selectRange, removeFiles, moveFile, updateFile } =
    useFilesStore()
  const { setPreviewPath, previewPath } = usePreviewStore()

  const isSelected   = selectedIds.has(file.id)
  const isActive     = activeFileId === file.id
  const isPreviewing = previewPath === file.path

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: file.id })

  // Load file metadata on mount
  useEffect(() => {
    if (file.status !== 'loading') return
    let cancelled = false

    const load = async () => {
      try {
        const info = await getFileInfo(file.path)
        if (cancelled) return

        const updates: Partial<PaperFile> = { size: info.size, status: 'ready' }

        if (info.is_pdf) {
          try {
            const pdf = await getPdfInfo(file.path)
            if (!cancelled) updates.pageCount = pdf.page_count
          } catch { /* non-critical */ }
        }

        updateFile(file.id, updates)
      } catch {
        if (!cancelled) updateFile(file.id, { status: 'error', errorMessage: 'Lecture impossible' })
      }
    }

    load()
    return () => { cancelled = true }
  }, [file.id, file.path, file.status, updateFile])

  const handleClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      selectRange(file.id)
    } else {
      selectFile(file.id, e.ctrlKey || e.metaKey)
    }
    setPreviewPath(file.path)
  }

  const isHighlighted = isActive || isPreviewing || isSelected

  return (
    <motion.div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -12, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.15 }}
      className={cn('group relative rounded-lg cursor-pointer select-none', isDragging && 'opacity-40 z-50')}
      onClick={handleClick}
    >
      <div
        className="flex items-center gap-2 pl-1.5 pr-2 py-2 rounded-lg border transition-all duration-100"
        style={{
          background: isHighlighted
            ? 'hsl(var(--hover))'
            : 'transparent',
          borderColor: isActive || isPreviewing
            ? 'hsl(var(--primary) / 0.4)'
            : isSelected
            ? 'hsl(var(--border))'
            : 'transparent',
          boxShadow: isActive || isPreviewing
            ? '0 0 0 1px hsl(var(--primary) / 0.15) inset'
            : 'none',
        }}
        onMouseEnter={(e) => {
          if (!isHighlighted)
            e.currentTarget.style.background = 'hsl(var(--card))'
        }}
        onMouseLeave={(e) => {
          if (!isHighlighted)
            e.currentTarget.style.background = 'transparent'
        }}
      >
        {/* Active indicator bar */}
        {(isActive || isPreviewing) && (
          <div
            className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full"
            style={{ background: 'hsl(var(--primary))' }}
          />
        )}

        {/* Index number (always visible, inline) */}
        <span
          className="shrink-0 w-5 text-center text-[11px] tabular-nums font-semibold"
          style={{
            color: isHighlighted ? 'hsl(var(--primary))' : 'hsl(var(--text-3))',
          }}
        >
          {index + 1}
        </span>

        {/* Drag handle */}
        <div
          {...attributes}
          {...listeners}
          className="shrink-0 opacity-0 group-hover:opacity-50 hover:!opacity-90 transition-opacity cursor-grab active:cursor-grabbing"
          style={{ color: 'hsl(var(--text-3))' }}
        >
          <GripVertical size={14} />
        </div>

        {/* File type icon */}
        {(() => {
          const isDoc = !file.isPdf && !file.isImage
          const cssVar = file.isPdf ? '--type-pdf' : file.isImage ? '--type-img' : '--tool-office2pdf'
          return (
            <div
              className="shrink-0 w-7 h-7 rounded-md flex items-center justify-center"
              style={{
                background: `hsl(var(${cssVar}) / 0.12)`,
                color:      `hsl(var(${cssVar}))`,
              }}
            >
              {file.isPdf   ? <FileText  size={13} />
               : isDoc      ? <File      size={13} />
               :               <ImageIcon size={13} />}
            </div>
          )
        })()}

        {/* Name + meta */}
        <div className="flex-1 min-w-0">
          <p
            className="text-[13px] font-medium truncate leading-tight"
            style={{ color: isHighlighted ? 'hsl(var(--text))' : 'hsl(var(--text-2))' }}
          >
            {file.name}
          </p>
          <div className="flex items-center gap-1.5 mt-0.5">
            {file.status === 'loading' ? (
              <div className="skeleton h-2 w-12 rounded" />
            ) : file.status === 'error' ? (
              <span className="text-[11px]" style={{ color: 'hsl(var(--danger))' }}>
                {file.errorMessage}
              </span>
            ) : (
              <>
                <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
                  {formatFileSize(file.size)}
                </span>
                {file.pageCount && file.pageCount > 0 && (
                  <>
                    <span style={{ color: 'hsl(var(--border))' }}>·</span>
                    <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
                      {file.pageCount} p.
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Trailing slot: badge (default) → actions (on hover), same space, no layout shift */}
        <div className="relative flex items-center shrink-0 min-w-[56px] h-6 justify-end">
          <div className="absolute right-0 opacity-100 group-hover:opacity-0 transition-opacity pointer-events-none">
            <TypeBadge ext={file.extension} />
          </div>
          <div className="absolute right-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={(e) => { e.stopPropagation(); moveFile(file.id, -1) }}
              className="p-1 rounded transition-colors"
              style={{ color: 'hsl(var(--text-3))' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--text))')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
              title="Monter"
            >
              <ChevronUp size={12} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); moveFile(file.id, 1) }}
              className="p-1 rounded transition-colors"
              style={{ color: 'hsl(var(--text-3))' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--text))')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
              title="Descendre"
            >
              <ChevronDown size={12} />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); removeFiles([file.id]) }}
              className="p-1 rounded transition-colors"
              style={{ color: 'hsl(var(--text-3))' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--danger))')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
              title="Supprimer"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  )
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div
      className="flex-1 flex flex-col items-center justify-center gap-3 m-3 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-200 group"
      style={{ borderColor: 'hsl(var(--border))' }}
      onClick={onAdd}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = 'hsl(var(--primary) / 0.5)'
        e.currentTarget.style.background  = 'hsl(var(--primary) / 0.04)'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = 'hsl(var(--border))'
        e.currentTarget.style.background  = 'transparent'
      }}
    >
      <div
        className="w-12 h-12 rounded-2xl flex items-center justify-center transition-colors"
        style={{ background: 'hsl(var(--card))' }}
      >
        <Plus size={22} style={{ color: 'hsl(var(--text-3))' }} />
      </div>
      <div className="text-center px-4">
        <p className="text-[13px] font-medium" style={{ color: 'hsl(var(--text-2))' }}>
          Ajouter des fichiers
        </p>
        <p className="text-[11px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          PDF, image ou document Office — cliquez ou déposez ici
        </p>
      </div>
    </div>
  )
}

// ─── Main FileList ────────────────────────────────────────────────────────────

export function FileList() {
  const { files, selectedIds, reorderFiles, removeSelected, clearAll, clearSelection } = useFilesStore()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleAdd = useCallback(async () => {
    const paths = await openAllFilesDialog(true)
    if (paths.length > 0) useFilesStore.getState().addFiles(paths)
  }, [])

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = files.findIndex((f) => f.id === active.id)
    const to   = files.findIndex((f) => f.id === over.id)
    if (from !== -1 && to !== -1) reorderFiles(from, to)
  }

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Delete' && selectedIds.size > 0) removeSelected()
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        e.preventDefault()
        useFilesStore.getState().selectAll()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [selectedIds, removeSelected])

  const totalSize  = files.reduce((s, f) => s + f.size, 0)
  const pdfCount   = files.filter((f) => f.isPdf).length
  const imageCount = files.filter((f) => f.isImage).length
  const docCount   = files.filter((f) => !f.isPdf && !f.isImage).length

  return (
    <div className="flex flex-col h-full">

      {/* ── Header ── */}
      <div
        className="flex items-center justify-between px-3 py-2.5 shrink-0 border-b"
        style={{ borderColor: 'hsl(var(--border-subtle))' }}
      >
        <div className="flex items-center gap-2">
          <span
            className="text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: 'hsl(var(--text-3))' }}
          >
            Fichiers
          </span>
          {files.length > 0 && (
            <span
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
              style={{
                background: 'hsl(var(--primary) / 0.15)',
                color: 'hsl(var(--primary))',
              }}
            >
              {files.length}
            </span>
          )}
          {selectedIds.size > 1 && (
            <button
              onClick={clearSelection}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 transition-colors"
              style={{
                background: 'hsl(var(--tool-compress) / 0.15)',
                color:      'hsl(var(--tool-compress))',
              }}
              title="Cliquer pour désélectionner"
            >
              {selectedIds.size} sél.
              <X size={9} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {selectedIds.size > 0 && (
            <button
              onClick={removeSelected}
              className="p-1 rounded transition-colors"
              style={{ color: 'hsl(var(--text-3))' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--danger))')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
              title={`Supprimer ${selectedIds.size} fichier(s) sélectionné(s)`}
            >
              <Trash2 size={13} />
            </button>
          )}

          <button
            onClick={handleAdd}
            className="text-[11px] px-2 py-0.5 rounded-md border transition-all flex items-center gap-1"
            style={{
              color: 'hsl(var(--text-3))',
              borderColor: 'hsl(var(--border))',
              background: 'transparent',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'hsl(var(--primary))'
              e.currentTarget.style.background = 'hsl(var(--primary) / 0.08)'
              e.currentTarget.style.borderColor = 'hsl(var(--primary) / 0.4)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'hsl(var(--text-3))'
              e.currentTarget.style.background = 'transparent'
              e.currentTarget.style.borderColor = 'hsl(var(--border))'
            }}
            title="Ajouter des fichiers"
          >
            <Plus size={11} />
            Ajouter
          </button>

          {files.length > 0 && (
            <button
              onClick={clearAll}
              className="text-[11px] px-2 py-0.5 rounded-md border transition-all"
              style={{
                color: 'hsl(var(--text-3))',
                borderColor: 'hsl(var(--border))',
                background: 'transparent',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'hsl(var(--danger))'
                e.currentTarget.style.background = 'hsl(var(--danger) / 0.08)'
                e.currentTarget.style.borderColor = 'hsl(var(--danger) / 0.4)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'hsl(var(--text-3))'
                e.currentTarget.style.background = 'transparent'
                e.currentTarget.style.borderColor = 'hsl(var(--border))'
              }}
              title="Tout effacer"
            >
              Vider
            </button>
          )}
        </div>
      </div>

      {/* ── File breakdown pills ── */}
      {files.length > 0 && (
        <div
          className="flex items-center gap-1.5 px-3 py-2 shrink-0 border-b"
          style={{ borderColor: 'hsl(var(--border-subtle))' }}
        >
          {pdfCount > 0 && (
            <span
              className="text-[11px] px-2 py-0.5 rounded-full"
              style={{ background: 'hsl(var(--type-pdf) / 0.10)', color: 'hsl(var(--type-pdf))' }}
            >
              {pdfCount} PDF{pdfCount > 1 ? 's' : ''}
            </span>
          )}
          {imageCount > 0 && (
            <span
              className="text-[11px] px-2 py-0.5 rounded-full"
              style={{ background: 'hsl(var(--type-img) / 0.10)', color: 'hsl(var(--type-img))' }}
            >
              {imageCount} image{imageCount > 1 ? 's' : ''}
            </span>
          )}
          {docCount > 0 && (
            <span
              className="text-[11px] px-2 py-0.5 rounded-full"
              style={{ background: 'hsl(var(--tool-office2pdf) / 0.10)', color: 'hsl(var(--tool-office2pdf))' }}
            >
              {docCount} doc{docCount > 1 ? 's' : ''}
            </span>
          )}
          {totalSize > 0 && (
            <span
              className="text-[11px] ml-auto"
              style={{ color: 'hsl(var(--text-3))' }}
            >
              {formatFileSize(totalSize)}
            </span>
          )}
        </div>
      )}

      {/* ── List ── */}
      <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
        {files.length === 0 ? (
          <EmptyState onAdd={handleAdd} />
        ) : (
          <>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={files.map((f) => f.id)} strategy={verticalListSortingStrategy}>
                <div className="p-2 space-y-0.5">
                  <AnimatePresence initial={false}>
                    {files.map((file, index) => (
                      <FileItem key={file.id} file={file} index={index} />
                    ))}
                  </AnimatePresence>
                </div>
              </SortableContext>
            </DndContext>

            {/* Drop hint — informatif uniquement */}
            <div
              className="mx-2 mb-2 mt-auto px-3 py-2 rounded-lg border border-dashed flex items-center justify-center gap-1.5"
              style={{ borderColor: 'hsl(var(--border-subtle))' }}
            >
              <span className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
                Déposer PDF, images ou documents Office
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
