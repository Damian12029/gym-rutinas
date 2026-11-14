import type { NavigationType } from 'react-router-dom'

// Copia de la pila de pantallas de esta visita. El navegador no deja ver las entradas
// anteriores del historial, y "atrás" necesita saber qué pantalla hay debajo.

interface Entrada {
  key: string
  ruta: string
}

const pila: Entrada[] = []
let actual = -1

export function registrarNavegacion(tipo: NavigationType, key: string, ruta: string): void {
  if (pila[actual]?.key === key) return
  if (tipo === 'POP') {
    const i = pila.findIndex((e) => e.key === key)
    if (i >= 0) actual = i
    else {
      pila.length = 0
      pila.push({ key, ruta })
      actual = 0
    }
    return
  }
  if (tipo === 'REPLACE' && actual >= 0) {
    pila[actual] = { key, ruta }
    return
  }
  pila.length = actual + 1
  pila.push({ key, ruta })
  actual = pila.length - 1
}

/** Ruta de la pantalla de abajo, o null si se entró directo a esta. */
export function rutaAnterior(): string | null {
  return actual > 0 ? pila[actual - 1].ruta : null
}

/** Cuántas pantallas hay que volver para llegar a `ruta`, o 0 si no está debajo. */
export function distanciaHasta(ruta: string): number {
  for (let i = actual - 1; i >= 0; i--) if (pila[i].ruta === ruta) return actual - i
  return 0
}

// Pantallas a abrir cuando termine un "atrás" de varias pantallas (ver `reemplazarDesde`).
let alVolver: string[] | null = null

/**
 * Cuántas pantallas seguidas de `prefijo` hay debajo de la actual (sin contarla).
 * Sirve para sacar de la pila las pantallas que dejaron de tener sentido.
 */
export function pantallasDebajoCon(prefijo: string): number {
  let n = 0
  for (let i = actual - 1; i >= 0 && (pila[i].ruta === prefijo || pila[i].ruta.startsWith(`${prefijo}/`)); i--) n++
  return n
}

export function programarAlVolver(rutas: string[]): void {
  alVolver = rutas
}

export function tomarAlVolver(): string[] | null {
  const rutas = alVolver
  alVolver = null
  return rutas
}
