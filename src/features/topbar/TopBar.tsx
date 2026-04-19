import { Sun, Moon, Keyboard, Loader2 } from 'lucide-react'
import { useFilesStore } from '@/store/useFilesStore'
import { useAppStore }   from '@/store/useAppStore'
import { useThemeStore } from '@/store/useThemeStore'
import { useUIStore }    from '@/store/useUIStore'
import { cn } from '@/lib/utils'

function IconBtn({
  onClick,
  title,
  children,
}: {
  onClick: () => void
  title?: string
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="p-1.5 rounded-md transition-all duration-100"
      style={{ color: 'hsl(var(--text-3))' }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'hsl(var(--hover))'
        e.currentTarget.style.color = 'hsl(var(--text))'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'transparent'
        e.currentTarget.style.color = 'hsl(var(--text-3))'
      }}
    >
      {children}
    </button>
  )
}

export function TopBar() {
  const { files }       = useFilesStore()
  const { isProcessing, progress, progressLabel } = useAppStore()
  const { theme, toggle } = useThemeStore()
  const { setShortcutsOpen } = useUIStore()

  const pct = Math.min(100, Math.max(0, progress))
  const isDeterminate = isProcessing && pct > 0

  return (
    <header
      className={cn(
        'flex items-center justify-between px-4 shrink-0',
        'border-b h-[48px]',
      )}
      style={{
        background:   'hsl(var(--surface))',
        borderColor:  'hsl(var(--border-subtle))',
      }}
    >
      {/* ── Logo + Open ── */}
      <div className="flex items-center gap-3">
        <img
          src="/favicon.svg"
          alt="ZynSphere"
          className="w-7 h-7"
          draggable={false}
        />

        <div className="flex items-baseline gap-2">
          <span
            className="text-sm font-semibold tracking-tight"
            style={{ color: 'hsl(var(--text))' }}
          >
            ZynSphere
          </span>
          <span
            className="text-[10px] font-medium px-1.5 py-0.5 rounded"
            style={{
              background: 'hsl(var(--primary) / 0.12)',
              color:      'hsl(var(--primary))',
            }}
          >
            v1.0
          </span>
        </div>

      </div>

      {/* ── Center — status ── */}
      <div className="flex items-center gap-2 min-w-0">
        {isProcessing ? (
          <div className="flex items-center gap-2.5 w-[300px] max-w-full">
            <Loader2 size={12} className="animate-spin shrink-0" style={{ color: 'hsl(var(--primary))' }} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span
                  className="text-[11px] truncate"
                  style={{ color: 'hsl(var(--text-2))' }}
                  title={progressLabel || 'Traitement…'}
                >
                  {progressLabel || 'Traitement…'}
                </span>
                {isDeterminate && (
                  <span
                    className="text-[10px] font-medium tabular-nums shrink-0"
                    style={{ color: 'hsl(var(--text-3))' }}
                  >
                    {Math.round(pct)} %
                  </span>
                )}
              </div>
              <div
                className="h-[3px] rounded-full overflow-hidden"
                style={{ background: 'hsl(var(--hover))' }}
              >
                {isDeterminate ? (
                  <div
                    className="h-full transition-[width] duration-200 ease-out"
                    style={{
                      width: `${pct}%`,
                      background: 'hsl(var(--primary))',
                    }}
                  />
                ) : (
                  <div
                    className="h-full w-1/3 rounded-full animate-indeterminate"
                    style={{ background: 'hsl(var(--primary))' }}
                  />
                )}
              </div>
            </div>
          </div>
        ) : files.length > 0 ? (
          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: 'hsl(var(--success))' }}
            />
            <span className="text-xs" style={{ color: 'hsl(var(--text-3))' }}>
              {files.length} fichier{files.length > 1 ? 's' : ''} prêt{files.length > 1 ? 's' : ''}
            </span>
          </div>
        ) : null}
      </div>

      {/* ── Right — theme + shortcuts ── */}
      <div className="flex items-center gap-1">
        <IconBtn onClick={toggle} title={theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}>
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </IconBtn>

        <IconBtn onClick={() => setShortcutsOpen(true)} title="Raccourcis clavier (?)">
          <Keyboard size={14} />
        </IconBtn>
      </div>
    </header>
  )
}
