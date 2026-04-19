import { toast } from 'sonner'
import type { PaperFile } from '@/store/useFilesStore'
import { useAppStore } from '@/store/useAppStore'
import { saveDirectoryDialog } from './pdf-bridge'

export interface BatchSuccess<T> { file: PaperFile; output: T }
export interface BatchFailure    { file: PaperFile; error: unknown }

export interface BatchRunResult<T> {
  successes: BatchSuccess<T>[]
  failures:  BatchFailure[]
  outDir:    string
}

export interface BatchRunOptions<T> {
  /** Fichiers à traiter en lot. */
  files: PaperFile[]
  /** Verbe d'action pour les messages ("Compression", "Rotation", "Aplatissement"). */
  label: string
  /** Nom de fichier de sortie dérivé du fichier source. */
  outputName: (file: PaperFile) => string
  /** Exécution unitaire — reçoit le chemin de sortie complet déjà construit. */
  runOne: (file: PaperFile, outputPath: string) => Promise<T>
}

/**
 * Joint un dossier et un nom de fichier en devinant le séparateur
 * depuis le format du dossier (Windows vs. POSIX).
 */
function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.endsWith(sep) || dir.endsWith('/') || dir.endsWith('\\')
    ? `${dir}${name}`
    : `${dir}${sep}${name}`
}

/**
 * Exécute une opération sur un lot de fichiers, en série.
 * Demande un dossier de sortie, met à jour le store (progression globale visible
 * dans le TopBar), accumule succès/échecs et affiche un toast récapitulatif.
 *
 * Retourne `null` si l'utilisateur annule le choix du dossier.
 */
export async function runBatch<T>({
  files,
  label,
  outputName,
  runOne,
}: BatchRunOptions<T>): Promise<BatchRunResult<T> | null> {
  if (files.length === 0) return null

  const outDir = await saveDirectoryDialog()
  if (!outDir) return null

  const { setProcessing, setProgress, resetProgress } = useAppStore.getState()
  const total = files.length
  const successes: BatchSuccess<T>[] = []
  const failures:  BatchFailure[]    = []

  setProcessing(true, `${label} 0/${total}`)
  setProgress(0)

  try {
    for (let i = 0; i < total; i++) {
      const file = files[i]
      setProcessing(true, `${label} ${i + 1}/${total} — ${file.name}`)
      setProgress((i / total) * 100)
      try {
        const out = await runOne(file, joinPath(outDir, outputName(file)))
        successes.push({ file, output: out })
      } catch (e) {
        failures.push({ file, error: e })
      }
    }
    setProgress(100)
  } finally {
    resetProgress()
  }

  if (failures.length === 0) {
    toast.success(`${label} — ${total} fichier${total > 1 ? 's' : ''} traité${total > 1 ? 's' : ''}`)
  } else if (successes.length === 0) {
    toast.error(`${label} — échec sur tous les fichiers`)
  } else {
    toast.warning(`${label} : ${successes.length}/${total} réussi${successes.length > 1 ? 's' : ''}, ${failures.length} en échec`)
  }

  return { successes, failures, outDir }
}

/**
 * Remplace l'extension d'un nom de fichier.
 * Si le nom n'a pas d'extension, ajoute la nouvelle.
 */
export function replaceExt(name: string, newExt: string): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  return `${stem}.${newExt.replace(/^\./, '')}`
}

/**
 * Dérive un nom de fichier de sortie en ajoutant un suffixe au stem.
 * Ex: ("rapport.pdf", "-compressed") → "rapport-compressed.pdf"
 */
export function suffixName(name: string, suffix: string, ext?: string): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const finalExt = ext ?? (dot > 0 ? name.slice(dot + 1) : '')
  return finalExt ? `${stem}${suffix}.${finalExt}` : `${stem}${suffix}`
}
