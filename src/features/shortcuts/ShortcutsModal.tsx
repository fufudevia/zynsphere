import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useUIStore } from '@/store/useUIStore'

interface ShortcutEntry {
  keys: string[]
  desc: string
}

interface ShortcutGroup {
  category: string
  items: ShortcutEntry[]
}

const SHORTCUTS: ShortcutGroup[] = [
  {
    category: 'Fichiers',
    items: [
      { keys: ['Clic'],            desc: 'Sélectionner un fichier' },
      { keys: ['Ctrl', 'Clic'],    desc: 'Ajouter/retirer de la sélection' },
      { keys: ['Maj', 'Clic'],     desc: 'Sélectionner une plage' },
      { keys: ['Ctrl', 'A'],       desc: 'Tout sélectionner' },
      { keys: ['Suppr'],           desc: 'Supprimer la sélection' },
    ],
  },
  {
    category: 'Aperçu',
    items: [
      { keys: ['←', '→'],          desc: 'Page précédente ou suivante' },
      { keys: ['Maj', '←/→'],      desc: 'Avancer ou reculer de 10 pages' },
      { keys: ['Début'],           desc: 'Aller à la première page' },
      { keys: ['Fin'],             desc: 'Aller à la dernière page' },
      { keys: ['+'],               desc: 'Zoom avant' },
      { keys: ['-'],               desc: 'Zoom arrière' },
      { keys: ['0'],               desc: 'Remettre le zoom à 100 %' },
      { keys: ['Ctrl', 'Molette'], desc: 'Zoomer ou dézoomer au curseur' },
      { keys: ['Ctrl', 'F'],       desc: 'Ouvrir la recherche dans le document' },
    ],
  },
  {
    category: 'Historique',
    items: [
      { keys: ['Ctrl', 'Z'],       desc: 'Annuler' },
      { keys: ['Ctrl', 'Y'],       desc: 'Rétablir' },
    ],
  },
  {
    category: 'Application',
    items: [
      { keys: ['?'],               desc: 'Afficher ce panneau de raccourcis' },
      { keys: ['Échap'],           desc: 'Fermer les fenêtres modales' },
    ],
  },
]

function KbdKey({ label }: { label: string }) {
  return (
    <kbd
      className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono leading-none"
      style={{
        background: 'hsl(var(--card))',
        border: '1px solid hsl(var(--border))',
        color: 'hsl(var(--text-2))',
      }}
    >
      {label}
    </kbd>
  )
}

export function ShortcutsModal() {
  const { shortcutsOpen, setShortcutsOpen } = useUIStore()

  return (
    <Dialog.Root open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <Dialog.Portal>
        {/* Overlay */}
        <Dialog.Overlay
          className="fixed inset-0 z-50"
          style={{ background: 'hsl(221 39% 3% / 0.75)', backdropFilter: 'blur(4px)' }}
        />

        {/* Panel */}
        <Dialog.Content
          className="fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[480px] max-h-[70vh] flex flex-col overflow-hidden rounded-xl animate-slide-up"
          style={{
            background: 'hsl(var(--surface))',
            border: '1px solid hsl(var(--border))',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          {/* Header */}
          <div
            className="flex items-center justify-between px-5 py-4 border-b shrink-0"
            style={{ borderColor: 'hsl(var(--border-subtle))' }}
          >
            <Dialog.Title
              className="text-sm font-semibold"
              style={{ color: 'hsl(var(--text))' }}
            >
              Raccourcis clavier
            </Dialog.Title>
            <Dialog.Close
              className="p-1.5 rounded-md transition-colors"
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
              <X size={14} />
            </Dialog.Close>
          </div>

          {/* Content */}
          <div className="overflow-y-auto flex-1 px-5 py-4 space-y-5">
            {SHORTCUTS.map((group) => (
              <div key={group.category}>
                <p
                  className="text-[10px] font-semibold uppercase tracking-widest mb-2"
                  style={{ color: 'hsl(var(--text-3))' }}
                >
                  {group.category}
                </p>
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <div
                      key={item.desc}
                      className="flex items-center justify-between px-3 py-2 rounded-md"
                      style={{ background: 'hsl(var(--card))' }}
                    >
                      <span className="text-xs" style={{ color: 'hsl(var(--text-2))' }}>
                        {item.desc}
                      </span>
                      <div className="flex items-center gap-1">
                        {item.keys.map((k, i) => (
                          <span key={i} className="flex items-center gap-1">
                            {i > 0 && (
                              <span className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>+</span>
                            )}
                            <KbdKey label={k} />
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Footer hint */}
          <div
            className="px-5 py-3 border-t shrink-0 text-center"
            style={{ borderColor: 'hsl(var(--border-subtle))' }}
          >
            <p className="text-[10px]" style={{ color: 'hsl(var(--text-3))' }}>
              Appuyez sur <KbdKey label="?" /> ou <KbdKey label="Échap" /> pour fermer
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
