import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import type { Alumno, Dia, Registro, Rutina } from './tipos'
import { compararNombres, pesoMaximo } from './util'

// useLiveQuery devuelve undefined mientras carga; por eso "no existe" es null.

export function useAlumnos(): Alumno[] | undefined {
  return useLiveQuery(async () => (await db.alumnos.toArray()).sort((a, b) => compararNombres(a.nombre, b.nombre)))
}

export function useAlumno(id: string | undefined): Alumno | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.alumnos.get(id)) ?? null) : null), [id])
}

export interface UltimoRegistro {
  fecha: string
  ejercicioId: string
  actualizado: number
}

function masNuevo(r: UltimoRegistro, actual: UltimoRegistro | undefined): boolean {
  return !actual || r.fecha > actual.fecha || (r.fecha === actual.fecha && r.actualizado > actual.actualizado)
}

/**
 * Lo último anotado de cada alumno: cuándo vino y qué día hizo. Va por el índice de alumno y
 * fecha (el último día de cada uno) en lugar de recorrer todo lo anotado, que se repetía con
 * cada cambio y frenaba el teléfono mientras bajaban los datos.
 */
export function useUltimosRegistros(): Map<string, UltimoRegistro> | undefined {
  return useLiveQuery(async () => {
    const mapa = new Map<string, UltimoRegistro>()
    const ids = (await db.alumnos.toCollection().primaryKeys()) as string[]
    await Promise.all(
      ids.map(async (id) => {
        const ultimo = await db.registros.where('[alumnoId+fecha]').between([id, Dexie.minKey], [id, Dexie.maxKey]).last()
        if (!ultimo) return
        let elegido: UltimoRegistro | undefined
        for (const r of await db.registros.where('[alumnoId+fecha]').equals([id, ultimo.fecha]).toArray()) {
          if (masNuevo(r, elegido)) elegido = { fecha: r.fecha, ejercicioId: r.ejercicioId, actualizado: r.actualizado }
        }
        if (elegido) mapa.set(id, elegido)
      }),
    )
    return mapa
  })
}

export function ultimoRegistro(registros: Registro[]): UltimoRegistro | undefined {
  let ultimo: UltimoRegistro | undefined
  for (const r of registros) if (masNuevo(r, ultimo)) ultimo = r
  return ultimo
}

/**
 * El día de la rutina que le toca. Si está en sala, el que abrió (aunque todavía no haya
 * anotado nada); si hoy ya anotó algo, ese; si no, el siguiente al último que hizo
 * (vuelve al primero después del último).
 */
export function diaQueLeToca(
  rutina: Rutina,
  ultimo: UltimoRegistro | undefined,
  hoyISO: string,
  enSala?: { rutinaId: string; diaId: string },
): Dia | undefined {
  const dias = rutina.dias.filter((d) => d.ejercicios.length > 0)
  if (dias.length === 0) return undefined
  const abierto = enSala?.rutinaId === rutina.id ? dias.find((d) => d.id === enSala.diaId) : undefined
  if (abierto) return abierto
  const i = ultimo ? dias.findIndex((d) => d.ejercicios.some((e) => e.id === ultimo.ejercicioId)) : -1
  if (i < 0) return dias[0]
  return ultimo && ultimo.fecha === hoyISO ? dias[i] : dias[(i + 1) % dias.length]
}

export function useRegistrosAlumno(alumnoId: string | undefined): Registro[] | undefined {
  return useLiveQuery(async () => (alumnoId ? await db.registros.where('alumnoId').equals(alumnoId).toArray() : []), [alumnoId])
}

export interface ResumenRutina {
  /** Días distintos con algo anotado en ejercicios de esta rutina. */
  entrenamientos: number
  desde?: string
  hasta?: string
}

/** Cuánto se usó una rutina, según lo anotado en sus ejercicios. */
export function resumenRutina(rutina: Rutina, registros: Registro[]): ResumenRutina {
  const ids = new Set(rutina.dias.flatMap((d) => d.ejercicios.map((e) => e.id)))
  const fechas = new Set<string>()
  for (const r of registros) if (ids.has(r.ejercicioId)) fechas.add(r.fecha)
  if (fechas.size === 0) return { entrenamientos: 0 }
  const orden = [...fechas].sort()
  return { entrenamientos: orden.length, desde: orden[0], hasta: orden[orden.length - 1] }
}

/** La última fecha con algo anotado en los ejercicios de ese día. */
export function ultimaFechaDelDia(dia: Dia, registros: Registro[]): string | undefined {
  const ids = new Set(dia.ejercicios.map((e) => e.id))
  let ultima: string | undefined
  for (const r of registros) if (ids.has(r.ejercicioId) && (!ultima || r.fecha > ultima)) ultima = r.fecha
  return ultima
}

/**
 * Para ver una rutina anterior: el día y la fecha de la última vez que se anotó algo en ella.
 * Sin nada anotado, el primer día (sin fecha); null si la rutina no tiene días.
 */
export function ultimaVezEnRutina(rutina: Rutina, registros: Registro[]): { diaId: string; fecha?: string } | null {
  let elegida: { diaId: string; fecha?: string } | null = rutina.dias[0] ? { diaId: rutina.dias[0].id } : null
  for (const d of rutina.dias) {
    const fecha = ultimaFechaDelDia(d, registros)
    if (fecha && (!elegida?.fecha || fecha > elegida.fecha)) elegida = { diaId: d.id, fecha }
  }
  return elegida
}

export interface HistorialEjercicio {
  clave: string
  nombre: string
  /** Ordenado por fecha ascendente. */
  registros: Registro[]
}

/** Agrupa lo anotado por ejercicio (clave), sin importar la rutina. */
export function agruparPorEjercicio(registros: Registro[]): Map<string, HistorialEjercicio> {
  const mapa = new Map<string, HistorialEjercicio>()
  for (const r of registros) {
    let h = mapa.get(r.clave)
    if (!h) {
      h = { clave: r.clave, nombre: r.nombre, registros: [] }
      mapa.set(r.clave, h)
    }
    h.registros.push(r)
  }
  for (const h of mapa.values()) {
    h.registros.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.actualizado - b.actualizado))
    // El nombre que se muestra es el de la anotación más reciente.
    h.nombre = h.registros[h.registros.length - 1].nombre
  }
  return mapa
}

/**
 * Lo que se muestra al anotar un ejercicio (pesos de la vez anterior, nota y récord): lo suyo y,
 * de otras rutinas, lo de los ejercicios con el mismo nombre, así una rutina nueva arranca con los
 * pesos de la anterior. Otro ejercicio de la MISMA rutina con el mismo nombre es otro ejercicio
 * (p. ej. sentadilla pesada un día y liviana otro): no se mezcla.
 */
export function historiaDelEjercicio(ejercicioId: string, rutina: Rutina, historial: HistorialEjercicio | undefined): Registro[] {
  if (!historial) return []
  const deEstaRutina = new Set(rutina.dias.flatMap((d) => d.ejercicios.map((e) => e.id)))
  return historial.registros.filter((r) => r.ejercicioId === ejercicioId || !deEstaRutina.has(r.ejercicioId))
}

export interface Marca {
  peso: number
  fecha: string
}

/** Mayor peso anotado antes de una fecha (excluida). */
export function recordAntesDe(registros: Registro[], fecha: string): Marca | null {
  let mejor: Marca | null = null
  for (const r of registros) {
    if (r.fecha >= fecha) continue
    const max = pesoMaximo(r.pesos)
    if (max != null && (!mejor || max > mejor.peso)) mejor = { peso: max, fecha: r.fecha }
  }
  return mejor
}

/**
 * Última sesión con algún peso antes de una fecha (excluida). Si ese día hay dos
 * ejercicios con el mismo nombre, prefiere el registro de `ejercicioId`.
 */
export function anteriorA(registros: Registro[], fecha: string, ejercicioId?: string): Registro | null {
  let ultimo: Registro | null = null
  for (const r of registros) {
    if (r.fecha >= fecha || pesoMaximo(r.pesos) == null) continue
    if (!ultimo || r.fecha > ultimo.fecha || (r.fecha === ultimo.fecha && r.ejercicioId === ejercicioId && ultimo.ejercicioId !== ejercicioId)) {
      ultimo = r
    }
  }
  return ultimo
}

/** Última nota escrita antes de una fecha, aunque ese día no se hayan anotado pesos. */
export function notaAnteriorA(registros: Registro[], fecha: string): Registro | null {
  let ultima: Registro | null = null
  for (const r of registros) if (r.fecha < fecha && r.nota.trim() && (!ultima || r.fecha >= ultima.fecha)) ultima = r
  return ultima
}

/** Ejercicios del día con todas sus series anotadas en `registros` (los de una fecha). */
export function contarCompletos(dia: Dia, registros: Registro[]): number {
  const porEjercicio = new Map(registros.map((r) => [r.ejercicioId, r]))
  return dia.ejercicios.filter((e) => {
    const r = porEjercicio.get(e.id)
    return r && r.pesos.slice(0, e.series).filter((p) => p != null).length >= e.series
  }).length
}
