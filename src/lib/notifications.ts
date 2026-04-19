import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'
import { getCurrentWindow } from '@tauri-apps/api/window'

/**
 * Seuil minimum au-dessous duquel on ne notifie pas :
 * une opération terminée en moins de 3s n'a pas besoin d'attirer l'attention.
 */
const MIN_DURATION_MS = 3000

let permissionChecked = false
let permissionGranted = false

async function ensurePermission(): Promise<boolean> {
  if (permissionChecked) return permissionGranted
  permissionChecked = true
  try {
    permissionGranted = await isPermissionGranted()
    if (!permissionGranted) {
      const p = await requestPermission()
      permissionGranted = p === 'granted'
    }
  } catch {
    permissionGranted = false
  }
  return permissionGranted
}

/**
 * Envoie une notification OS uniquement si :
 *  - l'opération a duré plus de MIN_DURATION_MS
 *  - la fenêtre de l'app n'a pas le focus
 *  - la permission est accordée
 *
 * Toute erreur est silencieuse — la notif est un bonus UX, pas critique.
 */
export async function notifyIfBackgrounded(
  title: string,
  body: string,
  durationMs: number,
): Promise<void> {
  if (durationMs < MIN_DURATION_MS) return
  try {
    const focused = await getCurrentWindow().isFocused()
    if (focused) return
    if (!(await ensurePermission())) return
    sendNotification({ title, body })
  } catch {
    // silent
  }
}
