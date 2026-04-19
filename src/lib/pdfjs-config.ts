// Shared PDF.js setup — configures the worker once at module load.
// Import from here instead of directly from 'pdfjs-dist' to ensure the worker
// is always configured (even when multiple components use PDF.js).
import * as pdfjs from 'pdfjs-dist'
import PDFWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = PDFWorkerUrl

export { pdfjs }
