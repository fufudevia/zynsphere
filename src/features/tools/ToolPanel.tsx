import { useState, useEffect, useRef } from 'react'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  GitMerge, Scissors, RotateCw, Minimize2, Info,
  ImagePlus, Image, Trash2, FolderOpen, ExternalLink,
  CheckCircle2, AlertCircle, Loader2, ChevronRight, XCircle,
  GripVertical, Square, CheckSquare, FileText, ImageIcon,
  Clock, ChevronDown, Pencil, PenLine, Undo2,
  // Nouveaux outils
  LockOpen, Lock, Stamp, Hash, Layers, Wrench,
  FileOutput, FileInput, Globe, GitCompare, EyeOff, FormInput,
  Plus, X,
} from 'lucide-react'
import { toast } from 'sonner'
import { motion, AnimatePresence } from 'framer-motion'
import { useFilesStore, type PaperFile } from '@/store/useFilesStore'
import { useAppStore, type ActiveTool, type HistoryEntry } from '@/store/useAppStore'
import { usePreviewStore } from '@/store/usePreviewStore'
import { cn, parsePageRange, formatFileSize } from '@/lib/utils'
import {
  splitPdf, extractPages, deletePages,
  rotatePages, compressPdf, compressImage, editMetadata, clearMetadata,
  imagesToPdf, writeBytesToPath, readFileBase64,
  mergePdfsCustom, type MergeInput, type MergeProgressEvent,
  renameFile, addSignature,
  savePdfDialog, saveDirectoryDialog, saveImageDialog, revealInExplorer, openFile,
  // Nouveaux outils
  unlockPdf, protectPdf, addTextWatermark, addPageNumbers, flattenPdf, repairPdf,
  comparePdfs, redactPdfAreas, getFormFields, fillFormFields,
  officeToPdf, pdfToOfficeFormat, htmlToPdf,
  saveFileDialog, openAnyFileDialog,
  type ComparePdfsResult, type FormField, type RedactRegion,
} from '@/lib/pdf-bridge'
import { pdfjs } from '@/lib/pdfjs-config'
import { useLibreOfficeStatus } from '@/lib/useLibreOffice'
import { runBatch, suffixName } from '@/lib/batchRun'

// ─── Tool config ──────────────────────────────────────────────────────────────

interface ToolDef {
  id: ActiveTool
  label: string
  icon: React.ReactNode
  /** Override for the nav button icon — used when the nav needs a compound visual
   *  that would look cramped inside the header's icon box (e.g. "PDF → [icon]"). */
  navIcon?: React.ReactNode
  /** Override for the nav button label — use '' to hide it when `navIcon` already
   *  contains the full visual. Falls back to `label` when omitted. */
  navLabel?: string
  cssVar: string        // CSS variable name, e.g. '--tool-merge'
  description: string
}

interface ToolGroup {
  category: string
  tools: ToolDef[]
}

const TOOL_GROUPS: ToolGroup[] = [
  {
    category: 'Assembler',
    tools: [
      {
        id: 'merge',
        label: 'Fusionner',
        icon: <GitMerge size={16} />,
        cssVar: '--tool-merge',
        description:
          'Combiner plusieurs fichiers PDF, JPG, JPEG, PNG, BMP, TIFF ou GIF en un seul document PDF. Choisissez les fichiers et les pages à inclure.',
      },
    ],
  },
  {
    category: 'Pages',
    tools: [
      {
        id: 'split',
        label: 'Diviser',
        icon: <Scissors size={16} />,
        cssVar: '--tool-split',
        description:
          'Découper un fichier PDF en fichiers distincts : chaque page devient un fichier PDF séparé enregistré dans un dossier choisi.',
      },
      {
        id: 'extract',
        label: 'Extraire',
        icon: <Scissors size={16} />,
        cssVar: '--tool-extract',
        description:
          'Extraire un sous-ensemble de pages d\'un PDF et les enregistrer dans un nouveau fichier PDF.',
      },
      {
        id: 'delete-pages',
        label: 'Supprimer',
        icon: <Trash2 size={16} />,
        cssVar: '--tool-delete',
        description:
          'Supprimer des pages précises d\'un fichier PDF et enregistrer le document restant.',
      },
      {
        id: 'rotate',
        label: 'Pivoter',
        icon: <RotateCw size={16} />,
        cssVar: '--tool-rotate',
        description:
          'Faire pivoter une sélection de pages d\'un PDF à 90°, 180° ou 270° dans le sens horaire ou antihoraire.',
      },
    ],
  },
  {
    category: 'Conversion',
    tools: [
      {
        id: 'images-to-pdf',
        label: 'Images → PDF',
        icon: <ImagePlus size={16} />,
        cssVar: '--tool-img2pdf',
        description:
          'Convertir des images JPG, JPEG, PNG, BMP, TIFF ou GIF en un document PDF multi-pages dans l\'ordre de la liste.',
      },
      {
        id: 'pdf-to-images',
        label: 'PDF → Images',
        icon: <Image size={16} />,
        cssVar: '--tool-pdf2img',
        description:
          'Exporter chaque page d\'un PDF en image PNG, JPEG ou WebP, avec choix de la résolution (72 à 600 dpi) et de la qualité.',
      },
    ],
  },
  {
    category: 'Docs',
    tools: [
      {
        id: 'office-to-pdf',
        label: '→ PDF',
        icon: <FileInput size={16} />,
        cssVar: '--tool-office2pdf',
        description:
          'Convertir un fichier TXT, DOCX, ODT, XLSX ou PPTX en PDF via LibreOffice. LibreOffice doit être installé sur le système.',
      },
      {
        id: 'pdf-to-office',
        label: 'PDF →',
        icon: <FileOutput size={16} />,
        navIcon: (
          <span className="flex items-center gap-1.5">
            <span>PDF →</span>
            <FileOutput size={16} />
          </span>
        ),
        navLabel: '',
        cssVar: '--tool-pdf2office',
        description:
          'Convertir un PDF en TXT (natif) ou DOCX, ODT, XLSX, PPTX via LibreOffice.',
      },
      {
        id: 'html-to-pdf',
        label: 'HTML',
        icon: <Globe size={16} />,
        cssVar: '--tool-html2pdf',
        description:
          'Convertir une page HTML locale en PDF.',
      },
    ],
  },
  {
    category: 'Optimiser',
    tools: [
      {
        id: 'compress',
        label: 'Compresser',
        icon: <Minimize2 size={16} />,
        cssVar: '--tool-compress',
        description:
          'Réduire la taille d\'un PDF, d\'une image JPEG ou PNG selon trois niveaux d\'intensité, avec affichage du gain obtenu.',
      },
      {
        id: 'rename',
        label: 'Renommer',
        icon: <Pencil size={16} />,
        cssVar: '--tool-rename',
        description:
          'Renommer un fichier PDF ou image directement sur le disque, sans le déplacer ni le convertir.',
      },
    ],
  },
  {
    category: 'Sécurité',
    tools: [
      {
        id: 'protect-pdf',
        label: 'Protéger',
        icon: <Lock size={16} />,
        cssVar: '--tool-protect',
        description:
          'Chiffrer un PDF avec un mot de passe pour sécuriser les données sensibles. Chiffrement natif embarqué — aucun outil externe requis.',
      },
      {
        id: 'unlock-pdf',
        label: 'Déverrouiller',
        icon: <LockOpen size={16} />,
        cssVar: '--tool-unlock',
        description:
          'Retirer la protection par mot de passe d\'un PDF pour l\'utiliser librement. Déchiffrement natif embarqué — aucun outil externe requis.',
      },
    ],
  },
  {
    category: 'Annotation',
    tools: [
      {
        id: 'watermark',
        label: 'Filigrane',
        icon: <Stamp size={16} />,
        cssVar: '--tool-watermark',
        description:
          'Apposer un filigrane texte sur toutes les pages d\'un PDF : choisissez le texte, la taille, la couleur, la rotation et l\'opacité.',
      },
      {
        id: 'page-numbers',
        label: 'Numéros',
        icon: <Hash size={16} />,
        cssVar: '--tool-pagenums',
        description:
          'Ajouter des numéros de page à un PDF avec choix de l\'emplacement (coin, bord), la taille, le préfixe et le numéro de départ.',
      },
    ],
  },
  {
    category: 'Formulaire',
    tools: [
      {
        id: 'fill-form',
        label: 'Remplir',
        icon: <FormInput size={16} />,
        cssVar: '--tool-fillform',
        description:
          'Remplir les champs de formulaire d\'un PDF : texte, cases à cocher et listes déroulantes, sans impression ni scan.',
      },
      {
        id: 'redact-pdf',
        label: 'Censurer',
        icon: <EyeOff size={16} />,
        cssVar: '--tool-redact',
        description:
          'Masquer des zones d\'un PDF avec des rectangles opaques pour supprimer ou cacher du contenu sensible.',
      },
    ],
  },
  {
    category: 'Utilitaires',
    tools: [
      {
        id: 'repair-pdf',
        label: 'Réparer',
        icon: <Wrench size={16} />,
        cssVar: '--tool-repair',
        description:
          'Tenter de restaurer un PDF corrompu en le rechargeant et en reconstruisant sa structure interne.',
      },
      {
        id: 'flatten-pdf',
        label: 'Aplatir',
        icon: <Layers size={16} />,
        cssVar: '--tool-flatten',
        description:
          'Supprimer les champs de formulaire interactifs d\'un PDF pour empêcher toute modification ou falsification.',
      },
      {
        id: 'compare-pdf',
        label: 'Diff',
        icon: <GitCompare size={16} />,
        cssVar: '--tool-compare',
        description:
          'Comparer le contenu textuel de deux PDF et afficher les différences ligne par ligne pour détecter les modifications.',
      },
    ],
  },
  {
    category: 'Signature',
    tools: [
      {
        id: 'signature',
        label: 'Signer',
        icon: <PenLine size={16} />,
        cssVar: '--tool-signature',
        description:
          'Dessiner une signature à la souris et l\'apposer sur une page du PDF à la position choisie.',
      },
    ],
  },
  {
    category: 'Métadonnées',
    tools: [
      {
        id: 'metadata',
        label: 'Modifier',
        icon: <Info size={16} />,
        cssVar: '--tool-metadata',
        description:
          'Modifier le titre, l\'auteur, le sujet et le nom du créateur enregistrés dans un fichier PDF.',
      },
      {
        id: 'clear-metadata',
        label: 'Effacer',
        icon: <XCircle size={16} />,
        cssVar: '--tool-clearmeta',
        description:
          'Supprimer toutes les métadonnées d\'un PDF : titre, auteur, créateur et flux de métadonnées XMP.',
      },
    ],
  },
]

const ALL_TOOLS = TOOL_GROUPS.flatMap(g => g.tools)

// ─── Shared sub-components ────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-semibold uppercase tracking-widest mb-1.5"
       style={{ color: 'hsl(var(--text-3))' }}>
      {children}
    </p>
  )
}

/**
 * Récupère les PDFs actuellement multi-sélectionnés dans la file list.
 * Exclut l'active file si elle n'est pas elle-même sélectionnée.
 */
function useSelectedPdfs(): PaperFile[] {
  const { files, selectedIds } = useFilesStore()
  return files.filter(f => f.isPdf && selectedIds.has(f.id))
}

/**
 * Bandeau informant que le mode lot est actif :
 * l'opération va s'appliquer aux N fichiers sélectionnés, pas seulement l'actif.
 */
function BatchBanner({ count, cssVar }: { count: number; cssVar: string }) {
  return (
    <div
      className="flex items-center gap-2 px-2.5 py-2 rounded-md"
      style={{
        background: `hsl(var(${cssVar}) / 0.08)`,
        boxShadow:  `0 0 0 1px hsl(var(${cssVar}) / 0.30) inset`,
      }}
    >
      <Layers size={13} style={{ color: `hsl(var(${cssVar}))`, flexShrink: 0 }} />
      <p className="text-[11px] leading-snug" style={{ color: 'hsl(var(--text-2))' }}>
        Mode lot : <span className="font-semibold" style={{ color: `hsl(var(${cssVar}))` }}>
          {count} fichiers
        </span> seront traités dans un dossier choisi.
      </p>
    </div>
  )
}

/**
 * Badge d'alerte lorsqu'une dépendance système est absente.
 * Utilisé pour signaler l'absence de LibreOffice dans les outils Docs Office.
 */
function DependencyWarning({ title, detail }: { title: string; detail: string }) {
  return (
    <div
      className="flex items-start gap-2 px-2.5 py-2 rounded-md"
      style={{
        background: 'hsl(var(--warning) / 0.10)',
        boxShadow:  '0 0 0 1px hsl(var(--warning) / 0.35) inset',
      }}
    >
      <AlertCircle size={14} style={{ color: 'hsl(var(--warning))', flexShrink: 0, marginTop: 1 }} />
      <div className="min-w-0">
        <p className="text-[11px] font-semibold" style={{ color: 'hsl(var(--warning))' }}>{title}</p>
        <p className="text-[10px] leading-snug" style={{ color: 'hsl(var(--text-2))' }}>{detail}</p>
      </div>
    </div>
  )
}

/**
/**
 * Bouton de sélection universel — trois états visuellement distincts.
 *
 * base="surface"     (défaut) : fond --surface au repos  → pills dans les panneaux outils
 * base="card"                 : fond --card au repos      → boutons toolbar (plus visibles)
 * base="transparent"          : fond transparent au repos → usage rare
 *
 * Repos   → fond neutre, bordure subtile, texte --text-2
 * Survol  → teinte couleur ×0.08, bordure ×0.28 — avant-goût de la sélection
 * Sélectionné → teinte couleur ×0.16, bordure ×0.52 + glow — clairement actif
 *
 * children peut être une fn `(active: boolean) => ReactNode`
 * pour colorer les éléments internes selon l'état hover+sélection.
 */
function PickButton({
  cssVar,
  selected,
  onClick,
  className = '',
  title,
  base = 'surface',
  children,
}: {
  cssVar:    string
  selected:  boolean
  onClick:   () => void
  className?: string
  title?:    string
  base?:     'surface' | 'card' | 'transparent'
  children:  React.ReactNode | ((active: boolean) => React.ReactNode)
}) {
  const [hovered, setHovered] = useState(false)
  const active = selected || hovered

  const bgRest = base === 'card'        ? 'hsl(var(--card))'
               : base === 'transparent' ? 'transparent'
               :                          'hsl(var(--surface))'
  const bdRest = base === 'transparent' ? 'transparent' : 'hsl(var(--border-subtle))'

  return (
    <button
      onClick={onClick}
      title={title}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`transition-all border ${className}`}
      style={{
        background:  active
          ? `hsl(var(${cssVar}) / ${selected ? 0.16 : 0.08})`
          : bgRest,
        borderColor: active
          ? `hsl(var(${cssVar}) / ${selected ? 0.52 : 0.28})`
          : bdRest,
        boxShadow: selected
          ? `0 0 0 1px hsl(var(${cssVar}) / 0.22), 0 2px 10px hsl(var(${cssVar}) / 0.18)`
          : 'none',
      }}
    >
      {typeof children === 'function' ? children(active) : children}
    </button>
  )
}

function FieldInput({
  label, value, onChange, placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div>
      <SectionLabel>{label}</SectionLabel>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="input"
      />
    </div>
  )
}

function ActiveFileCard({ file }: { file?: Pick<PaperFile, 'name' | 'isPdf' | 'pageCount' | 'size'> }) {
  if (!file) return (
    <div
      className="flex items-center gap-2 p-2.5 rounded-lg border"
      style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
    >
      <AlertCircle size={14} style={{ color: 'hsl(var(--text-3))' }} />
      <p className="text-xs" style={{ color: 'hsl(var(--text-3))' }}>
        Sélectionnez d'abord un fichier dans la liste
      </p>
    </div>
  )
  return (
    <div
      className="flex items-center gap-2.5 p-2.5 rounded-lg border"
      style={{ background: 'hsl(var(--primary) / 0.06)', borderColor: 'hsl(var(--primary) / 0.2)' }}
    >
      <CheckCircle2 size={14} style={{ color: 'hsl(var(--primary))' }} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium truncate" style={{ color: 'hsl(var(--text))' }}>
          {file.name}
        </p>
        <div className="flex items-center gap-2 mt-0.5">
          {file.pageCount != null && file.pageCount > 0 && (
            <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>{file.pageCount} pages</p>
          )}
          {file.size != null && file.size > 0 && (
            <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>{formatFileSize(file.size)}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function RunButton({ label, cssVar, onClick, disabled, loading }: {
  label: string; cssVar: string; onClick: () => void; disabled: boolean; loading?: boolean
}) {
  const bg     = `hsl(var(${cssVar}))`
  const shadow = `0 4px 14px hsl(var(${cssVar}) / 0.38)`
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-semibold transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
      style={{ background: bg, color: 'hsl(var(--primary-fg))', border: 'none' }}
      onMouseEnter={(e) => {
        if (!disabled) {
          e.currentTarget.style.filter    = 'brightness(1.10)'
          e.currentTarget.style.boxShadow = shadow
          e.currentTarget.style.transform = 'translateY(-1px)'
        }
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.filter    = 'none'
        e.currentTarget.style.boxShadow = 'none'
        e.currentTarget.style.transform = 'none'
      }}
    >
      {loading ? <Loader2 size={14} className="animate-spin" /> : <ChevronRight size={14} />}
      {label}
    </button>
  )
}

function ResultBanner({ path, onDismiss }: { path: string; onDismiss: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6 }}
      className="mx-3 mb-3 p-3 rounded-lg"
      style={{ background: 'hsl(var(--success) / 0.08)', border: '1px solid hsl(var(--success) / 0.2)' }}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5">
          <CheckCircle2 size={14} style={{ color: 'hsl(var(--success))' }} />
          <span className="text-xs font-medium" style={{ color: 'hsl(var(--success))' }}>
            Terminé avec succès
          </span>
        </div>
        <button
          onClick={onDismiss}
          className="text-[10px]"
          style={{ color: 'hsl(var(--text-3))' }}
          onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--text))')}
          onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
        >✕</button>
      </div>
      <p className="text-[10px] truncate mb-2" style={{ color: 'hsl(var(--text-3))' }} title={path}>
        {path.split(/[\\/]/).pop()}
      </p>
      <div className="flex gap-2">
        <button
          onClick={() => openFile(path)}
          className="btn btn-primary flex-1"
          style={{ padding: '4px 8px', fontSize: '11px' }}
        >
          <ExternalLink size={11} /> Ouvrir
        </button>
        <button
          onClick={() => revealInExplorer(path)}
          className="btn btn-ghost flex-1"
          style={{ padding: '4px 8px', fontSize: '11px', border: '1px solid hsl(var(--border))' }}
        >
          <FolderOpen size={11} /> Afficher
        </button>
      </div>
    </motion.div>
  )
}

// ─── PDF thumbnail hook ───────────────────────────────────────────────────────

function usePdfThumbnail(path: string, enabled: boolean): string | null {
  const [thumb, setThumb] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled || !path) return
    let cancelled = false

    const load = async () => {
      try {
        const b64 = await readFileBase64(path)
        const binary = atob(b64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise
        const page = await doc.getPage(1)
        const scale = 32 / page.getViewport({ scale: 1 }).width
        const viewport = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width  = viewport.width
        canvas.height = viewport.height
        const ctx = canvas.getContext('2d')!
        await page.render({ canvasContext: ctx, viewport, canvas }).promise
        if (!cancelled) setThumb(canvas.toDataURL())
        doc.destroy()
      } catch { /* ignore */ }
    }

    load()
    return () => { cancelled = true }
  }, [path, enabled])

  return thumb
}

// ─── Visual page picker ───────────────────────────────────────────────────────

function PagePickerGrid({
  filePath, totalPages, selected, onChange,
}: {
  filePath: string
  totalPages: number
  selected: Set<number>
  onChange: (pages: Set<number>) => void
}) {
  const [thumbs, setThumbs] = useState<Map<number, string>>(new Map())
  const [loaded, setLoaded] = useState(0)

  useEffect(() => {
    let cancelled = false
    setThumbs(new Map())
    setLoaded(0)

    const load = async () => {
      try {
        const b64 = await readFileBase64(filePath)
        const binary = atob(b64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise

        for (let p = 1; p <= totalPages; p++) {
          if (cancelled) break
          const page = await doc.getPage(p)
          const scale = 48 / page.getViewport({ scale: 1 }).width
          const viewport = page.getViewport({ scale })
          const canvas = document.createElement('canvas')
          canvas.width  = Math.round(viewport.width)
          canvas.height = Math.round(viewport.height)
          await page.render({ canvasContext: canvas.getContext('2d')!, viewport, canvas }).promise
          if (cancelled) break
          setThumbs(prev => new Map(prev).set(p, canvas.toDataURL()))
          setLoaded(p)
        }
        doc.destroy()
      } catch { /* ignore */ }
    }
    load()
    return () => { cancelled = true }
  }, [filePath, totalPages])

  const toggle = (p: number) => {
    const next = new Set(selected)
    if (next.has(p)) next.delete(p); else next.add(p)
    onChange(next)
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
          {loaded < totalPages ? `Chargement ${loaded}/${totalPages}…` : `${totalPages} pages`}
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => onChange(new Set(Array.from({ length: totalPages }, (_, i) => i + 1)))}
            className="text-[10px]" style={{ color: 'hsl(var(--primary))' }}
          >Tout</button>
          <button onClick={() => onChange(new Set())} className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
            Aucune
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5 max-h-[200px] overflow-y-auto pr-0.5">
        {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => {
          const isSelected = selected.has(p)
          const thumb = thumbs.get(p)
          return (
            <button
              key={p}
              onClick={() => toggle(p)}
              className="relative rounded overflow-hidden transition-all"
              style={{
                background: isSelected ? 'hsl(var(--primary) / 0.08)' : 'hsl(var(--surface))',
                boxShadow: isSelected
                  ? `0 0 0 2px hsl(var(--primary)), 0 0 0 4px hsl(var(--primary) / 0.20)`
                  : `0 0 0 1px hsl(var(--border-subtle))`,
              }}
            >
              {thumb ? (
                <img src={thumb} alt="" className="w-full block" style={{ aspectRatio: '3/4', objectFit: 'cover' }} />
              ) : (
                <div className="flex items-center justify-center" style={{ aspectRatio: '3/4' }}>
                  <Loader2 size={10} className="animate-spin" style={{ color: 'hsl(var(--text-3))' }} />
                </div>
              )}
              {/* Numéro de page */}
              <div
                className="absolute bottom-0 left-0 right-0 text-center py-0.5"
                style={{
                  background: isSelected ? 'hsl(var(--primary))' : 'hsl(var(--card) / 0.92)',
                  color: isSelected ? 'white' : 'hsl(var(--text-3))',
                  fontSize: '8px',
                }}
              >
                {p}
              </div>
              {/* Coche de sélection */}
              {isSelected && (
                <div
                  className="absolute top-0.5 right-0.5 w-3 h-3 rounded-full flex items-center justify-center"
                  style={{ background: 'hsl(var(--primary))' }}
                >
                  <svg viewBox="0 0 10 8" width="7" fill="none">
                    <path d="M1 4L3.5 6.5L9 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </div>
              )}
            </button>
          )
        })}
      </div>

      <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
        {selected.size === 0
          ? 'Cliquez sur les pages à sélectionner'
          : `${selected.size} page${selected.size > 1 ? 's' : ''} sélectionnée${selected.size > 1 ? 's' : ''}`}
      </p>
    </div>
  )
}

// ─── Mode toggle helper ───────────────────────────────────────────────────────

function ModeToggle({ mode, onChange }: { mode: 'text' | 'visual'; onChange: (m: 'text' | 'visual') => void }) {
  return (
    <div className="flex gap-0.5 p-0.5 rounded-lg border"
      style={{ background: 'hsl(var(--card))', borderColor: 'hsl(var(--border-subtle))' }}>
      {(['text', 'visual'] as const).map(m => (
        <button
          key={m}
          onClick={() => onChange(m)}
          className="flex-1 py-1 rounded text-[11px] font-medium transition-all"
          style={{
            background: mode === m ? 'hsl(var(--surface))' : 'transparent',
            color:      mode === m ? 'hsl(var(--text))'    : 'hsl(var(--text-3))',
            boxShadow:  mode === m ? '0 1px 3px hsl(var(--bg) / 0.35)' : 'none',
          }}
        >
          {m === 'text' ? 'Saisie' : 'Visuel'}
        </button>
      ))}
    </div>
  )
}

// ─── Enhanced MergeTool ───────────────────────────────────────────────────────

interface MergeEntry {
  id: string
  fileId: string
  included: boolean
  pageRange: string
}

function MergeEntryRow({
  entry, file, onToggle, onRangeChange,
}: {
  entry: MergeEntry
  file: PaperFile
  onToggle: () => void
  onRangeChange: (v: string) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.id })
  const thumb = usePdfThumbnail(file.path, file.isPdf)

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('rounded-lg border transition-all', isDragging && 'opacity-40 z-50')}
    >
      <div
        className="rounded-lg border"
        style={{
          background: entry.included ? 'hsl(var(--card))' : 'hsl(var(--surface))',
          borderColor: entry.included ? 'hsl(var(--border))' : 'hsl(var(--border-subtle))',
        }}
      >
        {/* Main row */}
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          {/* Checkbox */}
          <button
            onClick={onToggle}
            className="shrink-0 transition-colors"
            style={{ color: entry.included ? 'hsl(var(--primary))' : 'hsl(var(--text-3))' }}
          >
            {entry.included
              ? <CheckSquare size={15} />
              : <Square size={15} />
            }
          </button>

          {/* Drag grip */}
          <div
            {...attributes}
            {...listeners}
            className="shrink-0 cursor-grab active:cursor-grabbing transition-opacity"
            style={{ color: 'hsl(var(--text-3))', opacity: entry.included ? 1 : 0.4 }}
          >
            <GripVertical size={13} />
          </div>

          {/* File preview / icon */}
          {thumb ? (
            <img
              src={thumb}
              alt=""
              className="shrink-0 rounded"
              style={{ width: 22, height: 30, objectFit: 'cover', border: '1px solid hsl(var(--border-subtle))' }}
            />
          ) : (
            <span className="shrink-0" style={{ color: `hsl(var(${file.isPdf ? '--type-pdf' : '--type-img'}))` }}>
              {file.isPdf ? <FileText size={13} /> : <ImageIcon size={13} />}
            </span>
          )}

          {/* Name */}
          <span
            className="flex-1 truncate text-[11px] font-medium"
            style={{ color: entry.included ? 'hsl(var(--text))' : 'hsl(var(--text-3))' }}
          >
            {file.name}
          </span>

          {/* Page count badge */}
          {file.pageCount != null && file.pageCount > 0 && (
            <span className="shrink-0 text-[9px] tabular-nums" style={{ color: 'hsl(var(--text-3))' }}>
              {file.pageCount}p
            </span>
          )}
        </div>

        {/* Page range input (PDFs only, when included) */}
        {entry.included && file.isPdf && (
          <div className="px-2 pb-2">
            <input
              type="text"
              value={entry.pageRange}
              onChange={(e) => onRangeChange(e.target.value)}
              placeholder="Pages : toutes  ou  1-3, 5, 7"
              className="input text-[10px] w-full"
              style={{ height: '26px' }}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function MergeTool({ onResult }: { onResult: (p: string) => void }) {
  const { files } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress, setProgress } = useAppStore()
  const [entries, setEntries] = useState<MergeEntry[]>([])
  const [mergeEvt, setMergeEvt] = useState<MergeProgressEvent | null>(null)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  // Sync entries with the global files list
  useEffect(() => {
    setEntries(prev => {
      const prevMap = new Map(prev.map(e => [e.fileId, e]))
      return files
        .filter(f => f.isPdf || f.isImage)
        .map(f => prevMap.get(f.id) ?? { id: f.id, fileId: f.id, included: true, pageRange: '' })
    })
  }, [files])

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    setEntries(prev => {
      const from = prev.findIndex(e => e.id === active.id)
      const to   = prev.findIndex(e => e.id === over.id)
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  const toggleEntry = (id: string) =>
    setEntries(prev => prev.map(e => e.id === id ? { ...e, included: !e.included } : e))

  const setRange = (id: string, range: string) =>
    setEntries(prev => prev.map(e => e.id === id ? { ...e, pageRange: range } : e))

  const included = entries.filter(e => e.included)

  const estimatedPages = included.reduce((sum, entry) => {
    const file = files.find(f => f.id === entry.fileId)
    if (!file) return sum
    if (entry.pageRange.trim() && file.isPdf) {
      const parsed = parsePageRange(entry.pageRange, file.pageCount || 999)
      return sum + parsed.length
    }
    return sum + (file.pageCount || (file.isImage ? 1 : 0))
  }, 0)

  const run = async () => {
    if (included.length < 2) { toast.error('Sélectionnez au moins 2 fichiers'); return }
    const out = await savePdfDialog('merged.pdf')
    if (!out) return
    setMergeEvt(null)
    setProcessing(true, `Fusion de ${included.length} fichiers…`)
    try {
      const inputs: MergeInput[] = included.map(entry => {
        const file = files.find(f => f.id === entry.fileId)!
        const pages = (entry.pageRange.trim() && file.isPdf)
          ? parsePageRange(entry.pageRange, file.pageCount || 999)
          : null
        return { path: file.path, pages }
      })
      const r = await mergePdfsCustom(inputs, out, (evt) => {
        setMergeEvt(evt)
        setProcessing(true, `${evt.current}/${evt.total} — ${evt.label}`)
        setProgress(evt.total > 0 ? (evt.current / evt.total) * 100 : 0)
      })
      toast.success(`Fusionné — ${r.page_count} pages`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress(); setMergeEvt(null) }
  }

  return (
    <div className="space-y-3">
      {entries.length === 0 ? (
        <div
          className="p-4 rounded-lg border text-center"
          style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
        >
          <p className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
            Ajoutez des fichiers PDF ou images dans la liste de gauche
          </p>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={entries.map(e => e.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
              {entries.map(entry => {
                const file = files.find(f => f.id === entry.fileId)
                if (!file) return null
                return (
                  <MergeEntryRow
                    key={entry.id}
                    entry={entry}
                    file={file}
                    onToggle={() => toggleEntry(entry.id)}
                    onRangeChange={(v) => setRange(entry.id, v)}
                  />
                )
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Summary */}
      <div
        className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[11px]"
        style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))', border: '1px solid' }}
      >
        <span style={{ color: 'hsl(var(--text-3))' }}>
          {included.length} fichier{included.length !== 1 ? 's' : ''} sélectionné{included.length !== 1 ? 's' : ''}
        </span>
        {estimatedPages > 0 && (
          <span style={{ color: 'hsl(var(--text-3))' }}>
            ~{estimatedPages} page{estimatedPages !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Barre de progression fusion */}
      {isProcessing && mergeEvt && (
        <div className="space-y-1">
          <div className="flex justify-between text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
            <span className="truncate max-w-[70%]">{mergeEvt.label}</span>
            <span>{mergeEvt.current}/{mergeEvt.total}</span>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.round((mergeEvt.current / mergeEvt.total) * 100)}%`, background: 'hsl(var(--tool-merge))' }}
            />
          </div>
        </div>
      )}

      <RunButton
        label={`Fusionner ${included.length} fichier${included.length !== 1 ? 's' : ''}`}
        cssVar="--tool-merge" onClick={run}
        disabled={included.length < 2 || isProcessing} loading={isProcessing}
      />
    </div>
  )
}

// ─── Other tools ──────────────────────────────────────────────────────────────

function SplitTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    const dir = await saveDirectoryDialog()
    if (!dir) return
    setProcessing(true, 'Division en cours…')
    try {
      const r = await splitPdf(file.path, dir)
      toast.success(`Divisé en ${r.output_files.length} fichiers`)
      onResult(r.output_files[0] ?? dir)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <RunButton label="Diviser en pages individuelles" cssVar="--tool-split" onClick={run}
        disabled={!file?.isPdf || isProcessing} loading={isProcessing} />
    </div>
  )
}

/**
 * Puce draggable pour le rail d'ordre d'extraction. Affiche la position dans
 * la séquence finale (index) + le numéro de page d'origine. Cliqué seul, rien
 * ne se passe — l'interaction est purement drag & drop.
 */
function ExtractOrderChip({ id, index, page }: { id: string; index: number; page: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        background: 'hsl(var(--tool-extract) / 0.12)',
        borderColor: 'hsl(var(--tool-extract) / 0.35)',
        color: 'hsl(var(--tool-extract))',
      }}
      className="flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-grab active:cursor-grabbing"
      title={`Position ${index} · page ${page}`}
    >
      <span className="font-bold tabular-nums">{index}.</span>
      <span className="tabular-nums" style={{ color: 'hsl(var(--text-2))' }}>p{page}</span>
    </div>
  )
}

function ExtractTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const { totalPages } = usePreviewStore()
  const file = files.find(f => f.id === activeFileId)
  const [range, setRange] = useState('')
  const [mode, setMode] = useState<'text' | 'visual'>('text')
  // L'ordre compte pour l'extraction : on maintient un array, pas un Set, pour
  // préserver la séquence choisie par l'utilisateur. Le PagePickerGrid reçoit
  // un Set dérivé (il ne s'occupe que de la sélection, pas de l'ordre).
  const [visualOrder, setVisualOrder] = useState<number[]>([])
  const visualSel = new Set(visualOrder)

  /** Synchronise l'ordre avec la sélection : ajouts en fin, suppressions filtrées. */
  const handleSelectionChange = (next: Set<number>) => {
    setVisualOrder((prev) => {
      const kept = prev.filter((p) => next.has(p))
      const added = Array.from(next).filter((p) => !prev.includes(p)).sort((a, b) => a - b)
      return [...kept, ...added]
    })
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    setVisualOrder((prev) => {
      const from = prev.indexOf(Number(active.id))
      const to   = prev.indexOf(Number(over.id))
      if (from === -1 || to === -1) return prev
      const next = [...prev]
      const [m] = next.splice(from, 1)
      next.splice(to, 0, m)
      return next
    })
  }

  const pages = mode === 'visual'
    ? visualOrder
    : (range.trim() ? parsePageRange(range, totalPages || 999) : [])

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    if (!pages.length) { toast.error('Sélectionnez au moins une page'); return }
    const out = await savePdfDialog('extracted.pdf')
    if (!out) return
    setProcessing(true, `Extraction de ${pages.length} pages…`)
    try {
      const r = await extractPages(file.path, pages, out)
      toast.success(`${r.page_count} pages extraites`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  const pageTotal = totalPages || file?.pageCount || 0

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <ModeToggle mode={mode} onChange={setMode} />
      {mode === 'text' ? (
        <>
          <FieldInput label="Pages à extraire" value={range} onChange={setRange} placeholder="ex. 1-3, 5, 7-9" />
          {pageTotal > 0 && (
            <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
              Document actif : {pageTotal} pages au total
            </p>
          )}
        </>
      ) : file?.isPdf && pageTotal > 0 ? (
        <>
          <PagePickerGrid filePath={file.path} totalPages={pageTotal} selected={visualSel} onChange={handleSelectionChange} />
          {/* Rail d'ordre : chaque page sélectionnée devient une puce déplaçable.
              L'ordre de la liste = l'ordre des pages dans le PDF de sortie. */}
          {visualOrder.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <SectionLabel>Ordre de sortie</SectionLabel>
                <span className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
                  Glissez pour réordonner
                </span>
              </div>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={visualOrder.map(String)} strategy={verticalListSortingStrategy}>
                  <div className="flex flex-wrap gap-1">
                    {visualOrder.map((p, i) => (
                      <ExtractOrderChip key={p} id={String(p)} index={i + 1} page={p} />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          )}
        </>
      ) : null}
      <RunButton
        label={pages.length > 0 ? `Extraire ${pages.length} page${pages.length > 1 ? 's' : ''}` : 'Extraire les pages'}
        cssVar="--tool-extract" onClick={run}
        disabled={!file?.isPdf || isProcessing || pages.length === 0} loading={isProcessing}
      />
    </div>
  )
}

function DeletePagesTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const { totalPages } = usePreviewStore()
  const file = files.find(f => f.id === activeFileId)
  const [range, setRange] = useState('')
  const [mode, setMode] = useState<'text' | 'visual'>('text')
  const [visualSel, setVisualSel] = useState(new Set<number>())

  const pages = mode === 'visual'
    ? Array.from(visualSel).sort((a, b) => a - b)
    : (range.trim() ? parsePageRange(range, totalPages || 999) : [])

  const pageTotal = totalPages || file?.pageCount || 0
  const remaining = pageTotal - pages.length

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    if (!pages.length) { toast.error('Sélectionnez les pages à supprimer'); return }
    if (remaining <= 0) { toast.error('Impossible de supprimer toutes les pages'); return }
    const out = await savePdfDialog('modified.pdf')
    if (!out) return
    setProcessing(true, `Suppression de ${pages.length} pages…`)
    try {
      const r = await deletePages(file.path, pages, out)
      toast.success(`Enregistré — ${r.page_count} pages conservées`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <ModeToggle mode={mode} onChange={setMode} />
      {mode === 'text' ? (
        <>
          <FieldInput label="Pages à supprimer" value={range} onChange={setRange} placeholder="ex. 2, 4-6" />
          {pageTotal > 0 && (
            <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
              Document actif : {pageTotal} pages au total
            </p>
          )}
        </>
      ) : file?.isPdf && pageTotal > 0 ? (
        <PagePickerGrid filePath={file.path} totalPages={pageTotal} selected={visualSel} onChange={setVisualSel} />
      ) : null}
      {pages.length > 0 && remaining > 0 && (
        <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
          {remaining} page{remaining > 1 ? 's' : ''} conservée{remaining > 1 ? 's' : ''}
        </p>
      )}
      <RunButton
        label={pages.length > 0 ? `Supprimer ${pages.length} page${pages.length > 1 ? 's' : ''}` : 'Supprimer les pages'}
        cssVar="--tool-delete" onClick={run}
        disabled={!file?.isPdf || isProcessing || pages.length === 0 || remaining <= 0} loading={isProcessing}
      />
    </div>
  )
}

function RotateTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const { totalPages } = usePreviewStore()
  const file = files.find(f => f.id === activeFileId)
  const [range, setRange] = useState('')
  const [angle, setAngle] = useState<90 | 180 | 270>(90)
  const [dir, setDir] = useState<'cw' | 'ccw'>('cw')
  const finalAngle = dir === 'cw' ? angle : 360 - angle
  const batchPdfs = useSelectedPdfs()
  const isBatch = batchPdfs.length >= 2

  const run = async () => {
    if (isBatch) {
      // En mode lot, la plage de pages est ignorée et la rotation s'applique à
      // toutes les pages de chaque PDF (les PDFs ont des nombres de pages différents).
      const result = await runBatch({
        files: batchPdfs,
        label: `Rotation ${finalAngle}°`,
        outputName: (f) => suffixName(f.name, '_rotated', 'pdf'),
        runOne: async (f, out) => {
          const n = f.pageCount || 1
          const pages = Array.from({ length: n }, (_, i) => i + 1)
          return rotatePages(f.path, pages, finalAngle, out)
        },
      })
      if (result && result.successes.length > 0) {
        onResult(result.successes[result.successes.length - 1].output.output_path)
      }
      return
    }
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    const pages = range.trim()
      ? parsePageRange(range, totalPages || 999)
      : Array.from({ length: totalPages || 1 }, (_, i) => i + 1)
    const out = await savePdfDialog('rotated.pdf')
    if (!out) return
    setProcessing(true, `Rotation de ${pages.length} pages…`)
    try {
      const r = await rotatePages(file.path, pages, finalAngle, out)
      toast.success(`${pages.length} pages pivotées de ${finalAngle}°`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <SectionLabel>Sens</SectionLabel>
          <div className="flex gap-1">
            {(['cw', 'ccw'] as const).map(d => (
              <PickButton key={d} cssVar="--primary" selected={dir === d} onClick={() => setDir(d)}
                className="flex-1 py-1.5 rounded text-[11px] font-medium">
                {(active) => (
                  <span style={{ color: active ? 'hsl(var(--primary))' : 'hsl(var(--text-2))' }}>
                    {d === 'cw' ? '↻ Droite' : '↺ Gauche'}
                  </span>
                )}
              </PickButton>
            ))}
          </div>
        </div>
        <div>
          <SectionLabel>Angle</SectionLabel>
          <div className="flex gap-1">
            {([90, 180, 270] as const).map(a => (
              <PickButton key={a} cssVar="--primary" selected={angle === a} onClick={() => setAngle(a)}
                className="flex-1 py-1.5 rounded text-[11px] font-medium">
                {(active) => (
                  <span style={{ color: active ? 'hsl(var(--primary))' : 'hsl(var(--text-2))' }}>
                    {a}°
                  </span>
                )}
              </PickButton>
            ))}
          </div>
        </div>
      </div>
      {!isBatch && (
        <FieldInput label="Pages (vide = toutes)" value={range} onChange={setRange}
          placeholder="ex. 1, 3-5  ou laisser vide" />
      )}
      {isBatch && <BatchBanner count={batchPdfs.length} cssVar="--tool-rotate" />}
      <RunButton
        label={isBatch ? `Pivoter ${batchPdfs.length} PDFs de ${finalAngle}°` : `Pivoter de ${finalAngle}°`}
        cssVar="--tool-rotate"
        onClick={run}
        disabled={isBatch ? isProcessing : (!file?.isPdf || isProcessing)}
        loading={isProcessing}
      />
    </div>
  )
}

function ImagesToPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const imgs = files.filter(f => f.isImage)

  const run = async () => {
    if (!imgs.length) { toast.error('Ajoutez d\'abord des images'); return }
    const out = await savePdfDialog('from_images.pdf')
    if (!out) return
    setProcessing(true, `Conversion de ${imgs.length} images…`)
    try {
      const r = await imagesToPdf(imgs.map(f => f.path), out)
      toast.success(`PDF créé — ${r.page_count} pages`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <div
        className="rounded-lg p-2.5 border max-h-[100px] overflow-y-auto"
        style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}
      >
        {imgs.length === 0
          ? <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>Aucune image dans la liste</p>
          : imgs.map((f, i) => (
              <div key={f.id} className="flex items-center gap-2 text-[11px]" style={{ color: 'hsl(var(--text-2))' }}>
                <span className="tabular-nums w-4 shrink-0" style={{ color: 'hsl(var(--text-3))' }}>{i + 1}.</span>
                <span className="truncate">{f.name}</span>
              </div>
            ))
        }
      </div>
      <RunButton
        label={`Convertir ${imgs.length} image${imgs.length !== 1 ? 's' : ''}`}
        cssVar="--tool-img2pdf" onClick={run}
        disabled={!imgs.length || isProcessing} loading={isProcessing}
      />
    </div>
  )
}

type CompressLevel = 'leger' | 'moyen' | 'agressif'
const COMPRESS_LEVELS: { id: CompressLevel; label: string; detail: string; estMin: number; estMax: number; cssVar: string }[] = [
  { id: 'leger',    label: 'Léger',    detail: 'Compresse les flux internes uniquement',                  estMin: 2,  estMax: 8,  cssVar: '--success' },
  { id: 'moyen',    label: 'Moyen',    detail: 'Compresse les flux et supprime les objets inutiles',      estMin: 8,  estMax: 20, cssVar: '--warning' },
  { id: 'agressif', label: 'Agressif', detail: 'Compression maximale et suppression des métadonnées XMP', estMin: 15, estMax: 40, cssVar: '--danger'  },
]

type ImgCompressLevel = 'leger' | 'moyen' | 'agressif'
const IMG_COMPRESS_LEVELS: {
  id:     ImgCompressLevel
  label:  string
  cssVar: string
  jpeg: { detail: string; quality: number; estMin: number; estMax: number }
  png:  { detail: string; quality: number; estMin: number; estMax: number }
}[] = [
  {
    id: 'leger', label: 'Léger', cssVar: '--success',
    jpeg: { detail: 'Perte imperceptible, qualité quasi-identique à l\'original',        quality: 85, estMin: 5,  estMax: 25 },
    png:  { detail: 'Compression rapide sans perte, gain de taille modéré',              quality: 80, estMin: 3,  estMax: 10 },
  },
  {
    id: 'moyen', label: 'Moyen', cssVar: '--warning',
    jpeg: { detail: 'Bon compromis taille et qualité, différence peu perceptible',       quality: 70, estMin: 25, estMax: 55 },
    png:  { detail: 'Compression équilibrée sans perte, bon rapport taille et vitesse',  quality: 55, estMin: 10, estMax: 22 },
  },
  {
    id: 'agressif', label: 'Agressif', cssVar: '--danger',
    jpeg: { detail: 'Compression maximale, légère perte visible à l\'œil nu',            quality: 50, estMin: 55, estMax: 80 },
    png:  { detail: 'Compression maximale sans perte, traitement légèrement plus lent',  quality: 20, estMin: 22, estMax: 40 },
  },
]

// ── Pane PDF ──────────────────────────────────────────────────────────────────
function CompressPdfPane({ file, onResult }: { file: PaperFile; onResult: (p: string) => void }) {
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [level, setLevel] = useState<CompressLevel>('moyen')
  const [gain, setGain] = useState<{ original: number; compressed: number; ratio: number } | null>(null)
  const batchPdfs = useSelectedPdfs()
  const isBatch = batchPdfs.length >= 2

  useEffect(() => { setGain(null) }, [file.id])

  const run = async () => {
    if (isBatch) {
      setGain(null)
      const result = await runBatch({
        files: batchPdfs,
        label: 'Compression',
        outputName: (f) => suffixName(f.name, '_compressed', 'pdf'),
        runOne: (f, out) => compressPdf(f.path, out, level),
      })
      if (result && result.successes.length > 0) {
        const last = result.successes[result.successes.length - 1].output
        onResult(last.output_path)
      }
      return
    }
    const out = await savePdfDialog('compressed.pdf')
    if (!out) return
    setProcessing(true, 'Compression en cours…')
    setGain(null)
    try {
      const r = await compressPdf(file.path, out, level)
      setGain({ original: r.original_size, compressed: r.compressed_size, ratio: r.ratio })
      toast.success(r.ratio > 0 ? `−${r.ratio.toFixed(1)} % de taille économisée` : 'Fichier déjà optimisé')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <div>
        <SectionLabel>Niveau de compression</SectionLabel>
        <div className="space-y-1.5">
          {COMPRESS_LEVELS.map(lv => (
            <PickButton key={lv.id} cssVar={lv.cssVar} selected={level === lv.id}
              onClick={() => setLevel(lv.id)}
              className="w-full flex items-start gap-3 p-2.5 rounded-lg text-left">
              {(active) => (<>
                <div className="w-3 h-3 rounded-full border-2 mt-0.5 shrink-0 transition-all"
                  style={{
                    borderColor: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text-3))',
                    background:  active ? `hsl(var(${lv.cssVar}))` : 'transparent',
                  }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold"
                      style={{ color: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text))' }}>
                      {lv.label}
                    </p>
                    <span className="text-[10px] font-semibold tabular-nums shrink-0"
                      style={{ color: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text-3))' }}>
                      ~{lv.estMin}–{lv.estMax} %
                    </span>
                  </div>
                  <p className="text-[10px] mt-0.5 leading-relaxed" style={{ color: 'hsl(var(--text-3))' }}>
                    {lv.detail}
                  </p>
                  <div className="mt-1.5 h-1 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
                    <div className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${lv.estMax}%`, background: `hsl(var(${lv.cssVar}))`, opacity: active ? 0.7 : 0.25 }} />
                  </div>
                </div>
              </>)}
            </PickButton>
          ))}
        </div>
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          Estimations indicatives · résultats variables selon le contenu du PDF
        </p>
      </div>

      {gain ? (
        <div className="rounded-lg border p-2.5 space-y-2"
          style={{
            background:  gain.ratio > 0 ? 'hsl(var(--success) / 0.06)' : 'hsl(var(--surface))',
            borderColor: gain.ratio > 0 ? 'hsl(var(--success) / 0.25)' : 'hsl(var(--border-subtle))',
          }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
              {formatFileSize(gain.original)} → {formatFileSize(gain.compressed)}
            </span>
            <span className="text-[11px] font-bold"
              style={{ color: gain.ratio > 0 ? 'hsl(var(--success))' : 'hsl(var(--text-3))' }}>
              {gain.ratio > 0 ? `−${gain.ratio.toFixed(1)} %` : 'Déjà optimisé'}
            </span>
          </div>
          {gain.ratio > 0 && (
            <div className="space-y-0.5">
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
                <div className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(gain.ratio, 100)}%`, background: 'hsl(var(--success))' }} />
              </div>
              <div className="flex justify-between text-[9px]" style={{ color: 'hsl(var(--text-3))' }}>
                <span>0 %</span><span>100 %</span>
              </div>
            </div>
          )}
        </div>
      ) : (
        // Estimation live en mono-fichier : "2.3 MB → ~1.2 MB (−48%)".
        // En mode batch, l'estimation a moins de sens (tailles hétérogènes) —
        // on s'appuie sur l'affichage par niveau juste au-dessus.
        !isBatch && file.size > 0 && (() => {
          const lv = COMPRESS_LEVELS.find(l => l.id === level)!
          const avgRatio = (lv.estMin + lv.estMax) / 2
          const estimatedOut = file.size * (1 - avgRatio / 100)
          return (
            <div className="rounded-lg border p-2.5"
              style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}>
              <div className="flex items-center justify-between">
                <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
                  {formatFileSize(file.size)} → ~{formatFileSize(estimatedOut)}
                </span>
                <span className="text-[11px] font-bold tabular-nums"
                  style={{ color: `hsl(var(${lv.cssVar}))` }}>
                  ~−{avgRatio.toFixed(0)} %
                </span>
              </div>
              <p className="text-[9px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
                Estimation basée sur le niveau sélectionné
              </p>
            </div>
          )
        })()
      )}

      {isBatch && <BatchBanner count={batchPdfs.length} cssVar="--tool-compress" />}
      <RunButton
        label={isBatch ? `Compresser ${batchPdfs.length} PDFs` : 'Compresser le PDF'}
        cssVar="--tool-compress"
        onClick={run}
        disabled={isProcessing}
        loading={isProcessing}
      />
    </div>
  )
}

// ── Pane Image ────────────────────────────────────────────────────────────────
function CompressImagePane({ file, onResult }: { file: PaperFile; onResult: (p: string) => void }) {
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [level,  setLevel]  = useState<ImgCompressLevel>('moyen')
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg')
  const [gain,   setGain]   = useState<{ original: number; compressed: number; ratio: number } | null>(null)

  useEffect(() => { setGain(null) }, [file.id])

  const run = async () => {
    const lv          = IMG_COMPRESS_LEVELS.find(l => l.id === level)!
    const quality     = format === 'jpeg' ? lv.jpeg.quality : lv.png.quality
    const baseName    = file.name.replace(/\.[^.]+$/, '')
    const defaultName = baseName + (format === 'jpeg' ? '_compresse.jpg' : '_compresse.png')
    const out = await saveImageDialog(defaultName, format)
    if (!out) return
    setProcessing(true, 'Compression image en cours…')
    setGain(null)
    try {
      const r = await compressImage(file.path, out, quality)
      setGain({ original: r.original_size, compressed: r.compressed_size, ratio: r.ratio })
      toast.success(r.ratio > 0 ? `−${r.ratio.toFixed(1)} % de taille économisée` : 'Image enregistrée')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  // Données du niveau actif selon le format sélectionné
  const fmtData  = (lv: typeof IMG_COMPRESS_LEVELS[number]) => format === 'jpeg' ? lv.jpeg : lv.png

  return (
    <div className="space-y-3">
      {/* Sélecteur de format */}
      <div>
        <SectionLabel>Format de sortie</SectionLabel>
        <div className="flex gap-2">
          {(['jpeg', 'png'] as const).map(f => (
            <PickButton key={f} cssVar="--tool-compress" selected={format === f}
              onClick={() => setFormat(f)}
              className="flex-1 py-1.5 rounded-lg text-xs font-semibold">
              {(active) => (
                <span style={{ color: active ? 'hsl(var(--tool-compress))' : 'hsl(var(--text-2))' }}>
                  {f === 'jpeg' ? 'JPEG' : 'PNG'}
                </span>
              )}
            </PickButton>
          ))}
        </div>
      </div>

      {/* Niveaux de compression — identiques pour JPEG et PNG, descriptions adaptées */}
      <div>
        <SectionLabel>Niveau de compression</SectionLabel>
        <div className="space-y-1.5">
          {IMG_COMPRESS_LEVELS.map(lv => {
            const d = fmtData(lv)
            return (
              <PickButton key={lv.id} cssVar={lv.cssVar} selected={level === lv.id}
                onClick={() => setLevel(lv.id)}
                className="w-full flex items-start gap-3 p-2.5 rounded-lg text-left">
                {(active) => (<>
                  <div className="w-3 h-3 rounded-full border-2 mt-0.5 shrink-0 transition-all"
                    style={{
                      borderColor: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text-3))',
                      background:  active ? `hsl(var(${lv.cssVar}))` : 'transparent',
                    }}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold"
                        style={{ color: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text))' }}>
                        {lv.label}
                      </p>
                      <span className="text-[10px] font-semibold tabular-nums shrink-0"
                        style={{ color: active ? `hsl(var(${lv.cssVar}))` : 'hsl(var(--text-3))' }}>
                        ~{d.estMin}–{d.estMax} %
                      </span>
                    </div>
                    <p className="text-[10px] mt-0.5 leading-relaxed" style={{ color: 'hsl(var(--text-3))' }}>
                      {d.detail}
                    </p>
                    <div className="mt-1.5 h-1 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
                      <div className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${d.estMax}%`, background: `hsl(var(${lv.cssVar}))`, opacity: active ? 0.7 : 0.25 }} />
                    </div>
                  </div>
                </>)}
              </PickButton>
            )
          })}
        </div>
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          {format === 'jpeg'
            ? 'Estimations indicatives · résultats variables selon le contenu de l\'image'
            : 'Compression sans perte · aucune qualité sacrifiée · résultats variables selon le contenu'}
        </p>
      </div>

      {/* Résultat */}
      {gain && (
        <div className="rounded-lg border p-2.5 space-y-2"
          style={{
            background:  gain.ratio > 0 ? 'hsl(var(--success) / 0.06)' : 'hsl(var(--surface))',
            borderColor: gain.ratio > 0 ? 'hsl(var(--success) / 0.25)' : 'hsl(var(--border-subtle))',
          }}>
          <div className="flex items-center justify-between">
            <span className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
              {formatFileSize(gain.original)} → {formatFileSize(gain.compressed)}
            </span>
            <span className="text-[11px] font-bold"
              style={{ color: gain.ratio > 0 ? 'hsl(var(--success))' : gain.ratio < 0 ? 'hsl(var(--warning))' : 'hsl(var(--text-3))' }}>
              {gain.ratio > 0
                ? `−${gain.ratio.toFixed(1)} %`
                : gain.ratio < 0
                ? `+${Math.abs(gain.ratio).toFixed(1)} % (PNG lossless)`
                : 'Identique'}
            </span>
          </div>
          {gain.ratio > 0 && (
            <div className="space-y-0.5">
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
                <div className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(gain.ratio, 100)}%`, background: 'hsl(var(--success))' }} />
              </div>
              <div className="flex justify-between text-[9px]" style={{ color: 'hsl(var(--text-3))' }}>
                <span>0 %</span><span>100 %</span>
              </div>
            </div>
          )}
        </div>
      )}

      <RunButton label="Compresser l'image" cssVar="--tool-compress" onClick={run}
        disabled={isProcessing} loading={isProcessing} />
    </div>
  )
}

// ── Wrapper ───────────────────────────────────────────────────────────────────
function CompressTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const file = files.find(f => f.id === activeFileId)

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      {file?.isPdf   && <CompressPdfPane   file={file} onResult={onResult} />}
      {file?.isImage && <CompressImagePane file={file} onResult={onResult} />}
      {file && !file.isPdf && !file.isImage && (
        <p className="text-[11px] text-center py-2" style={{ color: 'hsl(var(--text-3))' }}>
          Format non supporté pour la compression
        </p>
      )}
    </div>
  )
}

type ImgFormat = 'png' | 'jpeg' | 'webp'
const IMG_FORMATS: { id: ImgFormat; label: string; mime: string }[] = [
  { id: 'png',  label: 'PNG',  mime: 'image/png'  },
  { id: 'jpeg', label: 'JPEG', mime: 'image/jpeg' },
  { id: 'webp', label: 'WebP', mime: 'image/webp' },
]
const DPI_OPTIONS: { value: number; label: string; hint: string }[] = [
  { value: 72,  label: '72',  hint: 'Aperçu web léger' },
  { value: 96,  label: '96',  hint: 'Écran standard' },
  { value: 144, label: '144', hint: 'Haute définition' },
  { value: 192, label: '192', hint: 'Qualité photo' },
  { value: 288, label: '288', hint: 'Pré-presse' },
  { value: 400, label: '400', hint: 'Impression fine' },
  { value: 600, label: '600', hint: 'Qualité offset' },
]

function PdfToImagesTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const [dpi, setDpi]       = useState(144)
  const [fmt, setFmt]       = useState<ImgFormat>('png')
  const [quality, setQuality] = useState(90)
  const [progress, setProgress] = useState(0)

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    const dir = await saveDirectoryDialog()
    if (!dir) return
    setProcessing(true, 'Chargement du PDF…')
    setProgress(0)
    try {
      const b64 = await readFileBase64(file.path)
      const binary = atob(b64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise
      const total = doc.numPages
      const scale = dpi / 72
      const stem = file.name.replace(/\.pdf$/i, '')
      const mime = IMG_FORMATS.find(f => f.id === fmt)!.mime
      const ext  = fmt === 'jpeg' ? 'jpg' : fmt

      for (let p = 1; p <= total; p++) {
        setProcessing(true, `Page ${p} / ${total}…`)
        setProgress(Math.round((p / total) * 100))
        const page = await doc.getPage(p)
        const viewport = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width  = viewport.width
        canvas.height = viewport.height
        const ctx = canvas.getContext('2d')!
        if (fmt !== 'png') {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
        }
        await page.render({ canvasContext: ctx, viewport, canvas }).promise
        const q = fmt === 'png' ? undefined : quality / 100
        const blob: Blob = await new Promise(res => canvas.toBlob(b => res(b!), mime, q))
        const arr = new Uint8Array(await blob.arrayBuffer())
        const outPath = `${dir}\\${stem}_page${String(p).padStart(3, '0')}.${ext}`
        await writeBytesToPath(outPath, arr)
      }
      doc.destroy()
      toast.success(`${total} images ${fmt.toUpperCase()} exportées à ${dpi} dpi`)
      onResult(dir)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress(); setProgress(0) }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      {/* Format */}
      <div>
        <SectionLabel>Format d'image</SectionLabel>
        <div className="flex gap-1.5">
          {IMG_FORMATS.map(f => (
            <PickButton key={f.id} cssVar="--primary" selected={fmt === f.id}
              onClick={() => setFmt(f.id)}
              className="flex-1 py-1.5 rounded-lg text-xs font-semibold">
              {(active) => (
                <span style={{ color: active ? 'hsl(var(--primary))' : 'hsl(var(--text-3))' }}>
                  {f.label}
                </span>
              )}
            </PickButton>
          ))}
        </div>
      </div>

      {/* Qualité (JPEG/WebP seulement) */}
      {fmt !== 'png' && (
        <div>
          <div className="flex justify-between items-center mb-1">
            <SectionLabel>Qualité</SectionLabel>
            <span className="text-[11px] font-semibold tabular-nums" style={{ color: 'hsl(var(--primary))' }}>
              {quality} %
            </span>
          </div>
          <input
            type="range" min={40} max={100} step={5} value={quality}
            onChange={e => setQuality(+e.target.value)}
            className="w-full accent-[hsl(var(--primary))]"
          />
          <div className="flex justify-between text-[9px] mt-0.5" style={{ color: 'hsl(var(--text-3))' }}>
            <span>Léger</span><span>Optimal</span>
          </div>
        </div>
      )}

      {/* Résolution */}
      <div>
        <SectionLabel>Résolution (dpi)</SectionLabel>
        <div className="grid grid-cols-4 gap-1">
          {DPI_OPTIONS.map(opt => (
            <PickButton key={opt.value} cssVar="--primary" selected={dpi === opt.value}
              onClick={() => setDpi(opt.value)} title={opt.hint}
              className="py-1.5 rounded-lg text-[11px] font-semibold">
              {(active) => (
                <span style={{ color: active ? 'hsl(var(--primary))' : 'hsl(var(--text-3))' }}>
                  {opt.label}
                </span>
              )}
            </PickButton>
          ))}
        </div>
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          {DPI_OPTIONS.find(o => o.value === dpi)?.hint} · scale ×{(dpi / 72).toFixed(2)}
        </p>
      </div>

      {isProcessing && progress > 0 && (
        <div className="space-y-1">
          <div className="flex justify-between text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
            <span>Progression</span><span>{progress} %</span>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
            <div className="h-full rounded-full transition-all duration-300"
              style={{ width: `${progress}%`, background: 'hsl(var(--primary))' }} />
          </div>
        </div>
      )}
      <RunButton label={`Exporter en ${fmt.toUpperCase()} · ${dpi} dpi`} cssVar="--tool-pdf2img" onClick={run}
        disabled={!file?.isPdf || isProcessing} loading={isProcessing} />
    </div>
  )
}

function MetadataTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const [f, setF] = useState({ title: '', author: '', subject: '', creator: '' })
  const setField = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }))

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    const out = await savePdfDialog(file.name.replace('.pdf', '_meta.pdf'))
    if (!out) return
    setProcessing(true, 'Enregistrement des métadonnées…')
    try {
      const r = await editMetadata(file.path, out, {
        title: f.title || undefined,
        author: f.author || undefined,
        subject: f.subject || undefined,
        creator: f.creator || undefined,
      })
      toast.success('Métadonnées enregistrées')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      {([['title', 'Titre'], ['author', 'Auteur'], ['subject', 'Sujet'], ['creator', 'Créateur']] as const).map(([k, label]) => (
        <FieldInput key={k} label={label} value={f[k]}
          onChange={v => setField(k, v)} placeholder={`Saisir le ${label.toLowerCase()}…`} />
      ))}
      <RunButton label="Enregistrer les métadonnées" cssVar="--tool-metadata" onClick={run}
        disabled={!file?.isPdf || isProcessing} loading={isProcessing} />
    </div>
  )
}

function ClearMetadataTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const batchPdfs = useSelectedPdfs()
  const isBatch = batchPdfs.length >= 2

  const run = async () => {
    if (isBatch) {
      const result = await runBatch({
        files: batchPdfs,
        label: 'Nettoyage métadonnées',
        outputName: (f) => suffixName(f.name, '_clean', 'pdf'),
        runOne: (f, out) => clearMetadata(f.path, out),
      })
      if (result && result.successes.length > 0) {
        onResult(result.successes[result.successes.length - 1].output.output_path)
      }
      return
    }
    if (!file?.isPdf) { toast.error('Sélectionnez d\'abord un PDF'); return }
    const out = await savePdfDialog(file.name.replace('.pdf', '_clean.pdf'))
    if (!out) return
    setProcessing(true, 'Suppression des métadonnées…')
    try {
      const r = await clearMetadata(file.path, out)
      toast.success(`Métadonnées supprimées — ${r.page_count} pages`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div
        className="p-3 rounded-lg border"
        style={{ background: 'hsl(var(--danger) / 0.05)', borderColor: 'hsl(var(--danger) / 0.2)' }}
      >
        <div className="flex items-start gap-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" style={{ color: 'hsl(var(--danger))' }} />
          <p className="text-[11px]" style={{ color: 'hsl(var(--text-2))' }}>
            Cette opération est irréversible sur le fichier de sortie. Les métadonnées originales seront perdues définitivement.
          </p>
        </div>
      </div>
      {isBatch && <BatchBanner count={batchPdfs.length} cssVar="--tool-clearmeta" />}
      <RunButton
        label={isBatch ? `Nettoyer ${batchPdfs.length} PDFs` : 'Effacer toutes les métadonnées'}
        cssVar="--tool-clearmeta"
        onClick={run}
        disabled={isBatch ? isProcessing : (!file?.isPdf || isProcessing)}
        loading={isProcessing}
      />
    </div>
  )
}

// ─── Rename tool ─────────────────────────────────────────────────────────────

function RenameTool() {
  const { files, activeFileId, updateFile } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const [newName, setNewName] = useState('')

  useEffect(() => {
    if (file) setNewName(file.name.replace(new RegExp(`\\.${file.extension}$`, 'i'), ''))
  }, [file?.id])

  const run = async () => {
    if (!file) { toast.error('Sélectionnez d\'abord un fichier'); return }
    const trimmed = newName.trim()
    if (!trimmed) { toast.error('Le nom ne peut pas être vide'); return }
    if (trimmed === file.name.replace(new RegExp(`\\.${file.extension}$`, 'i'), '')) {
      toast.error('Le nom est identique'); return
    }
    setProcessing(true, 'Renommage…')
    try {
      const fullName = `${trimmed}.${file.extension}`
      const newPath = await renameFile(file.path, fullName)
      updateFile(file.id, { path: newPath, name: fullName })
      toast.success(`Renommé en « ${fullName} »`)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div>
        <SectionLabel>Nouveau nom</SectionLabel>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') run() }}
            className="input flex-1"
            placeholder="Nom du fichier…"
          />
          <span className="text-[11px] shrink-0" style={{ color: 'hsl(var(--text-3))' }}>
            .{file?.extension ?? '…'}
          </span>
        </div>
      </div>
      <RunButton label="Renommer" cssVar="--tool-rename" onClick={run}
        disabled={!file || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── Signature tool ───────────────────────────────────────────────────────────

/** Miniature de page avec signature glissable posée dessus */
function SigPositioner({
  file,
  page,
  sigAspect,
  wPct,
  pos,
  onChange,
}: {
  file: PaperFile | undefined
  page: number
  sigAspect: number       // canvas_w / canvas_h
  wPct: number            // sig width as fraction of page (0–1)
  pos: { x: number; y: number }   // top-left of sig box, in page fractions (0–1)
  onChange: (p: { x: number; y: number }) => void
}) {
  const thumbRef    = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const pdfDocRef   = useRef<import('pdfjs-dist').PDFDocumentProxy | null>(null)
  const [rendered, setRendered] = useState(false)
  const dragging    = useRef(false)
  const dragOff     = useRef({ dx: 0, dy: 0 })

  // Load/re-render thumbnail when file or page changes
  useEffect(() => {
    if (!file?.isPdf) return
    let cancelled = false
    setRendered(false)
    ;(async () => {
      try {
        // Reload doc if file changed
        if (!pdfDocRef.current) {
          const b64 = await readFileBase64(file.path)
          const bin  = atob(b64)
          const arr  = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
          pdfDocRef.current = await pdfjs.getDocument({ data: arr }).promise
        }
        const doc    = pdfDocRef.current
        const p      = Math.min(page, doc.numPages)
        const pdfPg  = await doc.getPage(p)
        if (cancelled) return
        const vp0    = pdfPg.getViewport({ scale: 1 })
        const cw     = containerRef.current?.clientWidth ?? 220
        const scale  = cw / vp0.width
        const vp     = pdfPg.getViewport({ scale })
        const canvas = thumbRef.current!
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await pdfPg.render({ canvasContext: ctx, canvas, viewport: vp }).promise
        if (!cancelled) setRendered(true)
      } catch { /* non-critique */ }
    })()
    return () => { cancelled = true }
  }, [file?.path, page])

  // Destroy pdfjs doc when file changes
  useEffect(() => {
    return () => { pdfDocRef.current?.destroy(); pdfDocRef.current = null }
  }, [file?.path])

  // Compute sig box height as fraction of container height
  const getSigH = () => {
    const r = containerRef.current?.getBoundingClientRect()
    if (!r || r.width === 0 || r.height === 0) return wPct / (sigAspect || 1)
    const sw = wPct * r.width
    const sh = sw / (sigAspect || 1)
    return sh / r.height
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragging.current = true
    const r = containerRef.current!.getBoundingClientRect()
    dragOff.current = {
      dx: e.clientX - r.left - pos.x * r.width,
      dy: e.clientY - r.top  - pos.y * r.height,
    }
    e.preventDefault()
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !containerRef.current) return
    const r   = containerRef.current.getBoundingClientRect()
    const sigH = getSigH()
    const rawX = (e.clientX - r.left - dragOff.current.dx) / r.width
    const rawY = (e.clientY - r.top  - dragOff.current.dy) / r.height
    onChange({
      x: Math.max(0, Math.min(1 - wPct, rawX)),
      y: Math.max(0, Math.min(1 - sigH, rawY)),
    })
  }

  const sigH = getSigH()

  return (
    <div
      ref={containerRef}
      className="relative rounded-lg overflow-hidden border select-none"
      style={{ borderColor: 'hsl(var(--border))', background: '#f0f0f0', minHeight: 120 }}
      onPointerMove={onPointerMove}
      onPointerUp={() => { dragging.current = false }}
    >
      {!rendered && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 size={16} className="animate-spin" style={{ color: 'hsl(var(--text-3))' }} />
        </div>
      )}
      <canvas ref={thumbRef} className="w-full block" />

      {/* Draggable sig overlay */}
      <div
        className="absolute border-2 rounded-sm flex items-center justify-center overflow-hidden"
        style={{
          left:   `${pos.x * 100}%`,
          top:    `${pos.y * 100}%`,
          width:  `${wPct * 100}%`,
          height: `${sigH * 100}%`,
          borderColor: 'hsl(var(--primary))',
          background:  'hsl(var(--primary) / 0.18)',
          cursor: 'grab',
        }}
        onPointerDown={onPointerDown}
      >
        <span className="text-[9px] font-bold tracking-wide pointer-events-none"
          style={{ color: 'hsl(var(--primary))' }}>SIG</span>
      </div>
    </div>
  )
}

function SignatureTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const { totalPages } = usePreviewStore()
  const file = files.find(f => f.id === activeFileId)

  // Drawing canvas
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing   = useRef(false)
  const lastPt    = useRef<{ x: number; y: number } | null>(null)
  const [hasContent, setHasContent] = useState(false)

  // Signature params
  const [page,  setPage]  = useState(1)
  const [wPct,  setWPct]  = useState(0.30)          // 30 % of page width
  const [pos,   setPos]   = useState({ x: 0.05, y: 0.75 }) // default: bottom-left area
  const [penColor, setPenColor] = useState('#111827')
  const [penWidth, setPenWidth] = useState(2.5)

  const SIG_ASPECT = 280 / 110   // fixed canvas w/h

  const getCtx = () => canvasRef.current?.getContext('2d') ?? null

  const canvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!
    const r = c.getBoundingClientRect()
    return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) }
  }

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    drawing.current = true; lastPt.current = canvasCoords(e); setHasContent(true)
  }
  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !lastPt.current) return
    const ctx = getCtx()!
    const pt  = canvasCoords(e)
    ctx.beginPath()
    ctx.moveTo(lastPt.current.x, lastPt.current.y)
    ctx.lineTo(pt.x, pt.y)
    ctx.strokeStyle = penColor
    ctx.lineWidth   = penWidth
    ctx.lineCap  = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke()
    lastPt.current = pt
  }
  const onMouseUp = () => { drawing.current = false; lastPt.current = null }

  const clear = () => {
    const c = canvasRef.current!
    getCtx()!.clearRect(0, 0, c.width, c.height)
    setHasContent(false)
  }

  const run = async () => {
    if (!file?.isPdf)   { toast.error('Sélectionnez d\'abord un PDF'); return }
    if (!hasContent)    { toast.error('Dessinez d\'abord votre signature'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_signé.pdf'))
    if (!out) return
    const canvas = canvasRef.current!
    const blob   = await new Promise<Blob>(res => canvas.toBlob(b => res(b!), 'image/png'))
    const arr    = new Uint8Array(await blob.arrayBuffer())
    setProcessing(true, 'Intégration de la signature…')
    try {
      const r = await addSignature(file.path, out, page, arr, pos.x, pos.y, wPct)
      toast.success('Signature apposée')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      {/* Drawing canvas */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <SectionLabel>Dessinez votre signature</SectionLabel>
          <div className="flex items-center gap-2">
            {/* Couleur */}
            <input type="color" value={penColor} onChange={e => setPenColor(e.target.value)}
              title="Couleur de la plume" className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent" />
            {/* Épaisseur */}
            <select value={penWidth} onChange={e => setPenWidth(+e.target.value)}
              className="text-[10px] rounded border px-1 py-0.5"
              style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))', color: 'hsl(var(--text-2))' }}>
              <option value={1.5}>Fin</option>
              <option value={2.5}>Normal</option>
              <option value={4}>Épais</option>
            </select>
            <button onClick={clear} className="text-[10px] transition-colors"
              style={{ color: 'hsl(var(--text-3))' }}
              onMouseEnter={e => (e.currentTarget.style.color = 'hsl(var(--danger))')}
              onMouseLeave={e => (e.currentTarget.style.color = 'hsl(var(--text-3))')}>
              Effacer
            </button>
          </div>
        </div>
        <div className="relative rounded-lg border overflow-hidden" style={{ borderColor: 'hsl(var(--border))' }}>
          <canvas ref={canvasRef} width={280} height={110}
            className="w-full touch-none block"
            style={{ background: 'white', cursor: 'crosshair' }}
            onMouseDown={onMouseDown} onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}    onMouseLeave={onMouseUp}
          />
          {!hasContent && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <p className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>Signez ici avec la souris</p>
            </div>
          )}
        </div>
      </div>

      {/* Page + taille */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <SectionLabel>Page</SectionLabel>
          <input type="number" min={1} max={totalPages || 999} value={page}
            onChange={e => setPage(Math.max(1, parseInt(e.target.value) || 1))}
            className="input text-xs w-full" />
          {totalPages > 0 && <p className="text-[10px] mt-0.5" style={{ color: 'hsl(var(--text-3))' }}>sur {totalPages}</p>}
        </div>
        <div>
          <div className="flex items-center justify-between">
            <SectionLabel>Taille</SectionLabel>
            <span className="text-[10px] tabular-nums font-semibold" style={{ color: 'hsl(var(--primary))' }}>
              {Math.round(wPct * 100)} %
            </span>
          </div>
          <input type="range" min={10} max={60} step={5} value={Math.round(wPct * 100)}
            onChange={e => setWPct(+e.target.value / 100)}
            className="w-full accent-[hsl(var(--primary))] mt-1" />
          <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>largeur de page</p>
        </div>
      </div>

      {/* Positionneur drag-and-drop */}
      <div>
        <SectionLabel>Position sur la page — glissez pour placer</SectionLabel>
        <SigPositioner
          file={file}
          page={page}
          sigAspect={SIG_ASPECT}
          wPct={wPct}
          pos={pos}
          onChange={setPos}
        />
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          {`x: ${Math.round(pos.x * 100)} % — y: ${Math.round(pos.y * 100)} %`}
        </p>
      </div>

      <RunButton label="Apposer la signature" cssVar="--tool-signature" onClick={run}
        disabled={!file?.isPdf || !hasContent || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── UnlockPdfTool ────────────────────────────────────────────────────────────
function UnlockPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [password, setPassword] = useState('')
  const file = files.find(f => f.id === activeFileId)

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_déverrouillé.pdf'))
    if (!out) return
    setProcessing(true, 'Déverrouillage…')
    try {
      const r = await unlockPdf(file.path, out, password)
      toast.success('PDF déverrouillé')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div>
        <SectionLabel>Mot de passe actuel</SectionLabel>
        <input
          type="password"
          placeholder="Laissez vide si aucun"
          value={password}
          onChange={e => setPassword(e.target.value)}
          className="input text-xs w-full"
        />
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          Requiert qpdf si le PDF est chiffré
        </p>
      </div>
      <RunButton label="Déverrouiller le PDF" cssVar="--tool-unlock" onClick={run}
        disabled={!file?.isPdf || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── ProtectPdfTool ───────────────────────────────────────────────────────────
function ProtectPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm]   = useState('')
  const file = files.find(f => f.id === activeFileId)

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    if (!password)    { toast.error('Entrez un mot de passe'); return }
    if (password !== confirm) { toast.error('Les mots de passe ne correspondent pas'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_protégé.pdf'))
    if (!out) return
    setProcessing(true, 'Chiffrement…')
    try {
      const r = await protectPdf(file.path, out, password)
      toast.success('PDF protégé par mot de passe')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div>
        <SectionLabel>Nouveau mot de passe</SectionLabel>
        <input type="password" placeholder="Mot de passe…" value={password}
          onChange={e => setPassword(e.target.value)} className="input text-xs w-full" />
      </div>
      <div>
        <SectionLabel>Confirmer</SectionLabel>
        <input type="password" placeholder="Répétez…" value={confirm}
          onChange={e => setConfirm(e.target.value)} className="input text-xs w-full" />
        {confirm && password !== confirm && (
          <p className="text-[10px] mt-0.5" style={{ color: 'hsl(var(--danger))' }}>
            Les mots de passe ne correspondent pas
          </p>
        )}
      </div>
      <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
        Requiert qpdf ou Ghostscript installé
      </p>
      <RunButton label="Protéger le PDF" cssVar="--tool-protect" onClick={run}
        disabled={!file?.isPdf || !password || password !== confirm || isProcessing}
        loading={isProcessing} />
    </div>
  )
}

// ─── WatermarkTool ────────────────────────────────────────────────────────────
function WatermarkTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [text,     setText]     = useState('CONFIDENTIEL')
  const [opacity,  setOpacity]  = useState(30)
  const [fontSize, setFontSize] = useState(48)
  const [rotation, setRotation] = useState(45)
  const [color,    setColor]    = useState('gray')
  const file = files.find(f => f.id === activeFileId)

  const COLORS = [
    { id: 'gray',  label: 'Gris',  hex: '#6b7280' },
    { id: 'black', label: 'Noir',  hex: '#000000' },
    { id: 'red',   label: 'Rouge', hex: '#dc2626' },
    { id: 'blue',  label: 'Bleu',  hex: '#2563eb' },
  ]
  const ROTATIONS = [{ v: 0, l: '0°' }, { v: 45, l: '45°' }, { v: -45, l: '-45°' }, { v: 90, l: '90°' }]

  // Couleur sélectionnée pour le preview — fallback gris si id inconnu.
  const currentColorHex = COLORS.find(c => c.id === color)?.hex ?? '#6b7280'
  // Echelle visuelle du texte : la preview fait ~120px, le PDF typiquement 595pt.
  // fontSize en pt → ~px preview, borne pour rester lisible dans le cadre.
  const previewFontPx = Math.min(28, Math.max(8, fontSize * 0.35))

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    if (!text.trim()) { toast.error('Entrez le texte du filigrane'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_filigrane.pdf'))
    if (!out) return
    setProcessing(true, 'Ajout du filigrane…')
    try {
      const r = await addTextWatermark(file.path, out, text, opacity / 100, fontSize, rotation, color)
      toast.success('Filigrane ajouté')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      <div>
        <SectionLabel>Texte du filigrane</SectionLabel>
        <input type="text" value={text} onChange={e => setText(e.target.value)}
          className="input text-xs w-full" maxLength={60} />
      </div>

      {/* Preview live du filigrane — page simulée en ratio A4, texte centré avec
          opacité/rotation/couleur/taille du réglage courant. Purement CSS, pas
          de rendu PDF — objectif : feedback immédiat avant l'écriture sur disque. */}
      <div>
        <SectionLabel>Aperçu</SectionLabel>
        <div
          className="relative mx-auto rounded-md border overflow-hidden"
          style={{
            width: '100%',
            maxWidth: '160px',
            aspectRatio: '210 / 297',
            background: '#fafafa',
            borderColor: 'hsl(var(--border))',
          }}
        >
          {/* Lignes de texte simulées pour évoquer une page */}
          <div className="absolute inset-0 p-3 flex flex-col gap-1.5 opacity-40 pointer-events-none">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-[3px] rounded-full" style={{
                background: '#d4d4d8',
                width: `${60 + ((i * 17) % 35)}%`,
              }} />
            ))}
          </div>
          {/* Watermark */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span
              className="font-bold whitespace-nowrap select-none"
              style={{
                color: currentColorHex,
                opacity: opacity / 100,
                fontSize: `${previewFontPx}px`,
                transform: `rotate(${rotation}deg)`,
                transformOrigin: 'center',
              }}
            >
              {text || 'CONFIDENTIEL'}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="flex items-center justify-between">
            <SectionLabel>Opacité</SectionLabel>
            <span className="text-[10px] font-semibold tabular-nums" style={{ color: 'hsl(var(--tool-watermark))' }}>
              {opacity}%
            </span>
          </div>
          <input type="range" min={5} max={100} step={5} value={opacity}
            onChange={e => setOpacity(+e.target.value)} className="w-full mt-1" />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <SectionLabel>Taille</SectionLabel>
            <span className="text-[10px] font-semibold tabular-nums" style={{ color: 'hsl(var(--tool-watermark))' }}>
              {fontSize}pt
            </span>
          </div>
          <input type="range" min={12} max={96} step={4} value={fontSize}
            onChange={e => setFontSize(+e.target.value)} className="w-full mt-1" />
        </div>
      </div>

      <div>
        <SectionLabel>Rotation</SectionLabel>
        <div className="flex gap-1.5">
          {ROTATIONS.map(r => (
            <PickButton key={r.v} cssVar="--tool-watermark" selected={rotation === r.v}
              onClick={() => setRotation(r.v)}
              className="flex-1 py-1 rounded text-[11px] font-medium">
              {() => r.l}
            </PickButton>
          ))}
        </div>
      </div>

      <div>
        <SectionLabel>Couleur</SectionLabel>
        <div className="grid grid-cols-4 gap-1.5">
          {COLORS.map(c => (
            <PickButton key={c.id} cssVar="--tool-watermark" selected={color === c.id}
              onClick={() => setColor(c.id)}
              className="py-1 rounded text-[10px] font-medium">
              {() => c.label}
            </PickButton>
          ))}
        </div>
      </div>

      <RunButton label="Ajouter le filigrane" cssVar="--tool-watermark" onClick={run}
        disabled={!file?.isPdf || !text.trim() || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── PageNumbersTool ──────────────────────────────────────────────────────────
function PageNumbersTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [position, setPosition] = useState('bottom-center')
  const [fontSize, setFontSize] = useState(12)
  const [startAt,  setStartAt]  = useState(1)
  const [prefix,   setPrefix]   = useState('')
  const [suffix,   setSuffix]   = useState('')
  const [color,    setColor]    = useState('black')
  const file = files.find(f => f.id === activeFileId)

  const POSITIONS = [
    { id: 'top-left',      label: '↖' },
    { id: 'top-center',    label: '↑' },
    { id: 'top-right',     label: '↗' },
    { id: 'bottom-left',   label: '↙' },
    { id: 'bottom-center', label: '↓' },
    { id: 'bottom-right',  label: '↘' },
  ]

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_numéroté.pdf'))
    if (!out) return
    setProcessing(true, 'Ajout des numéros de page…')
    try {
      const r = await addPageNumbers(file.path, out, position, fontSize, startAt, prefix, suffix, color)
      toast.success('Numéros de page ajoutés')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      <div>
        <SectionLabel>Position</SectionLabel>
        <div className="grid grid-cols-3 gap-1">
          {POSITIONS.map(p => (
            <PickButton key={p.id} cssVar="--tool-pagenums" selected={position === p.id}
              onClick={() => setPosition(p.id)}
              className="py-1.5 rounded text-[13px] font-bold">
              {() => p.label}
            </PickButton>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <SectionLabel>Taille police</SectionLabel>
          <select value={fontSize} onChange={e => setFontSize(+e.target.value)}
            className="input text-xs w-full">
            {[8,10,12,14,16,18].map(s => <option key={s} value={s}>{s} pt</option>)}
          </select>
        </div>
        <div>
          <SectionLabel>Démarrer à</SectionLabel>
          <input type="number" min={0} max={9999} value={startAt}
            onChange={e => setStartAt(Math.max(0, +e.target.value))}
            className="input text-xs w-full" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <SectionLabel>Préfixe</SectionLabel>
          <input type="text" placeholder="Page " value={prefix}
            onChange={e => setPrefix(e.target.value)} className="input text-xs w-full" />
        </div>
        <div>
          <SectionLabel>Suffixe</SectionLabel>
          <input type="text" placeholder="/ {total}" value={suffix}
            onChange={e => setSuffix(e.target.value)} className="input text-xs w-full" />
        </div>
      </div>

      <div>
        <SectionLabel>Couleur</SectionLabel>
        <div className="flex gap-1.5">
          {['black','gray','blue','red'].map(c => (
            <PickButton key={c} cssVar="--tool-pagenums" selected={color === c}
              onClick={() => setColor(c)}
              className="flex-1 py-1 rounded text-[10px]">
              {() => c === 'black' ? 'Noir' : c === 'gray' ? 'Gris' : c === 'blue' ? 'Bleu' : 'Rouge'}
            </PickButton>
          ))}
        </div>
      </div>

      <RunButton label="Ajouter les numéros" cssVar="--tool-pagenums" onClick={run}
        disabled={!file?.isPdf || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── FlattenPdfTool ───────────────────────────────────────────────────────────
function FlattenPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const batchPdfs = useSelectedPdfs()
  const isBatch = batchPdfs.length >= 2

  const run = async () => {
    if (isBatch) {
      const result = await runBatch({
        files: batchPdfs,
        label: 'Aplatissement',
        outputName: (f) => suffixName(f.name, '_aplati', 'pdf'),
        runOne: (f, out) => flattenPdf(f.path, out),
      })
      if (result && result.successes.length > 0) {
        onResult(result.successes[result.successes.length - 1].output.output_path)
      }
      return
    }
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_aplati.pdf'))
    if (!out) return
    setProcessing(true, 'Aplatissement…')
    try {
      const r = await flattenPdf(file.path, out)
      toast.success('PDF aplati — champs de formulaire supprimés')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div className="rounded-lg border p-2.5" style={{ borderColor: 'hsl(var(--border-subtle))', background: 'hsl(var(--surface))' }}>
        <p className="text-[11px] leading-relaxed" style={{ color: 'hsl(var(--text-2))' }}>
          L'aplatissement supprime les champs de formulaire interactifs (textes, cases à cocher, listes) et empêche leur modification ultérieure.
        </p>
      </div>
      {isBatch && <BatchBanner count={batchPdfs.length} cssVar="--tool-flatten" />}
      <RunButton
        label={isBatch ? `Aplatir ${batchPdfs.length} PDFs` : 'Aplatir le PDF'}
        cssVar="--tool-flatten"
        onClick={run}
        disabled={isBatch ? isProcessing : (!file?.isPdf || isProcessing)}
        loading={isProcessing}
      />
    </div>
  )
}

// ─── RepairPdfTool ────────────────────────────────────────────────────────────
function RepairPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const file = files.find(f => f.id === activeFileId)
  const batchPdfs = useSelectedPdfs()
  const isBatch = batchPdfs.length >= 2

  const run = async () => {
    if (isBatch) {
      const result = await runBatch({
        files: batchPdfs,
        label: 'Réparation',
        outputName: (f) => suffixName(f.name, '_réparé', 'pdf'),
        runOne: (f, out) => repairPdf(f.path, out),
      })
      if (result && result.successes.length > 0) {
        onResult(result.successes[result.successes.length - 1].output.output_path)
      }
      return
    }
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_réparé.pdf'))
    if (!out) return
    setProcessing(true, 'Réparation en cours…')
    try {
      const r = await repairPdf(file.path, out)
      toast.success(`PDF réparé — ${r.page_count} page${r.page_count > 1 ? 's' : ''}`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div className="rounded-lg border p-2.5" style={{ borderColor: 'hsl(var(--border-subtle))', background: 'hsl(var(--surface))' }}>
        <p className="text-[11px] leading-relaxed" style={{ color: 'hsl(var(--text-2))' }}>
          ZynSphere tentera de recharger le PDF et de reconstruire sa structure. La restauration sera partielle ou totale selon l'état du fichier.
        </p>
      </div>
      {isBatch && <BatchBanner count={batchPdfs.length} cssVar="--tool-repair" />}
      <RunButton
        label={isBatch ? `Réparer ${batchPdfs.length} PDFs` : 'Réparer le PDF'}
        cssVar="--tool-repair"
        onClick={run}
        disabled={isBatch ? isProcessing : (!file?.isPdf || isProcessing)}
        loading={isProcessing}
      />
    </div>
  )
}

// ─── PdfToOfficeTool ──────────────────────────────────────────────────────────
function PdfToOfficeTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [format, setFormat] = useState<'txt' | 'docx' | 'odt' | 'xlsx' | 'pptx'>('docx')
  const file = files.find(f => f.id === activeFileId)
  const libreOffice = useLibreOfficeStatus()

  const FORMATS = [
    { id: 'txt',  label: 'TXT',  native: true  },
    { id: 'docx', label: 'DOCX', native: false },
    { id: 'odt',  label: 'ODT',  native: false },
    { id: 'xlsx', label: 'XLSX', native: false },
    { id: 'pptx', label: 'PPTX', native: false },
  ] as const

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const stem = file.name.replace(/\.pdf$/i, '')
    const out  = await saveFileDialog(`${stem}.${format}`, format)
    if (!out) return
    setProcessing(true, `Conversion vers ${format.toUpperCase()}…`)
    try {
      const r = await pdfToOfficeFormat(file.path, out, format)
      toast.success(`Converti en ${format.toUpperCase()}`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  const activeFormat = FORMATS.find(f => f.id === format)!
  const needsLibreOffice = !activeFormat.native
  const libreMissing = needsLibreOffice && !libreOffice.loading && !libreOffice.available

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />
      <div>
        <SectionLabel>Format de sortie</SectionLabel>
        <div className="grid grid-cols-5 gap-1">
          {FORMATS.map(f => (
            <PickButton key={f.id} cssVar="--tool-pdf2office" selected={format === f.id}
              onClick={() => setFormat(f.id as typeof format)}
              className="py-1.5 rounded text-[10px] font-semibold">
              {() => f.label}
            </PickButton>
          ))}
        </div>
        <p className="text-[10px] mt-1.5" style={{ color: 'hsl(var(--text-3))' }}>
          {activeFormat.native
            ? 'Extraction native — aucun outil externe requis'
            : 'Requiert LibreOffice installé sur le système'}
        </p>
      </div>
      {libreMissing && (
        <DependencyWarning
          title="LibreOffice non détecté"
          detail="Ce format nécessite LibreOffice. Installez-le, ou choisissez TXT (extraction native)."
        />
      )}
      <RunButton label={`Convertir en ${format.toUpperCase()}`} cssVar="--tool-pdf2office"
        onClick={run}
        disabled={!file?.isPdf || isProcessing || libreMissing}
        loading={isProcessing} />
    </div>
  )
}

// ─── OfficeToPdfTool ──────────────────────────────────────────────────────────
function OfficeToPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [inputFile, setInputFile] = useState<string | null>(null)
  const [inputName, setInputName] = useState('')
  const libreOffice = useLibreOfficeStatus()
  const libreMissing = !libreOffice.loading && !libreOffice.available

  const pickFile = async () => {
    const path = await openAnyFileDialog([{
      name: 'Documents',
      extensions: ['txt', 'docx', 'doc', 'odt', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp', 'rtf'],
    }])
    if (!path) return
    setInputFile(path)
    setInputName(path.split(/[\\/]/).pop() ?? path)
  }

  const run = async () => {
    if (!inputFile) { toast.error('Choisissez un fichier à convertir'); return }
    const stem = inputName.replace(/\.[^.]+$/, '')
    const out  = await savePdfDialog(`${stem}.pdf`)
    if (!out) return
    setProcessing(true, 'Conversion en PDF…')
    try {
      const r = await officeToPdf(inputFile, out)
      toast.success('Document converti en PDF')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <div>
        <SectionLabel>Fichier source</SectionLabel>
        <button
          onClick={pickFile}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border text-left transition-colors"
          style={{
            background:   'hsl(var(--surface))',
            borderColor:  inputFile ? 'hsl(var(--tool-office2pdf) / 0.5)' : 'hsl(var(--border))',
            color:        inputFile ? 'hsl(var(--text))' : 'hsl(var(--text-3))',
          }}
        >
          <FileInput size={14} style={{ color: 'hsl(var(--tool-office2pdf))', flexShrink: 0 }} />
          <span className="text-xs truncate">
            {inputFile ? inputName : 'Choisir un fichier Office…'}
          </span>
        </button>
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          TXT, DOCX, ODT, XLSX, PPTX — requiert LibreOffice
        </p>
      </div>
      {libreMissing && (
        <DependencyWarning
          title="LibreOffice non détecté"
          detail="Installez LibreOffice pour convertir vers PDF. Aucune alternative native disponible pour ces formats."
        />
      )}
      <RunButton label="Convertir en PDF" cssVar="--tool-office2pdf" onClick={run}
        disabled={!inputFile || isProcessing || libreMissing} loading={isProcessing} />
    </div>
  )
}

// ─── HtmlToPdfTool ────────────────────────────────────────────────────────────
function HtmlToPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [inputFile, setInputFile] = useState<string | null>(null)
  const [inputName, setInputName] = useState('')

  const pickFile = async () => {
    const path = await openAnyFileDialog([{ name: 'HTML', extensions: ['html', 'htm'] }])
    if (!path) return
    setInputFile(path)
    setInputName(path.split(/[\\/]/).pop() ?? path)
  }

  const run = async () => {
    if (!inputFile) { toast.error('Choisissez un fichier HTML'); return }
    const stem = inputName.replace(/\.[^.]+$/, '')
    const out  = await savePdfDialog(`${stem}.pdf`)
    if (!out) return
    setProcessing(true, 'Conversion HTML → PDF…')
    try {
      const r = await htmlToPdf(inputFile, out)
      toast.success('Page HTML convertie en PDF')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <div>
        <SectionLabel>Fichier HTML</SectionLabel>
        <button
          onClick={pickFile}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border text-left transition-colors"
          style={{
            background:  'hsl(var(--surface))',
            borderColor: inputFile ? 'hsl(var(--tool-html2pdf) / 0.5)' : 'hsl(var(--border))',
            color:       inputFile ? 'hsl(var(--text))' : 'hsl(var(--text-3))',
          }}
        >
          <Globe size={14} style={{ color: 'hsl(var(--tool-html2pdf))', flexShrink: 0 }} />
          <span className="text-xs truncate">
            {inputFile ? inputName : 'Choisir un fichier .html…'}
          </span>
        </button>
        <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--text-3))' }}>
          Conversion native embarquée — aucun outil externe requis
        </p>
      </div>
      <RunButton label="Convertir en PDF" cssVar="--tool-html2pdf" onClick={run}
        disabled={!inputFile || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── ComparePdfTool ───────────────────────────────────────────────────────────
function ComparePdfTool() {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [fileB,   setFileB]   = useState<string | null>(null)
  const [nameB,   setNameB]   = useState('')
  const [result,  setResult]  = useState<ComparePdfsResult | null>(null)
  const fileA = files.find(f => f.id === activeFileId)

  useEffect(() => { setResult(null) }, [fileA?.id, fileB])

  const pickFileB = async () => {
    const path = await openAnyFileDialog([{ name: 'PDF', extensions: ['pdf'] }])
    if (!path) return
    setFileB(path)
    setNameB(path.split(/[\\/]/).pop() ?? path)
  }

  const run = async () => {
    if (!fileA?.isPdf) { toast.error('Sélectionnez le PDF A dans la liste'); return }
    if (!fileB)        { toast.error('Choisissez le PDF B'); return }
    setProcessing(true, 'Comparaison…')
    setResult(null)
    try {
      const r = await comparePdfs(fileA.path, fileB)
      setResult(r)
      if (r.diff_count === 0) toast.success('Les deux PDF sont identiques')
      else toast.info(`${r.diff_count} différence${r.diff_count > 1 ? 's' : ''} trouvée${r.diff_count > 1 ? 's' : ''}`)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <div>
        <SectionLabel>PDF A — fichier actif</SectionLabel>
        <div className="rounded-lg px-2.5 py-2 border text-xs"
          style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))', color: fileA ? 'hsl(var(--text))' : 'hsl(var(--text-3))' }}>
          {fileA ? fileA.name : 'Sélectionnez un PDF dans la liste'}
        </div>
      </div>

      <div>
        <SectionLabel>PDF B</SectionLabel>
        <button
          onClick={pickFileB}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border text-left"
          style={{
            background:  'hsl(var(--surface))',
            borderColor: fileB ? 'hsl(var(--tool-compare) / 0.5)' : 'hsl(var(--border))',
            color:       fileB ? 'hsl(var(--text))' : 'hsl(var(--text-3))',
          }}
        >
          <GitCompare size={14} style={{ color: 'hsl(var(--tool-compare))', flexShrink: 0 }} />
          <span className="text-xs truncate">{fileB ? nameB : 'Choisir le PDF à comparer…'}</span>
        </button>
      </div>

      <RunButton label="Comparer les PDF" cssVar="--tool-compare" onClick={run}
        disabled={!fileA?.isPdf || !fileB || isProcessing} loading={isProcessing} />

      {result && (
        <div className="rounded-lg border overflow-hidden" style={{ borderColor: 'hsl(var(--border-subtle))' }}>
          {/* Stats */}
          <div className="px-2.5 py-2 border-b flex items-center justify-between"
            style={{ borderColor: 'hsl(var(--border-subtle))', background: 'hsl(var(--surface))' }}>
            <span className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
              {result.total_lines_a} → {result.total_lines_b} lignes
            </span>
            <span className="text-[10px] font-semibold"
              style={{ color: result.diff_count === 0 ? 'hsl(var(--success))' : 'hsl(var(--warning))' }}>
              {result.diff_count === 0 ? 'Identiques' : `${result.diff_count} diff${result.diff_count > 1 ? 's' : ''}`}
            </span>
          </div>
          {/* Diff lines */}
          <div className="max-h-[200px] overflow-y-auto">
            {result.diff_lines.length === 0 ? (
              <p className="p-2 text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
                Aucun contenu textuel extrait
              </p>
            ) : result.diff_lines.map((line, i) => {
              if (line.kind === 'equal') return null
              const isAdd = line.kind === 'add'
              return (
                <div key={i} className="flex gap-1.5 px-2 py-0.5"
                  style={{ background: isAdd ? 'hsl(var(--success) / 0.08)' : 'hsl(var(--danger) / 0.08)' }}>
                  <span className="text-[9px] font-bold mt-0.5 shrink-0 w-3 text-center"
                    style={{ color: isAdd ? 'hsl(var(--success))' : 'hsl(var(--danger))' }}>
                    {isAdd ? '+' : '−'}
                  </span>
                  <p className="text-[10px] leading-relaxed break-words min-w-0"
                    style={{ color: 'hsl(var(--text-2))' }}>
                    {line.content.trim().slice(0, 120)}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── RedactPdfTool ────────────────────────────────────────────────────────────
function RedactPdfTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const { totalPages } = usePreviewStore()
  const [regions, setRegions] = useState<Array<RedactRegion & { id: string }>>([])
  const [page,   setPage]    = useState(1)
  const [x,      setX]       = useState(10)
  const [y,      setY]       = useState(10)
  const [w,      setW]       = useState(30)
  const [h,      setH]       = useState(10)
  const file = files.find(f => f.id === activeFileId)

  const addRegion = () => {
    setRegions(prev => [...prev, {
      id: `${Date.now()}`,
      page,
      x_pct: x / 100, y_pct: y / 100,
      w_pct: w / 100, h_pct: h / 100,
    }])
  }

  const removeRegion = (id: string) => setRegions(prev => prev.filter(r => r.id !== id))

  const run = async () => {
    if (!file?.isPdf)      { toast.error('Sélectionnez un PDF'); return }
    if (regions.length === 0) { toast.error('Ajoutez au moins une zone'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_censuré.pdf'))
    if (!out) return
    setProcessing(true, 'Censure en cours…')
    try {
      const r = await redactPdfAreas(file.path, out, regions)
      toast.success(`${regions.length} zone${regions.length > 1 ? 's' : ''} censurée${regions.length > 1 ? 's' : ''}`)
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      <div>
        <SectionLabel>Définir une zone à censurer</SectionLabel>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <div>
            <p className="text-[9px] mb-0.5" style={{ color: 'hsl(var(--text-3))' }}>Page</p>
            <input type="number" min={1} max={totalPages || 999} value={page}
              onChange={e => setPage(Math.max(1, +e.target.value))} className="input text-xs w-full" />
          </div>
          <div>
            <p className="text-[9px] mb-0.5" style={{ color: 'hsl(var(--text-3))' }}>X % (gauche)</p>
            <input type="number" min={0} max={99} value={x}
              onChange={e => setX(Math.min(99, Math.max(0, +e.target.value)))} className="input text-xs w-full" />
          </div>
          <div>
            <p className="text-[9px] mb-0.5" style={{ color: 'hsl(var(--text-3))' }}>Y % (haut)</p>
            <input type="number" min={0} max={99} value={y}
              onChange={e => setY(Math.min(99, Math.max(0, +e.target.value)))} className="input text-xs w-full" />
          </div>
          <div>
            <p className="text-[9px] mb-0.5" style={{ color: 'hsl(var(--text-3))' }}>Largeur %</p>
            <input type="number" min={1} max={100} value={w}
              onChange={e => setW(Math.min(100, Math.max(1, +e.target.value)))} className="input text-xs w-full" />
          </div>
          <div>
            <p className="text-[9px] mb-0.5" style={{ color: 'hsl(var(--text-3))' }}>Hauteur %</p>
            <input type="number" min={1} max={100} value={h}
              onChange={e => setH(Math.min(100, Math.max(1, +e.target.value)))} className="input text-xs w-full" />
          </div>
          <div className="flex items-end">
            <button onClick={addRegion}
              className="w-full flex items-center justify-center gap-1 py-1.5 rounded-lg border text-[11px] font-medium transition-colors"
              style={{ borderColor: 'hsl(var(--tool-redact) / 0.5)', color: 'hsl(var(--tool-redact))', background: 'hsl(var(--tool-redact) / 0.08)' }}>
              <Plus size={12} /> Ajouter
            </button>
          </div>
        </div>

        {regions.length > 0 && (
          <div className="space-y-1 max-h-[100px] overflow-y-auto">
            {regions.map(r => (
              <div key={r.id} className="flex items-center justify-between px-2 py-1 rounded border text-[10px]"
                style={{ background: 'hsl(var(--surface))', borderColor: 'hsl(var(--border-subtle))' }}>
                <span style={{ color: 'hsl(var(--text-2))' }}>
                  P.{r.page} — x:{Math.round(r.x_pct*100)}% y:{Math.round(r.y_pct*100)}% {Math.round(r.w_pct*100)}×{Math.round(r.h_pct*100)}%
                </span>
                <button onClick={() => removeRegion(r.id)} style={{ color: 'hsl(var(--text-3))' }}>
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <RunButton
        label={`Censurer ${regions.length || ''} zone${regions.length > 1 ? 's' : ''}`}
        cssVar="--tool-redact" onClick={run}
        disabled={!file?.isPdf || regions.length === 0 || isProcessing}
        loading={isProcessing} />
    </div>
  )
}

// ─── FillFormTool ─────────────────────────────────────────────────────────────
function FillFormTool({ onResult }: { onResult: (p: string) => void }) {
  const { files, activeFileId } = useFilesStore()
  const { isProcessing, setProcessing, resetProgress } = useAppStore()
  const [fields,  setFields]  = useState<FormField[]>([])
  const [values,  setValues]  = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const file = files.find(f => f.id === activeFileId)

  useEffect(() => {
    setFields([])
    setValues({})
    if (!file?.isPdf) return

    let cancelled = false
    setLoading(true)
    getFormFields(file.path)
      .then(f => { if (!cancelled) { setFields(f); setValues(Object.fromEntries(f.map(x => [x.name, x.value]))) } })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
  }, [file?.id, file?.isPdf, file?.path])

  const setValue = (name: string, val: string) =>
    setValues(prev => ({ ...prev, [name]: val }))

  const run = async () => {
    if (!file?.isPdf) { toast.error('Sélectionnez un PDF'); return }
    const out = await savePdfDialog(file.name.replace(/\.pdf$/i, '_rempli.pdf'))
    if (!out) return
    const updates = Object.entries(values).map(([name, value]) => ({ name, value }))
    setProcessing(true, 'Enregistrement du formulaire…')
    try {
      const r = await fillFormFields(file.path, out, updates)
      toast.success('Formulaire enregistré')
      onResult(r.output_path)
    } catch (e) { toast.error(`${e}`) }
    finally { resetProgress() }
  }

  return (
    <div className="space-y-3">
      <ActiveFileCard file={file} />

      {loading && (
        <div className="flex items-center gap-2 py-2" style={{ color: 'hsl(var(--text-3))' }}>
          <Loader2 size={13} className="animate-spin" />
          <span className="text-[11px]">Lecture des champs…</span>
        </div>
      )}

      {!loading && fields.length === 0 && file?.isPdf && (
        <div className="rounded-lg border p-2.5 text-center"
          style={{ borderColor: 'hsl(var(--border-subtle))', background: 'hsl(var(--surface))' }}>
          <p className="text-[11px]" style={{ color: 'hsl(var(--text-3))' }}>
            Aucun champ de formulaire détecté
          </p>
        </div>
      )}

      {fields.length > 0 && (
        <div className="space-y-2">
          <SectionLabel>Champs du formulaire ({fields.length})</SectionLabel>
          <div className="space-y-2 max-h-[280px] overflow-y-auto">
            {fields.map(f => (
              <div key={f.name}>
                <p className="text-[10px] mb-0.5 truncate" style={{ color: 'hsl(var(--text-3))' }}
                  title={f.name}>{f.name}</p>
                {f.field_type === 'checkbox' ? (
                  <div className="flex items-center gap-2">
                    <input type="checkbox"
                      checked={values[f.name] === 'Yes' || values[f.name] === 'true'}
                      onChange={e => setValue(f.name, e.target.checked ? 'Yes' : 'Off')}
                      className="w-4 h-4 rounded" />
                    <span className="text-[10px]" style={{ color: 'hsl(var(--text-2))' }}>
                      {values[f.name] === 'Yes' ? 'Coché' : 'Non coché'}
                    </span>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={values[f.name] ?? ''}
                    onChange={e => setValue(f.name, e.target.value)}
                    placeholder={`Champ ${f.field_type}`}
                    className="input text-xs w-full"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <RunButton label="Enregistrer le formulaire" cssVar="--tool-fillform" onClick={run}
        disabled={!file?.isPdf || fields.length === 0 || isProcessing} loading={isProcessing} />
    </div>
  )
}

// ─── History panel ────────────────────────────────────────────────────────────

function HistoryPanel() {
  const { history, clearHistory, markHistoryUndone, setActiveTool } = useAppStore()
  const [open, setOpen] = useState(false)

  if (history.length === 0) return null

  /**
   * Annule une opération en :
   * 1. Retirant le fichier ajouté de la liste (sans toucher au disque — le
   *    fichier de sortie reste sur disque, l'utilisateur peut toujours le
   *    rouvrir manuellement).
   * 2. Restaurant l'outil et le fichier actif d'avant l'opération.
   * Le fichier sur disque n'est PAS supprimé : undo = ignorer le résultat.
   */
  const handleUndo = (entryId: string) => {
    const entry = markHistoryUndone(entryId)
    if (!entry) return
    const filesStore = useFilesStore.getState()
    if (entry.addedFileId) {
      filesStore.removeFiles([entry.addedFileId])
    }
    if (entry.previousActiveFileId) {
      filesStore.setActiveFile(entry.previousActiveFileId)
    }
    setActiveTool(entry.previousActiveTool)
    toast.success(`${entry.toolLabel} annulé`, {
      description: 'Le fichier de sortie reste sur disque.',
    })
  }

  return (
    <div className="shrink-0 border-t" style={{ borderColor: 'hsl(var(--border-subtle))' }}>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2"
      >
        <div className="flex items-center gap-2">
          <Clock size={12} style={{ color: 'hsl(var(--text-3))' }} />
          <span
            className="text-[10px] font-semibold uppercase tracking-widest"
            style={{ color: 'hsl(var(--text-3))' }}
          >
            Historique
          </span>
          <span
            className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
            style={{ background: 'hsl(var(--card))', color: 'hsl(var(--text-3))' }}
          >
            {history.length}
          </span>
        </div>
        <ChevronDown
          size={12}
          className={cn('transition-transform duration-150', open && 'rotate-180')}
          style={{ color: 'hsl(var(--text-3))' }}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-3 space-y-1.5 max-h-[180px] overflow-y-auto">
              {history.map((entry: HistoryEntry) => (
                <div
                  key={entry.id}
                  className="flex items-center gap-2 p-2 rounded-lg border"
                  style={{
                    background: 'hsl(var(--surface))',
                    borderColor: 'hsl(var(--border-subtle))',
                    opacity: entry.undone ? 0.55 : 1,
                  }}
                >
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-[11px] font-medium truncate"
                      style={{
                        color: 'hsl(var(--text))',
                        textDecoration: entry.undone ? 'line-through' : undefined,
                      }}
                    >
                      {entry.toolLabel} — {entry.fileName}
                    </p>
                    <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
                      {new Date(entry.timestamp).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      {entry.undone && ' · annulé'}
                    </p>
                  </div>
                  {!entry.undone && (
                    <button
                      onClick={() => handleUndo(entry.id)}
                      className="shrink-0 p-1 rounded transition-colors"
                      style={{ color: 'hsl(var(--text-3))' }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--warning))')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
                      title="Annuler (retire le fichier de la liste, ne supprime rien sur disque)"
                    >
                      <Undo2 size={11} />
                    </button>
                  )}
                  <button
                    onClick={() => openFile(entry.outputPath)}
                    className="shrink-0 p-1 rounded transition-colors"
                    style={{ color: 'hsl(var(--text-3))' }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--primary))')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
                    title="Ouvrir le fichier"
                  >
                    <ExternalLink size={11} />
                  </button>
                </div>
              ))}
              <button
                onClick={clearHistory}
                className="text-[10px] w-full text-center py-1 transition-colors"
                style={{ color: 'hsl(var(--text-3))' }}
                onMouseEnter={(e) => (e.currentTarget.style.color = 'hsl(var(--danger))')}
                onMouseLeave={(e) => (e.currentTarget.style.color = 'hsl(var(--text-3))')}
              >
                Effacer l'historique
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ─── Main ToolPanel ───────────────────────────────────────────────────────────

export function ToolPanel() {
  const { activeTool, setActiveTool, isProcessing, progressLabel, addHistory } = useAppStore()
  const [lastOutput, setLastOutput] = useState<string | null>(null)

  const currentTool = ALL_TOOLS.find(t => t.id === activeTool)!

  const handleResult = (outputPath: string) => {
    setLastOutput(outputPath)
    // Capture l'état avant ajout pour permettre une annulation propre.
    const filesStateBefore = useFilesStore.getState()
    const previousActiveFileId = filesStateBefore.activeFileId
    // Ajoute l'output à la liste de fichiers pour accès rapide ; si déjà présent,
    // addFiles renvoie [] et on n'aura rien à retirer lors de l'undo.
    const added = useFilesStore.getState().addFiles([outputPath])
    const addedFileId = added[0]?.id ?? null
    addHistory({
      tool: activeTool,
      toolLabel: currentTool.label,
      outputPath,
      fileName: outputPath.split(/[\\/]/).pop() ?? outputPath,
      previousActiveFileId,
      previousActiveTool: activeTool,
      addedFileId,
    })
  }

  const renderTool = () => {
    const props = { onResult: handleResult }
    switch (activeTool) {
      case 'merge':          return <MergeTool {...props} />
      case 'split':          return <SplitTool {...props} />
      case 'extract':        return <ExtractTool {...props} />
      case 'delete-pages':   return <DeletePagesTool {...props} />
      case 'rotate':         return <RotateTool {...props} />
      case 'images-to-pdf':  return <ImagesToPdfTool {...props} />
      case 'pdf-to-images':  return <PdfToImagesTool {...props} />
      case 'compress':       return <CompressTool {...props} />
      case 'metadata':       return <MetadataTool {...props} />
      case 'clear-metadata': return <ClearMetadataTool {...props} />
      case 'rename':         return <RenameTool />
      case 'signature':      return <SignatureTool {...props} />
      case 'unlock-pdf':     return <UnlockPdfTool {...props} />
      case 'protect-pdf':    return <ProtectPdfTool {...props} />
      case 'watermark':      return <WatermarkTool {...props} />
      case 'page-numbers':   return <PageNumbersTool {...props} />
      case 'flatten-pdf':    return <FlattenPdfTool {...props} />
      case 'repair-pdf':     return <RepairPdfTool {...props} />
      case 'pdf-to-office':  return <PdfToOfficeTool {...props} />
      case 'office-to-pdf':  return <OfficeToPdfTool {...props} />
      case 'html-to-pdf':    return <HtmlToPdfTool {...props} />
      case 'compare-pdf':    return <ComparePdfTool />
      case 'redact-pdf':     return <RedactPdfTool {...props} />
      case 'fill-form':      return <FillFormTool {...props} />
    }
  }

  return (
    <div className="flex flex-col h-full">

      {/* ── Tool tabs ── */}
      <div className="shrink-0 border-b" style={{ borderColor: 'hsl(var(--border-subtle))' }}>
        <div className="p-2 space-y-2 overflow-y-auto" style={{ maxHeight: '46vh' }}>
          {TOOL_GROUPS.map(group => {
            const cols = group.tools.length === 1 ? 'grid-cols-1'
              : group.tools.length === 2 ? 'grid-cols-2'
              : group.tools.length === 3 ? 'grid-cols-3'
              : group.category === 'Pages' ? 'grid-cols-2'
              : 'grid-cols-2'
            return (
              <div key={group.category}>
                <p
                  className="text-[9px] font-semibold uppercase tracking-widest px-1 mb-1"
                  style={{ color: 'hsl(var(--text-3))' }}
                >
                  {group.category}
                </p>
                <div className={cn('grid gap-1', cols)}>
                  {group.tools.map(tool => (
                    <PickButton
                      key={tool.id}
                      cssVar={tool.cssVar}
                      selected={activeTool === tool.id}
                      onClick={() => { setActiveTool(tool.id); setLastOutput(null) }}
                      base="card"
                      className="flex items-center justify-center gap-1.5 p-2 rounded-lg text-[11px] font-medium"
                      title={tool.description}
                    >
                      {(active) => {
                        const navIcon  = tool.navIcon  ?? tool.icon
                        const navLabel = tool.navLabel ?? tool.label
                        const color    = active ? `hsl(var(${tool.cssVar}))` : 'hsl(var(--text-3))'
                        return (<>
                          <span style={{ color }}>{navIcon}</span>
                          {navLabel && <span style={{ color }}>{navLabel}</span>}
                        </>)
                      }}
                    </PickButton>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* ── Active tool header ── */}
      <div
        className="flex items-start gap-2.5 px-3 py-2.5 shrink-0 border-b"
        style={{ borderColor: 'hsl(var(--border-subtle))' }}
      >
        <div
          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 mt-0.5"
          style={{ background: `hsl(var(${currentTool.cssVar}) / 0.16)` }}
        >
          <span style={{ color: `hsl(var(${currentTool.cssVar}))` }}>{currentTool.icon}</span>
        </div>
        <div>
          {currentTool.label && (
            <p className="text-xs font-semibold" style={{ color: 'hsl(var(--text))' }}>
              {currentTool.label}
            </p>
          )}
          <p className="text-[10px] leading-relaxed mt-0.5" style={{ color: 'hsl(var(--text-3))' }}>
            {currentTool.description}
          </p>
        </div>
      </div>

      {/* ── Progress indicator ── */}
      {isProcessing && (
        <div
          className="flex items-center gap-2 px-3 py-2 shrink-0 border-b"
          style={{ background: 'hsl(var(--primary) / 0.05)', borderColor: 'hsl(var(--primary) / 0.15)' }}
        >
          <Loader2 size={13} className="animate-spin shrink-0" style={{ color: 'hsl(var(--primary))' }} />
          <p className="text-xs flex-1" style={{ color: 'hsl(var(--primary))' }}>
            {progressLabel || 'Traitement…'}
          </p>
          <div className="w-16 h-1 rounded-full overflow-hidden" style={{ background: 'hsl(var(--border))' }}>
            <div className="h-full rounded-full animate-pulse"
              style={{ background: 'hsl(var(--primary))', width: '60%' }} />
          </div>
        </div>
      )}

      {/* ── Tool content ── */}
      <div className="flex-1 overflow-y-auto min-h-0 p-3">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTool}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.1 }}
          >
            {renderTool()}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* ── History panel ── */}
      <HistoryPanel />

      {/* ── Result banner ── */}
      <AnimatePresence>
        {lastOutput && (
          <ResultBanner path={lastOutput} onDismiss={() => setLastOutput(null)} />
        )}
      </AnimatePresence>
    </div>
  )
}
