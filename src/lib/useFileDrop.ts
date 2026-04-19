import { useEffect, useState } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useFilesStore } from '@/store/useFilesStore'

// List of supported extensions — matches useFilesStore.addFiles detection
const SUPPORTED_EXT = new Set([
  // PDF & images (natifs)
  'pdf', 'jpg', 'jpeg', 'png', 'bmp', 'tiff', 'tif', 'gif',
  // Documents Office (via LibreOffice)
  'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'txt',
])

function isSupported(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return SUPPORTED_EXT.has(ext)
}

/**
 * Listens for OS-level drag & drop events via the Tauri v2 webview API.
 * HTML5 drag events don't expose real file paths in Tauri — this is the
 * supported way to receive dropped files.
 */
export function useFileDrop() {
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let mounted = true

    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload
        if (payload.type === 'enter' || payload.type === 'over') {
          setIsDragging(true)
        } else if (payload.type === 'drop') {
          setIsDragging(false)
          const paths = payload.paths.filter(isSupported)
          if (paths.length > 0) {
            useFilesStore.getState().addFiles(paths)
          }
        } else {
          setIsDragging(false)
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn
        else fn()
      })

    return () => {
      mounted = false
      unlisten?.()
    }
  }, [])

  return { isDragging }
}
