import { db } from './db'
import { uid } from './util'

// La app instalada y una pestaña del navegador con la misma dirección (la que quedó abierta
// al instalarla o al tocar un link) comparten la base. Si la de fondo se congela con la base
// tomada, la que está a la vista espera hasta un minuto por cada lectura: no aparecían el
// botón "Mandarle la app", la nube ni los datos. Usa la base solo la ventana a la vista; la
// otra la cierra y, si se la vuelve a usar, se recarga.

const CANDADO_ACTIVA = 'gym-rutinas-activa'
const PREFIJO_VENTANA = 'gym-rutinas-ventana-'
/** Dos ventanas no sincronizan a la vez. */
export const CANDADO_SINCRONIZAR = 'gym-rutinas-sincronizar'

let inactiva = false
let baseCerrada = false
/** Cada pedido del candado anula a los anteriores de esta misma ventana. */
let turno = 0

/** Otra ventana de la app está en uso: esta no sincroniza. */
export function ventanaInactiva(): boolean {
  return inactiva
}

function cerrarBase(): void {
  if (baseCerrada) return
  baseCerrada = true
  db.close({ disableAutoOpen: true })
}

function quedarInactiva(): void {
  inactiva = true
  // Dos ventanas lado a lado en la compu: la que está a la vista no se congela, así que la base
  // se cierra recién cuando se oculta.
  if (document.visibilityState === 'hidden') cerrarBase()
}

function tomar(robar: boolean): void {
  const mio = ++turno
  navigator.locks
    .request(CANDADO_ACTIVA, robar ? { steal: true } : { ifAvailable: true }, (candado) => {
      if (mio !== turno) return
      if (!candado) {
        quedarInactiva()
        return
      }
      inactiva = false
      // Lo tiene mientras viva la ventana, salvo que otra se lo saque.
      return new Promise<void>(() => {})
    })
    .catch((e: unknown) => {
      // Se lo sacó otra ventana que pasó a estar a la vista.
      if (mio === turno && e instanceof DOMException && e.name === 'AbortError') quedarInactiva()
    })
}

function reactivar(): void {
  if (!inactiva) return
  if (baseCerrada) location.reload()
  else tomar(true)
}

/** Se llama una vez al abrir la app, antes de que las pantallas lean la base. */
export function vigilarVentanas(): void {
  if (!navigator.locks) return
  // Uno por ventana y para siempre: así se cuentan en el diagnóstico (las congeladas también).
  navigator.locks.request(PREFIJO_VENTANA + uid(), () => new Promise<void>(() => {})).catch(() => {})
  tomar(document.visibilityState === 'visible')
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reactivar()
    else if (inactiva) cerrarBase()
  })
  window.addEventListener('pageshow', reactivar)
  window.addEventListener('focus', reactivar)
  document.addEventListener('pointerdown', reactivar, true)
}

export interface EstadoVentanas {
  /** Ventanas de la app abiertas en este navegador. */
  abiertas: number
  activa: boolean
  /** Alguna ventana está sincronizando (o quedó trabada con el candado). */
  sincronizando: boolean
}

/** Para el diagnóstico de Ajustes. No toca la base: responde aunque esté trabada. */
export async function estadoVentanas(): Promise<EstadoVentanas | null> {
  if (!navigator.locks?.query) return null
  const { held = [] } = await navigator.locks.query()
  return {
    abiertas: held.filter((l) => l.name?.startsWith(PREFIJO_VENTANA)).length,
    activa: !inactiva,
    sincronizando: held.some((l) => l.name === CANDADO_SINCRONIZAR),
  }
}
