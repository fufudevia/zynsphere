import { useEffect, useState } from 'react'
import { checkLibreOffice } from './pdf-bridge'

export interface LibreOfficeStatus {
  loading: boolean
  available: boolean
  path: string | null
}

let cachedStatus: LibreOfficeStatus | null = null
let pending: Promise<LibreOfficeStatus> | null = null

function loadStatus(): Promise<LibreOfficeStatus> {
  if (cachedStatus) return Promise.resolve(cachedStatus)
  if (pending) return pending
  pending = checkLibreOffice()
    .then(path => {
      cachedStatus = { loading: false, available: !!path, path }
      return cachedStatus
    })
    .catch(() => {
      cachedStatus = { loading: false, available: false, path: null }
      return cachedStatus
    })
    .finally(() => { pending = null })
  return pending
}

/**
 * Détection paresseuse et mémoïsée de LibreOffice.
 * Résultat partagé entre tous les composants (une seule invoke par session).
 */
export function useLibreOfficeStatus(): LibreOfficeStatus {
  const [status, setStatus] = useState<LibreOfficeStatus>(
    () => cachedStatus ?? { loading: true, available: false, path: null }
  )

  useEffect(() => {
    if (cachedStatus) return
    let alive = true
    loadStatus().then(s => { if (alive) setStatus(s) })
    return () => { alive = false }
  }, [])

  return status
}
