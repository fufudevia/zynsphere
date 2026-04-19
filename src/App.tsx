import { useEffect } from 'react'
import { Toaster } from 'sonner'
import { TopBar }         from '@/features/topbar/TopBar'
import { FileList }       from '@/features/files/FileList'
import { PdfViewer }      from '@/features/preview/PdfViewer'
import { ToolPanel }      from '@/features/tools/ToolPanel'
import { ShortcutsModal } from '@/features/shortcuts/ShortcutsModal'
import { useFilesStore }  from '@/store/useFilesStore'
import { useAppStore }    from '@/store/useAppStore'
import { useUIStore }     from '@/store/useUIStore'
import { useFileDrop }    from '@/lib/useFileDrop'
import { notifyIfBackgrounded } from '@/lib/notifications'

export default function App() {
  const { setShortcutsOpen } = useUIStore()
  useFileDrop()

  // ── Notification OS auto en fin d'opération longue ────────────────────────
  useEffect(() => {
    return useAppStore.subscribe((state, prevState) => {
      const justFinished = prevState.isProcessing && !state.isProcessing
      if (!justFinished) return
      const startedAt = prevState.operationStartedAt
      if (!startedAt) return
      const duration = Date.now() - startedAt
      const label = prevState.progressLabel || 'Opération'
      notifyIfBackgrounded('ZynSphere', `${label} — terminé`, duration)
    })
  }, [])

  // ── Global keyboard shortcuts ─────────────────────────────────────────────
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA'

      // Undo / Redo
      if (e.ctrlKey && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        useFilesStore.getState().undo()
      }
      if (e.ctrlKey && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault()
        useFilesStore.getState().redo()
      }

      // Shortcuts overlay
      if (e.key === '?' && !inInput && !e.ctrlKey && !e.metaKey) {
        setShortcutsOpen(true)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [setShortcutsOpen])

  return (
    <div
      className="flex flex-col h-screen overflow-hidden"
      style={{ background: 'hsl(var(--bg))' }}
    >
      <TopBar />

      <div className="flex flex-1 overflow-hidden min-h-0">

        {/* LEFT — File list */}
        <aside
          className="w-[240px] shrink-0 flex flex-col overflow-hidden border-r"
          style={{
            background:  'hsl(var(--panel))',
            borderColor: 'hsl(var(--border-subtle))',
          }}
        >
          <FileList />
        </aside>

        {/* CENTER — PDF Preview */}
        <main
          className="flex-1 flex flex-col overflow-hidden min-w-0"
          style={{ background: 'hsl(var(--bg))' }}
        >
          <PdfViewer />
        </main>

        {/* RIGHT — Tool panel */}
        <aside
          className="w-[280px] shrink-0 flex flex-col overflow-hidden border-l"
          style={{
            background:  'hsl(var(--panel))',
            borderColor: 'hsl(var(--border-subtle))',
          }}
        >
          <ToolPanel />
        </aside>

      </div>

      {/* Modals */}
      <ShortcutsModal />

      {/* Toaster */}
      <Toaster
        position="bottom-center"
        toastOptions={{
          style: {
            background:   'hsl(var(--card))',
            border:       '1px solid hsl(var(--border))',
            color:        'hsl(var(--text))',
            fontSize:     '12px',
            boxShadow:    'var(--shadow-lg)',
            borderRadius: 'var(--radius)',
          },
        }}
      />
    </div>
  )
}
