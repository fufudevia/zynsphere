/**
 * ZynSphere PDF Bridge
 *
 * Abstraction layer between the React frontend and the Tauri/Rust backend.
 * All PDF operations go through this module — making future migration to a
 * remote API seamless (swap `invoke` for `fetch`).
 */

import { invoke, Channel } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PdfInfo {
  path: string
  page_count: number
  file_size: number
  title?: string
  author?: string
  subject?: string
  creator?: string
  producer?: string
}

export interface OperationResult {
  output_path: string
  page_count: number
  file_size: number
}

export interface SplitResult {
  output_files: string[]
}

export interface CompressResult {
  output_path: string
  original_size: number
  compressed_size: number
  ratio: number
}

export interface FileEntry {
  path: string
  name: string
  size: number
  extension: string
  is_pdf: boolean
  is_image: boolean
}

// ─── Dialog helpers ───────────────────────────────────────────────────────────

export async function openPdfDialog(multiple = true): Promise<string[]> {
  const result = await open({
    multiple,
    filters: [
      { name: 'PDF & Images', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'bmp', 'tiff', 'tif', 'gif'] },
      { name: 'PDF', extensions: ['pdf'] },
      { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'tiff', 'gif'] },
    ],
  })
  if (!result) return []
  return Array.isArray(result) ? result : [result]
}

/** Ouvre un dialog acceptant PDF, images ET documents Office */
export async function openAllFilesDialog(multiple = true): Promise<string[]> {
  const result = await open({
    multiple,
    filters: [
      {
        name: 'Tous les fichiers supportés',
        extensions: [
          'pdf', 'jpg', 'jpeg', 'png', 'bmp', 'tiff', 'tif', 'gif',
          'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'txt',
        ],
      },
      { name: 'PDF', extensions: ['pdf'] },
      { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'tiff', 'gif'] },
      { name: 'Documents Office', extensions: ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'txt'] },
    ],
  })
  if (!result) return []
  return Array.isArray(result) ? result : [result]
}

export async function savePdfDialog(defaultName = 'output.pdf'): Promise<string | null> {
  return await save({
    defaultPath: defaultName,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
}

export async function saveDirectoryDialog(): Promise<string | null> {
  const result = await open({ directory: true, multiple: false })
  if (!result) return null
  return Array.isArray(result) ? result[0] : result
}

// ─── PDF operations ───────────────────────────────────────────────────────────

export async function getPdfInfo(path: string): Promise<PdfInfo> {
  return invoke<PdfInfo>('get_pdf_info', { path })
}

export async function mergePdfs(
  inputPaths: string[],
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('merge_pdfs', {
    inputPaths,
    outputPath,
  })
}

export interface MergeInput {
  path: string
  pages: number[] | null  // null = all pages
}

export interface MergeProgressEvent {
  current: number
  total: number
  label: string
}

export async function mergePdfsCustom(
  inputs: MergeInput[],
  outputPath: string,
  onProgress?: (evt: MergeProgressEvent) => void
): Promise<OperationResult> {
  const channel = new Channel<MergeProgressEvent>()
  if (onProgress) channel.onmessage = onProgress
  return invoke<OperationResult>('merge_pdfs_custom', { inputs, outputPath, onProgress: channel })
}

export async function renameFile(oldPath: string, newName: string): Promise<string> {
  return invoke<string>('rename_file', { oldPath, newName })
}

export async function addSignature(
  inputPath: string,
  outputPath: string,
  page: number,
  imageData: Uint8Array,
  xPct: number,  // 0–1, from left edge
  yPct: number,  // 0–1, from top edge (converted to PDF bottom-origin in Rust)
  wPct: number,  // 0–1, signature width as fraction of page width
): Promise<OperationResult> {
  return invoke<OperationResult>('add_signature', {
    inputPath,
    outputPath,
    page,
    imageData: Array.from(imageData),
    xPct,
    yPct,
    wPct,
  })
}

export async function extractPages(
  inputPath: string,
  pageNumbers: number[],
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('extract_pages', {
    inputPath,
    pageNumbers,
    outputPath,
  })
}

export async function deletePages(
  inputPath: string,
  pageNumbers: number[],
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('delete_pages', {
    inputPath,
    pageNumbers,
    outputPath,
  })
}

export async function rotatePages(
  inputPath: string,
  pageNumbers: number[],
  angle: number,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('rotate_pages', {
    inputPath,
    pageNumbers,
    angle,
    outputPath,
  })
}

export async function compressPdf(
  inputPath: string,
  outputPath: string,
  level: 'leger' | 'moyen' | 'agressif' = 'moyen'
): Promise<CompressResult> {
  return invoke<CompressResult>('compress_pdf', {
    inputPath,
    outputPath,
    level,
  })
}

export async function compressImage(
  inputPath: string,
  outputPath: string,
  quality: number,   // 1–100 (JPEG) ou ignoré pour PNG lossless
): Promise<CompressResult> {
  return invoke<CompressResult>('compress_image', {
    inputPath,
    outputPath,
    quality,
  })
}

/** Ouvre un dialog de sauvegarde pour une image compressée */
export async function saveImageDialog(
  defaultName: string,
  format: 'jpeg' | 'png'
): Promise<string | null> {
  return save({
    defaultPath: defaultName,
    filters: format === 'jpeg'
      ? [{ name: 'JPEG', extensions: ['jpg', 'jpeg'] }]
      : [{ name: 'PNG',  extensions: ['png'] }],
  })
}

export async function clearMetadata(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('clear_metadata', { inputPath, outputPath })
}

export async function writeBytesToPath(path: string, data: Uint8Array): Promise<void> {
  return invoke('write_bytes_to_path', { path, data: Array.from(data) })
}

export async function editMetadata(
  inputPath: string,
  outputPath: string,
  metadata: {
    title?: string
    author?: string
    subject?: string
    creator?: string
  }
): Promise<OperationResult> {
  return invoke<OperationResult>('edit_metadata', {
    inputPath,
    outputPath,
    ...metadata,
  })
}

export async function splitPdf(
  inputPath: string,
  outputDir: string
): Promise<SplitResult> {
  return invoke<SplitResult>('split_pdf', { inputPath, outputDir })
}

export async function imagesToPdf(
  imagePaths: string[],
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('images_to_pdf', {
    imagePaths,
    outputPath,
  })
}

// ─── File operations ──────────────────────────────────────────────────────────

export async function getFileInfo(path: string): Promise<FileEntry> {
  return invoke<FileEntry>('get_file_info', { path })
}

/**
 * Read any local file and return its content as a base64 string.
 * This is the reliable way to load files in Tauri — bypasses
 * all WebView protocol/CORS issues that affect asset:// in dev mode.
 */
export async function readFileBase64(path: string): Promise<string> {
  return invoke<string>('read_file_base64', { path })
}

export async function getTempDir(): Promise<string> {
  return invoke<string>('get_temp_dir')
}

export async function revealInExplorer(path: string): Promise<void> {
  return invoke('reveal_in_explorer', { path })
}

export async function openFile(path: string): Promise<void> {
  return invoke('open_file', { path })
}

// ─── New operations ───────────────────────────────────────────────────────────

export interface ComparePdfsResult {
  file_a: string
  file_b: string
  total_lines_a: number
  total_lines_b: number
  diff_count: number
  diff_lines: Array<{ kind: 'equal' | 'add' | 'remove'; content: string }>
}

export interface FormField {
  name: string
  field_type: string
  value: string
}

export interface FieldUpdate {
  name: string
  value: string
}

export interface RedactRegion {
  page: number
  x_pct: number
  y_pct: number
  w_pct: number
  h_pct: number
}

/** Ouvre un dialog de sauvegarde pour un format arbitraire */
export async function saveFileDialog(
  defaultName: string,
  ext: string
): Promise<string | null> {
  const filters: Record<string, { name: string; extensions: string[] }> = {
    pdf:  { name: 'PDF',           extensions: ['pdf']       },
    txt:  { name: 'Texte',         extensions: ['txt']       },
    docx: { name: 'Word',          extensions: ['docx']      },
    odt:  { name: 'OpenDocument',  extensions: ['odt']       },
    xlsx: { name: 'Excel',         extensions: ['xlsx']      },
    pptx: { name: 'PowerPoint',    extensions: ['pptx']      },
    html: { name: 'HTML',          extensions: ['html', 'htm'] },
  }
  const filter = filters[ext.toLowerCase()] ?? { name: ext.toUpperCase(), extensions: [ext] }
  return await save({ defaultPath: defaultName, filters: [filter] })
}

/** Ouvre un dialog pour choisir n'importe quel fichier (avec filtres optionnels) */
export async function openAnyFileDialog(
  filters?: Array<{ name: string; extensions: string[] }>
): Promise<string | null> {
  const result = await open({ multiple: false, filters })
  if (!result) return null
  return Array.isArray(result) ? result[0] : result
}

export async function unlockPdf(
  inputPath: string,
  outputPath: string,
  password: string
): Promise<OperationResult> {
  return invoke<OperationResult>('unlock_pdf', { inputPath, outputPath, password })
}

export async function protectPdf(
  inputPath: string,
  outputPath: string,
  password: string
): Promise<OperationResult> {
  return invoke<OperationResult>('protect_pdf', { inputPath, outputPath, password })
}

export async function addTextWatermark(
  inputPath: string,
  outputPath: string,
  text: string,
  opacity: number,
  fontSize: number,
  rotation: number,
  color: string
): Promise<OperationResult> {
  return invoke<OperationResult>('add_text_watermark', {
    inputPath, outputPath, text, opacity, fontSize, rotation, color,
  })
}

export async function addPageNumbers(
  inputPath: string,
  outputPath: string,
  position: string,
  fontSize: number,
  startAt: number,
  prefix: string,
  suffix: string,
  color: string
): Promise<OperationResult> {
  return invoke<OperationResult>('add_page_numbers', {
    inputPath, outputPath, position, fontSize, startAt, prefix, suffix, color,
  })
}

export async function flattenPdf(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('flatten_pdf', { inputPath, outputPath })
}

export async function repairPdf(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('repair_pdf', { inputPath, outputPath })
}

export async function pdfToText(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('pdf_to_text', { inputPath, outputPath })
}

export async function comparePdfs(
  pathA: string,
  pathB: string
): Promise<ComparePdfsResult> {
  return invoke<ComparePdfsResult>('compare_pdfs', { pathA, pathB })
}

export async function redactPdfAreas(
  inputPath: string,
  outputPath: string,
  regions: RedactRegion[]
): Promise<OperationResult> {
  return invoke<OperationResult>('redact_pdf_areas', { inputPath, outputPath, regions })
}

export async function getFormFields(inputPath: string): Promise<FormField[]> {
  return invoke<FormField[]>('get_form_fields', { inputPath })
}

export async function fillFormFields(
  inputPath: string,
  outputPath: string,
  fields: FieldUpdate[]
): Promise<OperationResult> {
  return invoke<OperationResult>('fill_form_fields', { inputPath, outputPath, fields })
}

export async function officeToPdf(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('office_to_pdf', { inputPath, outputPath })
}

export async function pdfToOfficeFormat(
  inputPath: string,
  outputPath: string,
  format: string
): Promise<OperationResult> {
  return invoke<OperationResult>('pdf_to_office_format', { inputPath, outputPath, format })
}

export async function htmlToPdf(
  inputPath: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('html_to_pdf', { inputPath, outputPath })
}

/** Convertit une chaîne HTML en PDF (utilisé après mammoth.js pour DOCX→PDF) */
export async function htmlStrToPdf(
  html: string,
  outputPath: string
): Promise<OperationResult> {
  return invoke<OperationResult>('html_str_to_pdf', { html, outputPath })
}

/**
 * Détecte la présence de LibreOffice sur le système.
 * Retourne le chemin trouvé ou `null` si absent.
 */
export async function checkLibreOffice(): Promise<string | null> {
  return invoke<string | null>('check_libreoffice')
}

/**
 * Pipeline DOCX → PDF côté frontend :
 * 1. mammoth.js convertit le DOCX en HTML
 * 2. htmlStrToPdf (printpdf) génère le PDF
 */
export async function docxToPdfViaMammoth(
  inputPath: string,
  outputPath: string,
  readFileBase64Fn: (path: string) => Promise<string>
): Promise<OperationResult> {
  // Import dynamique pour éviter que mammoth alourdisse le bundle initial
  const mammoth = (await import('mammoth')).default
  const b64 = await readFileBase64Fn(inputPath)
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer as ArrayBuffer })
  if (!html || html.trim() === '') {
    throw new Error('Le fichier DOCX semble vide ou illisible.')
  }
  return htmlStrToPdf(html, outputPath)
}
